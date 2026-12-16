package mods

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	maxWorkshopPreviewBytes = 5 * 1024 * 1024
	workshopPreviewTimeout  = 15 * time.Second
)

var allowedWorkshopPreviewHosts = map[string]bool{
	"images.steamusercontent.com":        true,
	"steamuserimages-a.akamaihd.net":     true,
	"steamcdn-a.akamaihd.net":            true,
	"shared.akamai.steamstatic.com":      true,
	"shared.fastly.steamstatic.com":      true,
	"clan.fastly.steamstatic.com":        true,
	"cdn.akamai.steamstatic.com":         true,
	"cdn.cloudflare.steamstatic.com":     true,
	"avatars.steamstatic.com":            true,
	"community.akamai.steamstatic.com":   true,
	"community.cloudflare.steamstatic.com": true,
	"community.fastly.steamstatic.com":   true,
}

func ValidateWorkshopPreviewURL(rawURL string) (*url.URL, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return nil, SteamAPIError{Status: http.StatusBadRequest, Code: "invalid_preview_url", Message: "preview url is required"}
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || !strings.EqualFold(parsed.Scheme, "https") || parsed.User != nil || parsed.Port() != "" {
		return nil, SteamAPIError{Status: http.StatusBadRequest, Code: "invalid_preview_url", Message: "preview url must be a standard https Steam CDN URL"}
	}
	host := strings.ToLower(parsed.Hostname())
	if !allowedWorkshopPreviewHosts[host] {
		return nil, SteamAPIError{Status: http.StatusBadRequest, Code: "disallowed_preview_host", Message: "preview image host is not allowed"}
	}
	return parsed, nil
}

func (m Manager) FetchWorkshopPreview(ctx context.Context, rawURL string) ([]byte, string, error) {
	return m.workshop.FetchPreview(ctx, rawURL)
}

func (s *WorkshopService) FetchPreview(ctx context.Context, rawURL string) ([]byte, string, error) {
	parsed, err := ValidateWorkshopPreviewURL(rawURL)
	if err != nil {
		return nil, "", err
	}
	baseClient, err := s.client.clientForRequest()
	if err != nil {
		return nil, "", SteamAPIError{Status: http.StatusBadGateway, Code: "preview_proxy_error", Message: err.Error()}
	}
	reqCtx, cancel := context.WithTimeout(ctx, workshopPreviewTimeout)
	defer cancel()
	client := &http.Client{
		Transport: baseClient.Transport,
		Timeout:   workshopPreviewTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return fmt.Errorf("too many redirects")
			}
			_, checkErr := ValidateWorkshopPreviewURL(req.URL.String())
			return checkErr
		},
	}
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return nil, "", SteamAPIError{Status: http.StatusBadRequest, Code: "invalid_preview_url", Message: err.Error()}
	}
	req.Header.Set("Accept", "image/*")
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", SteamAPIError{Status: http.StatusBadGateway, Code: "preview_fetch_failed", Message: err.Error()}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", SteamAPIError{Status: http.StatusBadGateway, Code: "preview_upstream_status", Message: fmt.Sprintf("upstream returned %d", resp.StatusCode)}
	}
	contentType := strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0])
	if !strings.HasPrefix(strings.ToLower(contentType), "image/") {
		return nil, "", SteamAPIError{Status: http.StatusBadGateway, Code: "preview_not_image", Message: "upstream response is not an image"}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxWorkshopPreviewBytes+1))
	if err != nil {
		return nil, "", SteamAPIError{Status: http.StatusBadGateway, Code: "preview_read_failed", Message: err.Error()}
	}
	if len(data) > maxWorkshopPreviewBytes {
		return nil, "", SteamAPIError{Status: http.StatusBadGateway, Code: "preview_too_large", Message: "preview image exceeds 5 MiB limit"}
	}
	return data, contentType, nil
}
