package db

import (
	"context"
	"database/sql"
	"errors"
)

const upsertKV = `INSERT INTO kv (key,value,updated_at) VALUES (?,?,?)
	ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`

func (s *Store) SetKV(ctx context.Context, key, value string) error {
	_, err := s.db.ExecContext(ctx, upsertKV, key, value, now())
	return err
}

// SetKVs persists related settings together so readers cannot see a partial update.
func (s *Store) SetKVs(ctx context.Context, values map[string]string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	timestamp := now()
	for key, value := range values {
		if _, err := tx.ExecContext(ctx, upsertKV, key, value, timestamp); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) GetKV(ctx context.Context, key string) (string, bool, error) {
	row := s.reader().QueryRowContext(ctx, `SELECT value FROM kv WHERE key=?`, key)
	var v string
	err := row.Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return v, true, nil
}

func (s *Store) DeleteKV(ctx context.Context, key string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM kv WHERE key=?`, key)
	return err
}
