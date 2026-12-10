package db

import (
	"context"
	"database/sql"
	"time"
)

type BreedingResult struct {
	ID          string `json:"id"`
	JobID       string `json:"job_id"`
	Subject     string `json:"subject"`
	SourceID    string `json:"source_id"`
	Fingerprint string `json:"fingerprint"`
	RequestJSON string `json:"request_json"`
	ResultJSON  string `json:"result_json"`
	Status      string `json:"status"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
}

type BreedingPreset struct {
	ID         string `json:"id"`
	Subject    string `json:"subject"`
	Name       string `json:"name"`
	ConfigJSON string `json:"config_json"`
	CreatedAt  string `json:"created_at"`
	UpdatedAt  string `json:"updated_at"`
}

type CustomPalContainer struct {
	ID        string `json:"id"`
	Subject   string `json:"subject"`
	Name      string `json:"name"`
	PalsJSON  string `json:"pals_json"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

type BreedSession struct {
	ID        string `json:"id"`
	Subject   string `json:"subject"`
	TokenHash string `json:"-"`
	PlayerUID string `json:"player_uid"`
	ExpiresAt string `json:"expires_at"`
	CreatedAt string `json:"created_at"`
}

const defaultMaxBreedingResultsPerSubject = 100

func (s *Store) CreateBreedingResult(ctx context.Context, item BreedingResult) error {
	observer := s.live.job.Load()
	if observer != nil && *observer != nil {
		s.live.jobWrite.Lock()
		defer s.live.jobWrite.Unlock()
	}
	stamp := now()
	if item.CreatedAt == "" {
		item.CreatedAt = stamp
	}
	item.UpdatedAt = stamp
	_, err := s.db.ExecContext(ctx, `INSERT INTO breeding_results(id,job_id,subject,source_id,fingerprint,request_json,result_json,status,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?)`, item.ID, item.JobID, item.Subject, item.SourceID, item.Fingerprint, item.RequestJSON, item.ResultJSON, item.Status, item.CreatedAt, item.UpdatedAt)
	if err != nil {
		return err
	}
	if observer != nil && *observer != nil {
		if job, err := s.GetJob(ctx, item.JobID); err == nil {
			(*observer)(JobChange{Job: job, Subject: item.Subject, ScopedOnly: true})
		}
	}
	_, _ = s.PruneBreedingResults(ctx, item.Subject, defaultMaxBreedingResultsPerSubject)
	return nil
}

func (s *Store) PruneBreedingResults(ctx context.Context, subject string, maxKeep int) (int64, error) {
	if maxKeep <= 0 {
		return 0, nil
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM breeding_results
		WHERE subject=? AND id NOT IN (
			SELECT id FROM breeding_results WHERE subject=? ORDER BY created_at DESC, id DESC LIMIT ?
		)`, subject, subject, maxKeep)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) CompleteBreedingResult(ctx context.Context, jobID, status, resultJSON string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE breeding_results SET status=?,result_json=?,updated_at=? WHERE job_id=?`, status, resultJSON, now(), jobID)
	return err
}

func (s *Store) GetBreedingResultByJob(ctx context.Context, jobID string) (BreedingResult, error) {
	var item BreedingResult
	err := s.reader().QueryRowContext(ctx, `SELECT id,job_id,subject,source_id,fingerprint,request_json,result_json,status,created_at,updated_at FROM breeding_results WHERE job_id=?`, jobID).
		Scan(&item.ID, &item.JobID, &item.Subject, &item.SourceID, &item.Fingerprint, &item.RequestJSON, &item.ResultJSON, &item.Status, &item.CreatedAt, &item.UpdatedAt)
	return item, err
}

func (s *Store) ListBreedingResults(ctx context.Context, subject string, limit int) ([]BreedingResult, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	rows, err := s.reader().QueryContext(ctx, `SELECT id,job_id,subject,source_id,fingerprint,request_json,result_json,status,created_at,updated_at FROM breeding_results WHERE subject=? ORDER BY created_at DESC LIMIT ?`, subject, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []BreedingResult{}
	for rows.Next() {
		var item BreedingResult
		if err := rows.Scan(&item.ID, &item.JobID, &item.Subject, &item.SourceID, &item.Fingerprint, &item.RequestJSON, &item.ResultJSON, &item.Status, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Store) FindCachedBreedingResult(ctx context.Context, sourceID, fingerprint, requestJSON string) (BreedingResult, error) {
	var item BreedingResult
	err := s.reader().QueryRowContext(ctx, `SELECT id,job_id,subject,source_id,fingerprint,request_json,result_json,status,created_at,updated_at
		FROM breeding_results WHERE source_id=? AND fingerprint=? AND request_json=? AND status='completed' AND result_json!=''
		ORDER BY updated_at DESC LIMIT 1`, sourceID, fingerprint, requestJSON).
		Scan(&item.ID, &item.JobID, &item.Subject, &item.SourceID, &item.Fingerprint, &item.RequestJSON, &item.ResultJSON, &item.Status, &item.CreatedAt, &item.UpdatedAt)
	return item, err
}

func (s *Store) ListBreedingPresets(ctx context.Context, subject string) ([]BreedingPreset, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT id,subject,name,config_json,created_at,updated_at FROM breeding_presets WHERE subject=? ORDER BY name`, subject)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []BreedingPreset{}
	for rows.Next() {
		var item BreedingPreset
		if err := rows.Scan(&item.ID, &item.Subject, &item.Name, &item.ConfigJSON, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Store) UpsertBreedingPreset(ctx context.Context, item BreedingPreset) error {
	stamp := now()
	if item.CreatedAt == "" {
		item.CreatedAt = stamp
	}
	result, err := s.db.ExecContext(ctx, `INSERT INTO breeding_presets(id,subject,name,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name,config_json=excluded.config_json,updated_at=excluded.updated_at WHERE breeding_presets.subject=excluded.subject`,
		item.ID, item.Subject, item.Name, item.ConfigJSON, item.CreatedAt, stamp)
	if err != nil {
		return err
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) DeleteBreedingPreset(ctx context.Context, subject, id string) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM breeding_presets WHERE subject=? AND id=?`, subject, id)
	if err != nil {
		return err
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) ListCustomPalContainers(ctx context.Context, subject string) ([]CustomPalContainer, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT id,subject,name,pals_json,created_at,updated_at FROM custom_pal_containers WHERE subject=? ORDER BY name`, subject)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []CustomPalContainer{}
	for rows.Next() {
		var item CustomPalContainer
		if err := rows.Scan(&item.ID, &item.Subject, &item.Name, &item.PalsJSON, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Store) GetCustomPalContainer(ctx context.Context, subject, id string) (CustomPalContainer, error) {
	var item CustomPalContainer
	err := s.reader().QueryRowContext(ctx, `SELECT id,subject,name,pals_json,created_at,updated_at FROM custom_pal_containers WHERE subject=? AND id=?`, subject, id).
		Scan(&item.ID, &item.Subject, &item.Name, &item.PalsJSON, &item.CreatedAt, &item.UpdatedAt)
	return item, err
}

func (s *Store) UpsertCustomPalContainer(ctx context.Context, item CustomPalContainer) error {
	stamp := now()
	if item.CreatedAt == "" {
		item.CreatedAt = stamp
	}
	result, err := s.db.ExecContext(ctx, `INSERT INTO custom_pal_containers(id,subject,name,pals_json,created_at,updated_at) VALUES(?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name,pals_json=excluded.pals_json,updated_at=excluded.updated_at WHERE custom_pal_containers.subject=excluded.subject`,
		item.ID, item.Subject, item.Name, item.PalsJSON, item.CreatedAt, stamp)
	if err != nil {
		return err
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) DeleteCustomPalContainer(ctx context.Context, subject, id string) error {
	result, err := s.db.ExecContext(ctx, `DELETE FROM custom_pal_containers WHERE subject=? AND id=?`, subject, id)
	if err != nil {
		return err
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) CreateBreedSession(ctx context.Context, item BreedSession) error {
	if item.CreatedAt == "" {
		item.CreatedAt = now()
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO breed_sessions(id,subject,token_hash,player_uid,expires_at,created_at) VALUES(?,?,?,?,?,?)`,
		item.ID, item.Subject, item.TokenHash, item.PlayerUID, item.ExpiresAt, item.CreatedAt)
	return err
}

func (s *Store) GetBreedSession(ctx context.Context, tokenHash string, at time.Time) (BreedSession, error) {
	var item BreedSession
	err := s.reader().QueryRowContext(ctx, `SELECT id,subject,token_hash,player_uid,expires_at,created_at FROM breed_sessions WHERE token_hash=? AND expires_at>?`, tokenHash, at.UTC().Format(time.RFC3339Nano)).
		Scan(&item.ID, &item.Subject, &item.TokenHash, &item.PlayerUID, &item.ExpiresAt, &item.CreatedAt)
	return item, err
}

func (s *Store) DeleteExpiredBreedSessions(ctx context.Context, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM breed_sessions WHERE expires_at<=?`, at.UTC().Format(time.RFC3339Nano))
	return err
}
