package mods

import (
	"context"
	"fmt"
	"runtime"
	"strings"

	"palpanel/internal/server"
	"palpanel/internal/steamcmd"
)

type nativeWorkshopDownloader interface {
	Ensure(context.Context) error
	DownloadWorkshopTo(context.Context, string, string, string) error
}

type workshopAuthenticator interface {
	CredentialStatus(string) (steamcmd.LoginStatus, error)
	Authenticate(context.Context, steamcmd.LoginRequest) (steamcmd.LoginStatus, error)
	VerifyCredentials(context.Context, string, string) (steamcmd.LoginStatus, error)
	ClearCredentials(context.Context) (steamcmd.LoginStatus, error)
	RequireCredentials(context.Context, string) (steamcmd.LoginStatus, error)
}

type workshopDepotDownloader interface {
	LoginStatus() (steamcmd.LoginStatus, error)
	StartQR(context.Context, string) (steamcmd.QRStatus, error)
	QRStatus() steamcmd.QRStatus
	CancelQR() steamcmd.QRStatus
	Clear(context.Context) error
	DownloadWorkshopTo(context.Context, string, string, string) error
}

func (m Manager) workshopRuntimeMode(ctx context.Context) (string, error) {
	mode, configured, err := m.store.GetKV(ctx, "runtime_mode")
	if err != nil {
		return "", err
	}
	mode = strings.TrimSpace(mode)
	if !configured || (mode != server.RuntimeWindowsSteamCMD && mode != server.RuntimeWineDocker) {
		return server.RecommendedRuntimeForOS(runtime.GOOS), nil
	}
	return mode, nil
}

func (m Manager) downloadWorkshopTo(ctx context.Context, jobID, itemID, destination string) error {
	qr, err := m.depot.LoginStatus()
	if err != nil {
		return fmt.Errorf("read Steam Workshop QR authorization: %w", err)
	}
	if qr.AuthMethod == "qr" && qr.LoggedIn {
		m.update(jobID, "running", 50, "downloading Steam Workshop item with DepotDownloader", "")
		if err := m.depot.DownloadWorkshopTo(ctx, m.cfg.WorkshopAppID, itemID, destination); err != nil {
			return fmt.Errorf("DepotDownloader Workshop download: %w", err)
		}
		return nil
	}
	mode, err := m.workshopRuntimeMode(ctx)
	if err != nil {
		return fmt.Errorf("read runtime mode: %w", err)
	}
	if mode == server.RuntimeWindowsSteamCMD {
		m.update(jobID, "running", 10, "preparing native SteamCMD", "")
		if err := m.native.Ensure(ctx); err != nil {
			return fmt.Errorf("prepare native SteamCMD: %w", err)
		}
		m.update(jobID, "running", 50, "downloading Steam Workshop item with native SteamCMD", "")
		if err := m.native.DownloadWorkshopTo(ctx, m.cfg.WorkshopAppID, itemID, destination); err != nil {
			return fmt.Errorf("native SteamCMD Workshop download: %w", err)
		}
		return nil
	}

	m.update(jobID, "running", 10, "checking wine runner image", "")
	imageExists, err := m.runner.ImageExists(ctx)
	if err != nil {
		return fmt.Errorf("check wine runner image: %w", err)
	}
	if !imageExists {
		m.update(jobID, "running", 20, "building wine runner image", "")
		if err := m.runner.BuildImage(ctx); err != nil {
			return fmt.Errorf("build wine runner image: %w", err)
		}
	}
	m.update(jobID, "running", 50, "downloading Steam Workshop item", "")
	accountName, _, err := m.store.GetKV(ctx, workshopSteamAccountKey)
	if err != nil {
		return fmt.Errorf("read Steam Workshop account: %w", err)
	}
	if err := m.runner.DownloadWorkshopTo(ctx, itemID, destination, accountName); err != nil {
		return fmt.Errorf("Docker/Wine Workshop download: %w", err)
	}
	return nil
}
