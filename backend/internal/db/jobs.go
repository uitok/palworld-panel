package db

import (
	"context"
	"database/sql"
	"errors"
)

type Job struct {
	ID        string `json:"id"`
	Type      string `json:"type"`
	Status    string `json:"status"`
	Progress  int    `json:"progress"`
	Message   string `json:"message"`
	Error     string `json:"error,omitempty"`
	ErrorCode string `json:"error_code,omitempty"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

type Schedule struct {
	ID              string `json:"id"`
	InstanceID      string `json:"instance_id"`
	Type            string `json:"type"`
	Enabled         bool   `json:"enabled"`
	IntervalMinutes int    `json:"interval_minutes,omitempty"`
	TimeOfDay       string `json:"time_of_day,omitempty"`
	Timezone        string `json:"timezone,omitempty"`
	WaitTime        int    `json:"waittime,omitempty"`
	Message         string `json:"message,omitempty"`
	LastRunAt       string `json:"last_run_at,omitempty"`
	NextRunAt       string `json:"next_run_at,omitempty"`
	CreatedAt       string `json:"created_at"`
	UpdatedAt       string `json:"updated_at"`
}

func (s *Store) CreateJob(ctx context.Context, id, typ, message string) (Job, error) {
	observer := s.live.job.Load()
	if observer != nil && *observer != nil {
		s.live.jobWrite.Lock()
		defer s.live.jobWrite.Unlock()
	}
	now := now()
	j := Job{ID: id, Type: typ, Status: "queued", Progress: 0, Message: message, CreatedAt: now, UpdatedAt: now}
	_, err := s.db.ExecContext(ctx, `INSERT INTO jobs (id,type,status,progress,message,error,error_code,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
		j.ID, j.Type, j.Status, j.Progress, j.Message, j.Error, j.ErrorCode, j.CreatedAt, j.UpdatedAt)
	if err == nil && observer != nil && *observer != nil {
		(*observer)(JobChange{Job: j})
	}
	return j, err
}

func (s *Store) UpdateJob(ctx context.Context, id, status string, progress int, message, errText string) error {
	return s.UpdateJobWithCode(ctx, id, status, progress, message, errText, "")

}

func (s *Store) UpdateJobWithCode(ctx context.Context, id, status string, progress int, message, errText, errorCode string) error {
	if observer := s.live.job.Load(); observer != nil && *observer != nil {
		// Keep commits and notifications ordered through concurrent updates.
		s.live.jobWrite.Lock()
		defer s.live.jobWrite.Unlock()
		// RETURNING captures this exact update even when another write follows
		// it and looks up breeding ownership without returning result data.
		job := Job{ID: id, Status: status, Progress: progress, Message: message, ErrorCode: errorCode, UpdatedAt: now()}
		var subject string
		err := s.db.QueryRowContext(ctx, `UPDATE jobs SET status=?, progress=?, message=?, error=?, error_code=?, updated_at=? WHERE id=?
			RETURNING type, COALESCE((SELECT subject FROM breeding_results WHERE job_id=jobs.id), '')`,
			status, progress, message, errText, errorCode, job.UpdatedAt, id).Scan(&job.Type, &subject)
		if err == nil {
			(*observer)(JobChange{Job: job, Subject: subject})
		}
		return err
	}
	result, err := s.db.ExecContext(ctx, `UPDATE jobs SET status=?, progress=?, message=?, error=?, error_code=?, updated_at=? WHERE id=?`,
		status, progress, message, errText, errorCode, now(), id)
	if err != nil {
		return err
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rows == 0 {
		return sql.ErrNoRows
	}
	return err
}

func (s *Store) FailIncompleteJobs(ctx context.Context, errorCode, message string) (int64, error) {
	result, err := s.db.ExecContext(ctx, `UPDATE jobs
		SET status='failed', message=?, error=?, error_code=?, updated_at=?
		WHERE status IN ('queued', 'waiting', 'running')`, message, message, errorCode, now())
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

func (s *Store) GetJob(ctx context.Context, id string) (Job, error) {
	row := s.reader().QueryRowContext(ctx, `SELECT id,type,status,progress,message,error,error_code,created_at,updated_at FROM jobs WHERE id=?`, id)
	var j Job
	err := row.Scan(&j.ID, &j.Type, &j.Status, &j.Progress, &j.Message, &j.Error, &j.ErrorCode, &j.CreatedAt, &j.UpdatedAt)
	return j, err
}

func (s *Store) ListJobs(ctx context.Context, limit int) ([]Job, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := s.reader().QueryContext(ctx, `SELECT id,type,status,progress,message,error,error_code,created_at,updated_at FROM jobs ORDER BY created_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var jobs []Job
	for rows.Next() {
		var j Job
		if err := rows.Scan(&j.ID, &j.Type, &j.Status, &j.Progress, &j.Message, &j.Error, &j.ErrorCode, &j.CreatedAt, &j.UpdatedAt); err != nil {
			return nil, err
		}
		jobs = append(jobs, j)
	}
	return jobs, rows.Err()
}

func (s *Store) UpsertSchedule(ctx context.Context, item Schedule) error {
	if item.ID == "" {
		return errors.New("schedule id is required")
	}
	if item.Type == "" {
		return errors.New("schedule type is required")
	}
	now := now()
	if item.CreatedAt == "" {
		item.CreatedAt = now
	}
	item.UpdatedAt = now
	_, err := s.db.ExecContext(ctx, `INSERT INTO schedules (id,type,enabled,interval_minutes,time_of_day,timezone,waittime,message,last_run_at,next_run_at,created_at,updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET type=excluded.type, enabled=excluded.enabled, interval_minutes=excluded.interval_minutes,
		time_of_day=excluded.time_of_day, timezone=excluded.timezone, waittime=excluded.waittime, message=excluded.message, last_run_at=excluded.last_run_at,
		next_run_at=excluded.next_run_at, updated_at=excluded.updated_at`,
		item.ID, item.Type, boolInt(item.Enabled), item.IntervalMinutes, item.TimeOfDay, item.Timezone, item.WaitTime,
		item.Message, item.LastRunAt, item.NextRunAt, item.CreatedAt, item.UpdatedAt)
	return err
}

func (s *Store) ListSchedules(ctx context.Context) ([]Schedule, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT id,instance_id,type,enabled,interval_minutes,time_of_day,timezone,waittime,message,last_run_at,next_run_at,created_at,updated_at
		FROM schedules ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Schedule
	for rows.Next() {
		var item Schedule
		var enabled int
		if err := rows.Scan(&item.ID, &item.InstanceID, &item.Type, &enabled, &item.IntervalMinutes, &item.TimeOfDay, &item.Timezone, &item.WaitTime,
			&item.Message, &item.LastRunAt, &item.NextRunAt, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		item.Enabled = enabled == 1
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) GetSchedule(ctx context.Context, id string) (Schedule, error) {
	row := s.reader().QueryRowContext(ctx, `SELECT id,instance_id,type,enabled,interval_minutes,time_of_day,timezone,waittime,message,last_run_at,next_run_at,created_at,updated_at
		FROM schedules WHERE id=?`, id)
	var item Schedule
	var enabled int
	err := row.Scan(&item.ID, &item.InstanceID, &item.Type, &enabled, &item.IntervalMinutes, &item.TimeOfDay, &item.Timezone, &item.WaitTime,
		&item.Message, &item.LastRunAt, &item.NextRunAt, &item.CreatedAt, &item.UpdatedAt)
	item.Enabled = enabled == 1
	return item, err
}

func (s *Store) DeleteSchedule(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM schedules WHERE id=?`, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
