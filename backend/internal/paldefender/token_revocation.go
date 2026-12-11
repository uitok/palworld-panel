package paldefender

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"
)

var (
	ErrRESTTokenNotFound  = errors.New("PalDefender REST token name was not found")
	ErrRESTTokenAmbiguous = errors.New("PalDefender REST token name matches more than one file")
	restTokenWriteMu      sync.Mutex
)

type RESTTokenRevocation struct {
	Name           string `json:"name"`
	Revoked        bool   `json:"revoked"`
	ReloadRequired bool   `json:"reload_required"`
}

type restTokenFile struct {
	Name        string
	Token       string
	Permissions json.RawMessage
	path        string
}

func (m Manager) readRESTTokenFiles() ([]restTokenFile, error) {
	dir := m.tokensDir()
	if err := m.cfg.ValidateManagedPath(dir, false); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var tokens []restTokenFile
	for _, entry := range entries {
		if !strings.EqualFold(filepath.Ext(entry.Name()), ".json") || strings.EqualFold(entry.Name(), "TokenExample.json") || !entry.Type().IsRegular() {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		info, err := entry.Info()
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() || info.Size() > 1<<20 {
			continue
		}
		raw, err := os.ReadFile(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var token restTokenFile
		if json.Unmarshal(raw, &token) != nil || token.Name == "" || strings.TrimSpace(token.Token) == "" {
			continue
		}
		token.path = path
		tokens = append(tokens, token)
	}
	return tokens, nil
}

func (m Manager) RevokeRESTToken(ctx context.Context, name string) (RESTTokenRevocation, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 256 || strings.ContainsFunc(name, unicode.IsControl) {
		return RESTTokenRevocation{}, invalidRESTRequest("a valid token name is required")
	}
	restTokenWriteMu.Lock()
	defer restTokenWriteMu.Unlock()

	tokens, err := m.readRESTTokenFiles()
	if err != nil {
		return RESTTokenRevocation{}, err
	}
	var target *restTokenFile
	for i := range tokens {
		if tokens[i].Name == name {
			if target != nil {
				return RESTTokenRevocation{}, ErrRESTTokenAmbiguous
			}
			target = &tokens[i]
		}
	}
	if target == nil {
		return RESTTokenRevocation{}, ErrRESTTokenNotFound
	}

	active, _, err := m.store.GetKV(ctx, kvRESTToken)
	if err != nil {
		return RESTTokenRevocation{}, err
	}
	isActive := strings.TrimSpace(active) == strings.TrimSpace(target.Token)
	if isActive {
		if err := m.store.DeleteKV(ctx, kvRESTToken); err != nil {
			return RESTTokenRevocation{}, err
		}
	}
	if err := os.Remove(target.path); err != nil {
		if isActive {
			restoreCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
			defer cancel()
			err = errors.Join(err, m.store.SetKV(restoreCtx, kvRESTToken, active))
		}
		return RESTTokenRevocation{}, fmt.Errorf("could not remove the token file: %w", err)
	}

	result := RESTTokenRevocation{Name: name, Revoked: true, ReloadRequired: true}
	verifyCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	reloadToken := strings.TrimSpace(active)
	if reloadToken == "" {
		reloadToken = strings.TrimSpace(target.Token)
	}
	// The runtime may keep removed tokens in memory until its REST API reloads.
	_ = m.reloadConfigWithToken(verifyCtx, reloadToken)
	var restErr *RESTError
	probeErr := m.doRESTWithToken(verifyCtx, strings.TrimSpace(target.Token), http.MethodGet, "/v1/pdapi/version", nil, nil)
	if errors.As(probeErr, &restErr) && restErr.Status == http.StatusUnauthorized {
		result.ReloadRequired = false
	}
	return result, nil
}
