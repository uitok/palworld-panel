package mods

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"palpanel/internal/server"
	"palpanel/internal/steamcmd"
)

const workshopSteamAccountKey = "steam_workshop_account_name"

var ErrSteamAccountRequired = errors.New("Steam account name is required")

func (m Manager) WorkshopAuthStatus(ctx context.Context) (steamcmd.LoginStatus, error) {
	qr, err := m.depot.LoginStatus()
	if err != nil {
		return qr, fmt.Errorf("read Steam Workshop QR credentials: %w", err)
	}
	if qr.LoggedIn {
		return qr, nil
	}
	accountName, _, err := m.store.GetKV(ctx, workshopSteamAccountKey)
	if err != nil {
		return steamcmd.LoginStatus{}, fmt.Errorf("read Steam Workshop account: %w", err)
	}
	status, err := m.steamAuth.CredentialStatus(accountName)
	status.QRSupported = qr.QRSupported
	if err != nil {
		return status, fmt.Errorf("read Steam Workshop credentials: %w", err)
	}
	mode, modeErr := m.workshopRuntimeMode(ctx)
	if modeErr != nil {
		return status, fmt.Errorf("read runtime mode: %w", modeErr)
	}
	if mode != server.RuntimeWindowsSteamCMD {
		installed, imageErr := m.runner.ImageExists(ctx)
		if imageErr != nil && !status.QRSupported {
			return status, fmt.Errorf("check Docker/Wine SteamCMD runner: %w", imageErr)
		}
		status.SteamCMDInstalled = installed
		if !installed {
			status.LoggedIn = false
			status.VerificationRequired = true
			status.Message = "Install or update the server before configuring Workshop credentials."
		}
	}
	return status, nil
}

func (m Manager) StartWorkshopLogin(ctx context.Context, request steamcmd.LoginRequest) (steamcmd.LoginStatus, error) {
	m.authWrite.Lock()
	defer m.authWrite.Unlock()
	status, err := m.steamAuth.Authenticate(ctx, request)
	if err != nil {
		return status, err
	}
	return m.activateWorkshopPassword(ctx, status)
}

func (m Manager) VerifyWorkshopLogin(ctx context.Context, accountName, steamGuardCode string) (steamcmd.LoginStatus, error) {
	m.authWrite.Lock()
	defer m.authWrite.Unlock()
	if strings.TrimSpace(accountName) == "" {
		status, statusErr := m.steamAuth.CredentialStatus("")
		if statusErr != nil {
			return status, statusErr
		}
		accountName = status.AccountName
		if strings.TrimSpace(accountName) == "" {
			accountName, statusErr = m.resolveWorkshopAccount(ctx, "")
			if statusErr != nil {
				return status, statusErr
			}
		}
	}
	status, err := m.steamAuth.VerifyCredentials(ctx, accountName, steamGuardCode)
	if err != nil {
		return status, err
	}
	return m.activateWorkshopPassword(ctx, status)
}

func (m Manager) activateWorkshopPassword(ctx context.Context, status steamcmd.LoginStatus) (steamcmd.LoginStatus, error) {
	if err := m.store.SetKV(ctx, workshopSteamAccountKey, status.AccountName); err != nil {
		return status, fmt.Errorf("save Steam Workshop account: %w", err)
	}
	if err := m.depot.Clear(ctx); err != nil {
		return status, fmt.Errorf("clear previous Steam QR credentials: %w", err)
	}
	qr, err := m.depot.LoginStatus()
	status.QRSupported = qr.QRSupported
	if err != nil {
		return status, err
	}
	return status, nil
}

func (m Manager) ClearWorkshopLogin(ctx context.Context) (steamcmd.LoginStatus, error) {
	m.authWrite.Lock()
	defer m.authWrite.Unlock()
	qrErr := m.depot.Clear(ctx)
	password, passwordErr := m.steamAuth.ClearCredentials(ctx)
	accountErr := m.store.SetKV(ctx, workshopSteamAccountKey, "")
	qr, statusErr := m.depot.LoginStatus()
	password.QRSupported = qr.QRSupported
	return password, errors.Join(qrErr, passwordErr, accountErr, statusErr)
}

func (m Manager) RequireWorkshopLogin(ctx context.Context) (steamcmd.LoginStatus, error) {
	qr, err := m.depot.LoginStatus()
	if err != nil || qr.LoggedIn {
		return qr, err
	}
	accountName, _, err := m.store.GetKV(ctx, workshopSteamAccountKey)
	if err != nil {
		return steamcmd.LoginStatus{}, fmt.Errorf("read Steam Workshop account: %w", err)
	}
	return m.steamAuth.RequireCredentials(ctx, accountName)
}

func (m Manager) StartWorkshopQR(ctx context.Context) (steamcmd.QRStatus, error) {
	m.authWrite.Lock()
	defer m.authWrite.Unlock()
	return m.depot.StartQR(ctx, m.cfg.WorkshopAppID)
}

func (m Manager) WorkshopQRStatus() steamcmd.QRStatus { return m.depot.QRStatus() }

func (m Manager) CancelWorkshopQR() steamcmd.QRStatus { return m.depot.CancelQR() }

func (m Manager) resolveWorkshopAccount(ctx context.Context, supplied string) (string, error) {
	accountName := strings.TrimSpace(supplied)
	if accountName != "" {
		return accountName, nil
	}
	stored, configured, err := m.store.GetKV(ctx, workshopSteamAccountKey)
	if err != nil {
		return "", fmt.Errorf("read Steam Workshop account: %w", err)
	}
	stored = strings.TrimSpace(stored)
	if !configured || stored == "" {
		return "", ErrSteamAccountRequired
	}
	return stored, nil
}
