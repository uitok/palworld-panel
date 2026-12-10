package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

type SaveSource struct {
	ID            string   `json:"id"`
	InstanceID    string   `json:"instance_id"`
	Name          string   `json:"name"`
	Kind          string   `json:"kind"`
	Path          string   `json:"path,omitempty"`
	Active        bool     `json:"active"`
	Fingerprint   string   `json:"fingerprint,omitempty"`
	ParserVersion string   `json:"parser_version,omitempty"`
	Warnings      []string `json:"warnings,omitempty"`
	IndexedAt     string   `json:"indexed_at,omitempty"`
	CreatedAt     string   `json:"created_at"`
	UpdatedAt     string   `json:"updated_at"`
}

// MarshalJSON derives access metadata from the source kind so freshly imported
// sources have the same response shape as sources read back from SQLite.
func (source SaveSource) MarshalJSON() ([]byte, error) {
	type storedSource SaveSource
	readOnly := source.Kind != "server"
	mode := "live"
	if readOnly {
		mode = "archive"
	}
	if source.InstanceID == "" {
		source.InstanceID = DefaultInstanceID
	}
	return json.Marshal(struct {
		storedSource
		WorldMode string `json:"world_mode"`
		ReadOnly  bool   `json:"read_only"`
	}{storedSource(source), mode, readOnly})
}

func (s *Store) UpsertSaveSource(ctx context.Context, source SaveSource) error {
	if strings.TrimSpace(source.ID) == "" || strings.TrimSpace(source.Name) == "" || strings.TrimSpace(source.Kind) == "" {
		return errors.New("save source id, name and kind are required")
	}
	stamp := now()
	if source.CreatedAt == "" {
		source.CreatedAt = stamp
	}
	source.UpdatedAt = stamp
	_, err := s.db.ExecContext(ctx, `INSERT INTO save_sources(id,name,kind,path,active,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,path=excluded.path,updated_at=excluded.updated_at`,
		source.ID, source.Name, source.Kind, source.Path, boolInt(source.Active), source.CreatedAt, source.UpdatedAt)
	return err
}

func (s *Store) ListSaveSources(ctx context.Context) ([]SaveSource, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT id,instance_id,name,kind,path,active,fingerprint,parser_version,warnings_json,indexed_at,created_at,updated_at FROM save_sources ORDER BY active DESC,created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []SaveSource{}
	for rows.Next() {
		var item SaveSource
		var active int
		var warningsJSON string
		if err := rows.Scan(&item.ID, &item.InstanceID, &item.Name, &item.Kind, &item.Path, &active, &item.Fingerprint, &item.ParserVersion, &warningsJSON, &item.IndexedAt, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		item.Active = active == 1
		item.Warnings = decodeTags(warningsJSON)
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Store) GetSaveSource(ctx context.Context, id string) (SaveSource, error) {
	var item SaveSource
	var active int
	var warningsJSON string
	err := s.reader().QueryRowContext(ctx, `SELECT id,instance_id,name,kind,path,active,fingerprint,parser_version,warnings_json,indexed_at,created_at,updated_at FROM save_sources WHERE id=?`, id).
		Scan(&item.ID, &item.InstanceID, &item.Name, &item.Kind, &item.Path, &active, &item.Fingerprint, &item.ParserVersion, &warningsJSON, &item.IndexedAt, &item.CreatedAt, &item.UpdatedAt)
	item.Active = active == 1
	item.Warnings = decodeTags(warningsJSON)
	return item, err
}

func (s *Store) ActiveSaveSource(ctx context.Context) (SaveSource, error) {
	var item SaveSource
	var active int
	var warningsJSON string
	err := s.reader().QueryRowContext(ctx, `SELECT id,instance_id,name,kind,path,active,fingerprint,parser_version,warnings_json,indexed_at,created_at,updated_at FROM save_sources WHERE active=1 LIMIT 1`).
		Scan(&item.ID, &item.InstanceID, &item.Name, &item.Kind, &item.Path, &active, &item.Fingerprint, &item.ParserVersion, &warningsJSON, &item.IndexedAt, &item.CreatedAt, &item.UpdatedAt)
	item.Active = active == 1
	item.Warnings = decodeTags(warningsJSON)
	return item, err
}

func (s *Store) UpdateSaveSourceIndex(ctx context.Context, id, fingerprint, parserVersion string, warnings []string, indexedAt string) error {
	result, err := s.db.ExecContext(ctx, `UPDATE save_sources SET fingerprint=?,parser_version=?,warnings_json=?,indexed_at=?,updated_at=? WHERE id=?`, fingerprint, parserVersion, encodeTags(warnings), indexedAt, now(), id)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) ActivateSaveSource(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE save_sources SET active=0,updated_at=? WHERE active=1`, now()); err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `UPDATE save_sources SET active=1,updated_at=? WHERE id=?`, now(), id)
	if err != nil {
		return err
	}
	count, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return sql.ErrNoRows
	}
	return tx.Commit()
}

func (s *Store) DeleteSaveSource(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM save_sources WHERE id=? AND kind!='server' AND active=0`, id)
	if err != nil {
		return err
	}
	count, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}
