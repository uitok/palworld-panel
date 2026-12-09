package api

import (
	"compress/gzip"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"palpanel/internal/appconfig"
)

type gzipResponseWriter struct {
	gin.ResponseWriter
	writer      *gzip.Writer
	wroteHeader bool
	bypass      bool
}

func (w *gzipResponseWriter) shouldBypass(code int) bool {
	if code == http.StatusNoContent || code == http.StatusNotModified || (code >= 100 && code < 200) {
		return true
	}
	if w.Header().Get("Content-Encoding") != "" {
		return true
	}
	if strings.HasPrefix(strings.ToLower(w.Header().Get("Content-Type")), "text/event-stream") {
		return true
	}
	return false
}

func (w *gzipResponseWriter) initGzip(code int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	if w.shouldBypass(code) {
		w.bypass = true
		return
	}
	w.Header().Del("Content-Length")
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Add("Vary", "Accept-Encoding")
	w.writer = gzip.NewWriter(w.ResponseWriter)
}

func (w *gzipResponseWriter) WriteHeader(code int) {
	w.initGzip(code)
	w.ResponseWriter.WriteHeader(code)
}

func (w *gzipResponseWriter) Write(data []byte) (int, error) {
	if !w.wroteHeader {
		w.initGzip(http.StatusOK)
	}
	if w.bypass || w.writer == nil {
		return w.ResponseWriter.Write(data)
	}
	return w.writer.Write(data)
}

func (w *gzipResponseWriter) WriteString(data string) (int, error) {
	return w.Write([]byte(data))
}

func (w *gzipResponseWriter) Close() {
	if w.writer != nil {
		_ = w.writer.Close()
	}
}

func acceptsGzip(header string) bool {
	for _, part := range strings.Split(header, ",") {
		fields := strings.Split(strings.TrimSpace(part), ";")
		if len(fields) == 0 || !strings.EqualFold(strings.TrimSpace(fields[0]), "gzip") {
			continue
		}
		qZero := false
		for _, param := range fields[1:] {
			p := strings.TrimSpace(param)
			if strings.HasPrefix(strings.ToLower(p), "q=") {
				if val, err := strconv.ParseFloat(strings.TrimSpace(p[2:]), 64); err == nil && val <= 0 {
					qZero = true
				}
			}
		}
		if !qZero {
			return true
		}
	}
	return false
}

type timingResponseWriter struct {
	gin.ResponseWriter
	start time.Time
	set   bool
}

func (w *timingResponseWriter) setTimingHeader() {
	if w.set {
		return
	}
	elapsed := time.Since(w.start)
	w.Header().Set("Server-Timing", fmt.Sprintf("app;dur=%.1f", float64(elapsed.Microseconds())/1000))
	w.set = true
}

func (w *timingResponseWriter) WriteHeader(code int) {
	w.setTimingHeader()
	w.ResponseWriter.WriteHeader(code)
}

func (w *timingResponseWriter) Write(data []byte) (int, error) {
	w.setTimingHeader()
	return w.ResponseWriter.Write(data)
}

func (w *timingResponseWriter) WriteString(data string) (int, error) {
	w.setTimingHeader()
	return w.ResponseWriter.WriteString(data)
}

func GzipMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !acceptsGzip(c.GetHeader("Accept-Encoding")) ||
			c.Request.Method == http.MethodHead ||
			c.Request.Method == http.MethodOptions ||
			c.Request.URL.Path == "/api/events" ||
			c.Request.URL.Path == "/api/breed/events" ||
			(strings.HasPrefix(c.Request.URL.Path, "/api/backups/") && strings.HasSuffix(c.Request.URL.Path, "/download")) {
			c.Next()
			return
		}
		gzw := &gzipResponseWriter{ResponseWriter: c.Writer}
		defer gzw.Close()
		c.Writer = gzw
		c.Next()
	}
}

func PerformanceMiddleware(cfg appconfig.Config) gin.HandlerFunc {
	slowAfter := time.Duration(cfg.PerfSlowRequestMS) * time.Millisecond
	if slowAfter <= 0 {
		slowAfter = 500 * time.Millisecond
	}
	return func(c *gin.Context) {
		start := time.Now()
		timingWriter := &timingResponseWriter{ResponseWriter: c.Writer, start: start}
		c.Writer = timingWriter
		c.Next()
		elapsed := time.Since(start)
		timingWriter.setTimingHeader()
		if cfg.DebugLogger != nil && cfg.DebugLogger.Enabled() && strings.HasPrefix(c.Request.URL.Path, "/api/") {
			cfg.DebugLogger.Printf(
				"http method=%s path=%s status=%d duration_ms=%s remote=%s",
				c.Request.Method,
				c.Request.URL.Path,
				c.Writer.Status(),
				strconv.FormatFloat(float64(elapsed.Microseconds())/1000, 'f', 1, 64),
				c.Request.RemoteAddr,
			)
		}
		if elapsed >= slowAfter && cfg.LogLevel != "error" {
			log.Printf("slow request method=%s path=%s status=%d duration_ms=%s", c.Request.Method, c.Request.URL.Path, c.Writer.Status(), strconv.FormatFloat(float64(elapsed.Microseconds())/1000, 'f', 1, 64))
		}
	}
}

func StaticCacheControl(value string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", value)
		c.Next()
	}
}
