package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	"palpanel/internal/mods"
	"palpanel/internal/steamcmd"
)

const maxSteamAuthRequestBytes = 4 << 10

type workshopAuthRequest struct {
	AccountName    string `json:"account_name"`
	Password       string `json:"password"`
	SteamGuardCode string `json:"steam_guard_code"`
}

func (s *Server) workshopAuthStatus(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	status, err := s.mods.WorkshopAuthStatus(c.Request.Context())
	if err != nil {
		failSteamAuth(c, "status", err)
		return
	}
	ok(c, status)
}

func (s *Server) startWorkshopAuth(c *gin.Context) {
	request, valid := decodeWorkshopAuthRequest(c)
	if !valid {
		return
	}
	status, err := s.mods.StartWorkshopLogin(c.Request.Context(), steamcmd.LoginRequest{
		AccountName:    request.AccountName,
		Password:       request.Password,
		SteamGuardCode: request.SteamGuardCode,
	})
	if err != nil {
		failSteamAuth(c, "start", err)
		return
	}
	ok(c, status)
}

func (s *Server) verifyWorkshopAuth(c *gin.Context) {
	request, valid := decodeWorkshopAuthRequest(c)
	if !valid {
		return
	}
	status, err := s.mods.VerifyWorkshopLogin(c.Request.Context(), request.AccountName, request.SteamGuardCode)
	if err != nil {
		failSteamAuth(c, "verify", err)
		return
	}
	ok(c, status)
}

func (s *Server) clearWorkshopAuth(c *gin.Context) {
	status, err := s.mods.ClearWorkshopLogin(c.Request.Context())
	if err != nil {
		failSteamAuth(c, "clear", err)
		return
	}
	ok(c, status)
}

func (s *Server) startWorkshopQR(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	status, err := s.mods.StartWorkshopQR(c.Request.Context())
	if err != nil {
		failSteamAuth(c, "qr_start", err)
		return
	}
	ok(c, status)
}

func (s *Server) workshopQRStatus(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	ok(c, s.mods.WorkshopQRStatus())
}

func (s *Server) cancelWorkshopQR(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	ok(c, s.mods.CancelWorkshopQR())
}

func (s *Server) requireWorkshopLogin(c *gin.Context) bool {
	_, err := s.mods.RequireWorkshopLogin(c.Request.Context())
	if err == nil {
		return true
	}
	if errors.Is(err, steamcmd.ErrLoginRequired) {
		fail(c, http.StatusUnauthorized, "steam_login_required", err.Error())
		return false
	}
	failSteamAuth(c, "verify", err)
	return false
}

func decodeWorkshopAuthRequest(c *gin.Context) (workshopAuthRequest, bool) {
	var request workshopAuthRequest
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxSteamAuthRequestBytes)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil && !errors.Is(err, io.EOF) {
		fail(c, http.StatusBadRequest, "invalid_steam_auth_request", "request may contain only account_name, password, and steam_guard_code strings")
		return workshopAuthRequest{}, false
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		fail(c, http.StatusBadRequest, "invalid_steam_auth_request", "request must contain one JSON object")
		return workshopAuthRequest{}, false
	}
	return request, true
}

func failSteamAuth(c *gin.Context, operation string, err error) {
	switch {
	case errors.Is(err, steamcmd.ErrInvalidAccountName):
		fail(c, http.StatusBadRequest, "invalid_steam_account", err.Error())
	case errors.Is(err, steamcmd.ErrSteamGuardRequired):
		fail(c, http.StatusConflict, "steam_guard_required", steamcmd.ErrSteamGuardRequired.Error())
	case errors.Is(err, steamcmd.ErrSteamMobileConfirmationRequired):
		fail(c, http.StatusConflict, "steam_mobile_confirmation_required", steamcmd.ErrSteamMobileConfirmationRequired.Error())
	case errors.Is(err, steamcmd.ErrInvalidCredentials):
		fail(c, http.StatusUnauthorized, "invalid_steam_credentials", steamcmd.ErrInvalidCredentials.Error())
	case errors.Is(err, steamcmd.ErrLoginRequired):
		fail(c, http.StatusUnauthorized, "steam_login_required", steamcmd.ErrLoginRequired.Error())
	case errors.Is(err, steamcmd.ErrSteamRateLimited):
		fail(c, http.StatusTooManyRequests, "steam_rate_limited", steamcmd.ErrSteamRateLimited.Error())
	case errors.Is(err, steamcmd.ErrSteamOwnershipRequired):
		fail(c, http.StatusForbidden, "steam_ownership_required", steamcmd.ErrSteamOwnershipRequired.Error())
	case errors.Is(err, steamcmd.ErrDepotUnsupported):
		fail(c, http.StatusConflict, "steam_qr_unsupported", steamcmd.ErrDepotUnsupported.Error())
	case errors.Is(err, mods.ErrSteamAccountRequired):
		fail(c, http.StatusBadRequest, "steam_account_required", mods.ErrSteamAccountRequired.Error())
	case errors.Is(err, steamcmd.ErrInteractiveLogin):
		fail(c, http.StatusConflict, "steam_login_unsupported", err.Error())
	case errors.Is(err, context.Canceled):
		fail(c, http.StatusRequestTimeout, "steam_login_cancelled", "Steam login operation was cancelled")
	case errors.Is(err, context.DeadlineExceeded):
		fail(c, http.StatusGatewayTimeout, "steam_login_timeout", "Steam login verification timed out")
	default:
		fail(c, http.StatusBadGateway, "steam_login_"+operation+"_failed", "Steam login operation failed")
	}
}
