package sidecar

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"palpanel/sav-cli/internal/buildinfo"
	"palpanel/sav-cli/internal/indexer"
	"palpanel/sav-cli/internal/sav"
)

// maxRequestBody bounds the JSON sent to /index. A request only names a
// save directory, so anything larger is not a legitimate request.
const maxRequestBody = 1 << 20

const (
	defaultIndexTimeout = 120 * time.Second
	minIndexTimeout     = 1 * time.Second
	maxIndexTimeout     = 600 * time.Second

	defaultMaxConcurrency = 2
	minMaxConcurrency     = 1
	maxMaxConcurrency     = 8
)

// indexTimeout and maxConcurrency are read when a server is created. They are
// variables so tests can exercise the limits without waiting real minutes.
var (
	indexTimeout   = defaultIndexTimeout
	maxConcurrency = envMaxConcurrency()
)

const (
	internalTokenHeader = "X-PalPanel-Internal-Token"
	internalTokenEnv    = "PALPANEL_INTERNAL_TOKEN"
)

type Server struct {
	mux           *http.ServeMux
	semaphore     chan struct{}
	internalToken string
}

type indexRequest struct {
	SaveDir        string `json:"save_dir"`
	SavePath       string `json:"save_path"`
	TimeoutSeconds int    `json:"timeout_seconds"`
}

type envelope struct {
	OK       bool          `json:"ok"`
	Data     any           `json:"data,omitempty"`
	Error    *errorPayload `json:"error,omitempty"`
	Warnings []string      `json:"warnings,omitempty"`
}

type errorPayload struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// envMaxConcurrency reads SAV_CLI_MAX_CONCURRENCY and clamps it to
// [minMaxConcurrency, maxMaxConcurrency]. An unset or malformed value falls
// back to the default instead of failing startup.
func envMaxConcurrency() int {
	raw := strings.TrimSpace(os.Getenv("SAV_CLI_MAX_CONCURRENCY"))
	if raw == "" {
		return defaultMaxConcurrency
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return defaultMaxConcurrency
	}
	return clampInt(value, minMaxConcurrency, maxMaxConcurrency)
}

func clampInt(value, low, high int) int {
	if value < low {
		return low
	}
	if value > high {
		return high
	}
	return value
}

func New() *Server {
	return NewWithToken(os.Getenv(internalTokenEnv))
}

func NewWithToken(token string) *Server {
	s := &Server{
		mux:           http.NewServeMux(),
		semaphore:     make(chan struct{}, maxConcurrency),
		internalToken: strings.TrimSpace(token),
	}
	s.mux.HandleFunc("/health", s.health)
	s.mux.HandleFunc("/index", s.index)
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if s.internalToken != "" && r.URL.Path != "/health" {
		provided := strings.TrimSpace(r.Header.Get(internalTokenHeader))
		if subtle.ConstantTimeCompare([]byte(provided), []byte(s.internalToken)) != 1 {
			writeJSON(w, http.StatusUnauthorized, envelope{OK: false, Error: &errorPayload{Code: "unauthorized", Message: "missing or invalid internal token"}})
			return
		}
	}
	s.mux.ServeHTTP(w, r)
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSON(w, http.StatusMethodNotAllowed, envelope{OK: false, Error: &errorPayload{Code: "method_not_allowed", Message: "method not allowed"}})
		return
	}
	info := buildinfo.Current()
	writeJSON(w, http.StatusOK, envelope{OK: true, Data: map[string]any{
		"status":        "ok",
		"version":       indexer.IndexVersion,
		"parser":        indexer.ParserName,
		"oodle":         sav.OodleAvailable(),
		"build_version": info.Version,
		"commit":        info.Commit,
		"build_time":    info.BuildTime,
	}})
}

func (s *Server) index(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, envelope{OK: false, Error: &errorPayload{Code: "method_not_allowed", Message: "method not allowed"}})
		return
	}
	defer r.Body.Close()
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBody)
	var req indexRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, envelope{OK: false, Error: &errorPayload{Code: "request_too_large", Message: "request body exceeds the limit of " + strconv.Itoa(maxRequestBody) + " bytes"}})
			return
		}
		writeJSON(w, http.StatusBadRequest, envelope{OK: false, Error: &errorPayload{Code: "bad_request", Message: err.Error()}})
		return
	}
	savePath := strings.TrimSpace(firstNonEmpty(req.SaveDir, req.SavePath))
	if savePath == "" {
		writeJSON(w, http.StatusBadRequest, envelope{OK: false, Error: &errorPayload{Code: "save_path_required", Message: "save_dir is required"}})
		return
	}

	// Requests above the concurrency limit are refused instead of queued, so a
	// burst cannot pile up waiting handlers and their memory.
	select {
	case s.semaphore <- struct{}{}:
	default:
		writeJSON(w, http.StatusTooManyRequests, envelope{OK: false, Error: &errorPayload{Code: "too_many_requests", Message: "too many index requests are in progress"}})
		return
	}
	defer func() { <-s.semaphore }()

	ctx, cancel := context.WithTimeout(r.Context(), indexTimeoutDuration(req.TimeoutSeconds))
	defer cancel()
	idx, err := indexer.BuildContext(ctx, savePath)
	if err != nil {
		status := http.StatusUnprocessableEntity
		payload := errorPayload{Code: indexer.CodeIndexFailed, Message: err.Error()}
		var indexed *indexer.Error
		if errors.As(err, &indexed) {
			payload.Code = indexed.Code
			payload.Message = indexed.Message
			switch indexed.Code {
			case indexer.CodeSavePathNotFound, indexer.CodeLevelSavNotFound:
				status = http.StatusNotFound
			case indexer.CodeIndexCanceled:
				// 499 is the conventional status for a client that went away.
				status, payload.Code = http.StatusGatewayTimeout, "index_timeout"
				if !indexer.IsTimeout(err) {
					status, payload.Code = 499, "index_canceled"
				}
			}
		}
		writeJSON(w, status, envelope{OK: false, Error: &payload, Warnings: idx.Warnings})
		return
	}
	writeJSON(w, http.StatusOK, envelope{OK: true, Data: idx})
}

// indexTimeoutDuration converts the requested seconds into a duration inside
// [minIndexTimeout, maxIndexTimeout]. Zero or missing means the default.
func indexTimeoutDuration(seconds int) time.Duration {
	if seconds <= 0 {
		return indexTimeout
	}
	return time.Duration(clampInt(seconds, int(minIndexTimeout/time.Second), int(maxIndexTimeout/time.Second))) * time.Second
}

func ListenAndServe(addr string) error {
	return NewHTTPServer(addr).ListenAndServe()
}

func NewHTTPServer(addr string) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           New(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	body, err := json.Marshal(payload)
	if err != nil {
		status = http.StatusInternalServerError
		body = []byte(`{"ok":false,"error":{"code":"json_encode_failed","message":"failed to encode response"}}`)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
