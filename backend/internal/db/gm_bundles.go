package db

import (
	"context"
	"database/sql"
	"encoding/json"
)

type GMItemBundle struct {
	ID          string          `json:"id"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Items       json.RawMessage `json:"items"`
	CreatedAt   string          `json:"created_at"`
	UpdatedAt   string          `json:"updated_at"`
}

type GMGrantBatch struct {
	ID          string           `json:"id"`
	Kind        string           `json:"kind"`
	BundleID    string           `json:"bundle_id,omitempty"`
	BundleName  string           `json:"bundle_name,omitempty"`
	ResendOf    string           `json:"resend_of,omitempty"`
	CreatedAt   string           `json:"created_at"`
	Receipts    []GMGrantReceipt `json:"receipts"`
	Total       int              `json:"total"`
	Succeeded   int              `json:"succeeded"`
	Failed      int              `json:"failed"`
	Unknown     int              `json:"unknown"`
	Grant       json.RawMessage  `json:"-"`
	Fingerprint string           `json:"-"`
}

type GMGrantReceipt struct {
	PlayerID       string          `json:"player_id"`
	IdempotencyKey string          `json:"idempotency_key"`
	Status         string          `json:"status"`
	Result         json.RawMessage `json:"result,omitempty"`
	Error          string          `json:"error,omitempty"`
}

func migrateGMBundles(ctx context.Context, tx *sql.Tx) error {
	return execAll(ctx, tx,
		`CREATE TABLE gm_item_bundles (
			id TEXT NOT NULL PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT NOT NULL,
			items TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE gm_grant_batches (
			id TEXT NOT NULL PRIMARY KEY,
			principal TEXT NOT NULL,
			request_key TEXT NOT NULL,
			fingerprint TEXT NOT NULL,
			kind TEXT NOT NULL,
			bundle_id TEXT NOT NULL,
			bundle_name TEXT NOT NULL,
			resend_of TEXT NOT NULL,
			grant_json TEXT NOT NULL,
			created_at TEXT NOT NULL,
			UNIQUE (principal, request_key)
		)`,
		`CREATE TABLE gm_grant_receipts (
			batch_id TEXT NOT NULL REFERENCES gm_grant_batches(id),
			position INTEGER NOT NULL,
			player_id TEXT NOT NULL,
			idempotency_key TEXT NOT NULL UNIQUE,
			status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'unknown')),
			result_json TEXT NOT NULL DEFAULT '',
			error TEXT NOT NULL DEFAULT '',
			PRIMARY KEY (batch_id, position),
			UNIQUE (batch_id, player_id)
		)`,
	)
}

const gmBundleFields = "id, name, description, items, created_at, updated_at"

type gmRowScanner interface {
	Scan(...any) error
}

func scanGMItemBundle(row gmRowScanner) (GMItemBundle, error) {
	var bundle GMItemBundle
	var items string
	err := row.Scan(&bundle.ID, &bundle.Name, &bundle.Description, &items, &bundle.CreatedAt, &bundle.UpdatedAt)
	bundle.Items = json.RawMessage(items)
	return bundle, err
}

func (s *Store) ListGMItemBundles(ctx context.Context) ([]GMItemBundle, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT `+gmBundleFields+` FROM gm_item_bundles ORDER BY name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	bundles := []GMItemBundle{}
	for rows.Next() {
		bundle, err := scanGMItemBundle(rows)
		if err != nil {
			return nil, err
		}
		bundles = append(bundles, bundle)
	}
	return bundles, rows.Err()
}

func (s *Store) GetGMItemBundle(ctx context.Context, id string) (GMItemBundle, error) {
	return scanGMItemBundle(s.reader().QueryRowContext(ctx, `SELECT `+gmBundleFields+` FROM gm_item_bundles WHERE id=?`, id))
}

func (s *Store) CreateGMItemBundle(ctx context.Context, bundle GMItemBundle) (GMItemBundle, error) {
	bundle.CreatedAt = now()
	bundle.UpdatedAt = bundle.CreatedAt
	_, err := s.db.ExecContext(ctx, `INSERT INTO gm_item_bundles (`+gmBundleFields+`) VALUES (?,?,?,?,?,?)`,
		bundle.ID, bundle.Name, bundle.Description, string(bundle.Items), bundle.CreatedAt, bundle.UpdatedAt)
	return bundle, err
}

func (s *Store) UpdateGMItemBundle(ctx context.Context, bundle GMItemBundle) (GMItemBundle, error) {
	return scanGMItemBundle(s.db.QueryRowContext(ctx, `UPDATE gm_item_bundles SET name=?, description=?, items=?, updated_at=? WHERE id=? RETURNING `+gmBundleFields,
		bundle.Name, bundle.Description, string(bundle.Items), now(), bundle.ID))
}

func (s *Store) DeleteGMItemBundle(ctx context.Context, id string) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM gm_item_bundles WHERE id=?`, id)
	if err != nil {
		return err
	}
	deleted, err := result.RowsAffected()
	if err == nil && deleted == 0 {
		return sql.ErrNoRows
	}
	return err
}

const gmGrantFields = "id, kind, bundle_id, bundle_name, resend_of, created_at, grant_json, fingerprint"

func scanGMGrantBatch(row gmRowScanner) (GMGrantBatch, error) {
	var batch GMGrantBatch
	var grant string
	err := row.Scan(&batch.ID, &batch.Kind, &batch.BundleID, &batch.BundleName, &batch.ResendOf, &batch.CreatedAt, &grant, &batch.Fingerprint)
	batch.Grant = json.RawMessage(grant)
	return batch, err
}

func (s *Store) GetGMGrantBatch(ctx context.Context, id string) (GMGrantBatch, error) {
	batch, err := scanGMGrantBatch(s.reader().QueryRowContext(ctx, `SELECT `+gmGrantFields+` FROM gm_grant_batches WHERE id=?`, id))
	if err != nil {
		return GMGrantBatch{}, err
	}
	err = s.readGMGrantReceipts(ctx, &batch)
	return batch, err
}

func (s *Store) FindGMGrantBatch(ctx context.Context, principal, key string) (GMGrantBatch, error) {
	batch, err := scanGMGrantBatch(s.reader().QueryRowContext(ctx, `SELECT `+gmGrantFields+` FROM gm_grant_batches WHERE principal=? AND request_key=?`, principal, key))
	if err != nil {
		return GMGrantBatch{}, err
	}
	err = s.readGMGrantReceipts(ctx, &batch)
	return batch, err
}

func (s *Store) ListGMGrantBatches(ctx context.Context) ([]GMGrantBatch, error) {
	// Release the read connection before loading receipts, including in-memory SQLite.
	batches, err := s.listGMGrantHeaders(ctx)
	if err != nil {
		return nil, err
	}
	for i := range batches {
		if err := s.readGMGrantReceipts(ctx, &batches[i]); err != nil {
			return nil, err
		}
	}
	return batches, nil
}

func (s *Store) listGMGrantHeaders(ctx context.Context) ([]GMGrantBatch, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT `+gmGrantFields+` FROM gm_grant_batches ORDER BY rowid DESC LIMIT 50`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	batches := []GMGrantBatch{}
	for rows.Next() {
		batch, err := scanGMGrantBatch(rows)
		if err != nil {
			return nil, err
		}
		batches = append(batches, batch)
	}
	return batches, rows.Err()
}

func (s *Store) readGMGrantReceipts(ctx context.Context, batch *GMGrantBatch) error {
	rows, err := s.reader().QueryContext(ctx, `SELECT player_id, idempotency_key, status, result_json, error
		FROM gm_grant_receipts WHERE batch_id=? ORDER BY position`, batch.ID)
	if err != nil {
		return err
	}
	defer rows.Close()

	batch.Receipts = []GMGrantReceipt{}
	for rows.Next() {
		var receipt GMGrantReceipt
		var result string
		if err := rows.Scan(&receipt.PlayerID, &receipt.IdempotencyKey, &receipt.Status, &result, &receipt.Error); err != nil {
			return err
		}
		receipt.Result = json.RawMessage(result)
		switch receipt.Status {
		case "succeeded":
			batch.Succeeded++
		case "failed":
			batch.Failed++
		default:
			batch.Unknown++
			receipt.Status = "unknown"
			if receipt.Error == "" {
				receipt.Error = "A result has not been recorded for this player"
			}
		}
		batch.Receipts = append(batch.Receipts, receipt)
	}
	batch.Total = len(batch.Receipts)
	return rows.Err()
}

func (s *Store) ReserveGMGrantBatch(ctx context.Context, principal, key string, batch GMGrantBatch) (bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `INSERT INTO gm_grant_batches (`+gmGrantFields+`, principal, request_key)
		VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(principal, request_key) DO NOTHING`,
		batch.ID, batch.Kind, batch.BundleID, batch.BundleName, batch.ResendOf, now(), string(batch.Grant), batch.Fingerprint, principal, key)
	if err != nil {
		return false, err
	}
	inserted, err := result.RowsAffected()
	if err != nil || inserted == 0 {
		return false, err
	}
	for position, receipt := range batch.Receipts {
		if _, err := tx.ExecContext(ctx, `INSERT INTO gm_grant_receipts
			(batch_id, position, player_id, idempotency_key, status) VALUES (?,?,?,?,'pending')`,
			batch.ID, position, receipt.PlayerID, receipt.IdempotencyKey); err != nil {
			return false, err
		}
	}
	return true, tx.Commit()
}

func (s *Store) StartGMGrantReceipt(ctx context.Context, key string) (bool, error) {
	result, err := s.db.ExecContext(ctx, `UPDATE gm_grant_receipts SET status='running' WHERE idempotency_key=? AND status='pending'`, key)
	if err != nil {
		return false, err
	}
	started, err := result.RowsAffected()
	return started == 1, err
}

func (s *Store) FinishGMGrantReceipt(ctx context.Context, receipt GMGrantReceipt) error {
	_, err := s.db.ExecContext(ctx, `UPDATE gm_grant_receipts SET status=?, result_json=?, error=?
		WHERE idempotency_key=? AND status='running'`, receipt.Status, string(receipt.Result), receipt.Error, receipt.IdempotencyKey)
	return err
}

func (s *Store) CancelPendingGMGrantReceipts(ctx context.Context, batchID string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE gm_grant_receipts
		SET status='failed', error='Batch stopped before contacting this player'
		WHERE batch_id=? AND status='pending'`, batchID)
	return err
}
