package steamcmd

import (
	"context"
	"errors"
	"os"
	"sync"
	"time"

	"palpanel/internal/id"
)

const (
	qrSessionTTL = 3 * time.Minute
	qrStartWait  = 8 * time.Second
)

type QRState string

const (
	QRIdle        QRState = "idle"
	QRStarting    QRState = "starting"
	QRPendingScan QRState = "pending_scan"
	QRAuthorized  QRState = "authorized"
	QRExpired     QRState = "expired"
	QRFailed      QRState = "failed"
)

type QRStatus struct {
	SessionID    string  `json:"session_id,omitempty"`
	State        QRState `json:"state"`
	ChallengeURL string  `json:"challenge_url,omitempty"`
	ExpiresAt    string  `json:"expires_at,omitempty"`
	AccountName  string  `json:"account_name,omitempty"`
	Message      string  `json:"message,omitempty"`
	Error        string  `json:"error,omitempty"`
}

type depotAttempt struct {
	QRStatus
	cancel context.CancelFunc
	ready  chan struct{}
	done   chan struct{}
	signal sync.Once
}

func (d *DepotDownloader) StartQR(ctx context.Context, appID string) (QRStatus, error) {
	if !d.Supported() {
		return QRStatus{}, ErrDepotUnsupported
	}
	if err := validateNumericID("Workshop app", appID); err != nil {
		return QRStatus{}, err
	}
	d.change.Lock()
	d.state.Lock()
	attempt := d.active
	if attempt == nil || (attempt.State != QRStarting && attempt.State != QRPendingScan) {
		// The attempt survives the POST and has its own cancellation and deadline.
		runCtx, cancel := context.WithTimeout(context.Background(), defaultDownloadTimeout+qrSessionTTL)
		attempt = &depotAttempt{
			QRStatus: QRStatus{SessionID: id.New("steamqr"), State: QRStarting},
			cancel:   cancel, ready: make(chan struct{}), done: make(chan struct{}),
		}
		d.active = attempt
		go d.authorizeQR(runCtx, attempt, appID)
	}
	d.state.Unlock()
	d.change.Unlock()

	wait := time.NewTimer(qrStartWait)
	defer wait.Stop()
	select {
	case <-attempt.ready:
	case <-wait.C:
	case <-ctx.Done():
		return QRStatus{}, ctx.Err()
	}
	d.state.Lock()
	defer d.state.Unlock()
	if d.active != attempt {
		return QRStatus{State: QRIdle}, nil
	}
	return attempt.QRStatus, nil
}

func (d *DepotDownloader) QRStatus() QRStatus {
	d.state.Lock()
	defer d.state.Unlock()
	if d.active == nil {
		return QRStatus{State: QRIdle}
	}
	return d.active.QRStatus
}

func (d *DepotDownloader) CancelQR() QRStatus {
	d.change.Lock()
	defer d.change.Unlock()
	d.cancelQR()
	return QRStatus{State: QRIdle}
}

func (d *DepotDownloader) cancelQR() {
	d.state.Lock()
	attempt := d.active
	d.active = nil
	if attempt != nil {
		attempt.cancel()
	}
	d.state.Unlock()
	if attempt != nil {
		<-attempt.done
	}
}

func (d *DepotDownloader) Clear(ctx context.Context) error {
	d.change.Lock()
	defer d.change.Unlock()
	d.cancelQR()
	release, err := d.acquire(ctx)
	if err != nil {
		return err
	}
	defer release()
	return d.files.removeManagedDirectory(d.sessionDir())
}

func (d *DepotDownloader) acquire(ctx context.Context) (func(), error) {
	select {
	case d.gate <- struct{}{}:
		return func() { <-d.gate }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (d *DepotDownloader) publish(attempt *depotAttempt, status QRStatus) {
	d.state.Lock()
	defer d.state.Unlock()
	if d.active != attempt {
		return
	}
	status.SessionID = attempt.SessionID
	attempt.QRStatus = status
	attempt.signal.Do(func() { close(attempt.ready) })
}

func (d *DepotDownloader) authorizeQR(ctx context.Context, attempt *depotAttempt, appID string) {
	defer close(attempt.done)
	defer attempt.cancel()
	defer attempt.signal.Do(func() { close(attempt.ready) })
	account, err := d.runQR(ctx, attempt, appID)
	switch {
	case err == nil:
		d.publish(attempt, QRStatus{State: QRAuthorized, AccountName: account})
	case errors.Is(err, context.Canceled):
		d.publish(attempt, QRStatus{State: QRIdle})
	case errors.Is(err, context.DeadlineExceeded):
		d.publish(attempt, QRStatus{State: QRExpired})
	default:
		status := QRStatus{State: QRFailed, Error: "steam_qr_failed", Message: "Steam QR sign-in failed."}
		switch {
		case errors.Is(err, ErrSteamRateLimited):
			status.Error, status.Message = "steam_rate_limited", ErrSteamRateLimited.Error()
		case errors.Is(err, ErrSteamOwnershipRequired):
			status.Error, status.Message = "steam_ownership_required", ErrSteamOwnershipRequired.Error()
		case errors.Is(err, errDepotSetup):
			status.Error, status.Message = "steam_qr_setup_failed", "DepotDownloader could not be prepared for QR sign-in."
		}
		d.publish(attempt, status)
	}
}

func (d *DepotDownloader) runQR(ctx context.Context, attempt *depotAttempt, appID string) (string, error) {
	release, err := d.acquire(ctx)
	if err != nil {
		return "", err
	}
	defer release()
	binary, err := d.ensure(ctx)
	if err != nil {
		return "", errors.Join(errDepotSetup, err)
	}
	runCtx, cancel := context.WithTimeout(ctx, qrSessionTTL)
	defer cancel()
	deadline, _ := runCtx.Deadline()
	parser := depotQRParser{challenge: func(challenge string) {
		d.publish(attempt, QRStatus{
			State: QRPendingScan, ChallengeURL: challenge, ExpiresAt: deadline.UTC().Format(time.RFC3339),
		})
	}}
	var account string
	var cache []byte
	err = d.withDepotProcess(runCtx, binary, nil, []string{"-qr", "-remember-password", "-app", appID, "-pubfile", "0"}, parser.line, func(cachePath string, runErr error) error {
		if parser.failure != nil {
			return parser.failure
		}
		// Pubfile 0 intentionally has no downloadable item. Require a
		// successful Steam logon and the saved login token to accept the probe.
		if !parser.signedIn {
			return errors.Join(errors.New("DepotDownloader did not complete Steam sign-in"), runErr)
		}
		var err error
		cache, err = readDepotFile(cachePath, maxDepotCache)
		if err != nil {
			return err
		}
		account, err = depotCacheAccount(cache)
		return err
	})
	if err != nil {
		return "", err
	}
	d.state.Lock()
	defer d.state.Unlock()
	if ctx.Err() != nil || d.active != attempt {
		return "", context.Canceled
	}
	return account, d.saveDepotCredentials(account, cache)
}

func (d *DepotDownloader) LoginStatus() (LoginStatus, error) {
	status := LoginStatus{QRSupported: d.Supported()}
	if !status.QRSupported {
		return status, nil
	}
	record, err := d.readDepotCredentials()
	if errors.Is(err, os.ErrNotExist) {
		return status, nil
	}
	if err != nil {
		return status, err
	}
	status.Supported = true
	status.CredentialsSecure = true
	status.LoggedIn = true
	status.AuthMethod = "qr"
	status.AccountName = record.AccountName
	status.LastVerifiedAt = record.LastVerifiedAt.Format(time.RFC3339)
	return status, nil
}
