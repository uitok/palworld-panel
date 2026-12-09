package db

import (
	"context"
	"errors"
)

type AuditLog struct {
	ID        string `json:"id"`
	Actor     string `json:"actor"`
	Role      string `json:"role"`
	Action    string `json:"action"`
	Target    string `json:"target,omitempty"`
	Status    string `json:"status"`
	Message   string `json:"message,omitempty"`
	IP        string `json:"ip,omitempty"`
	CreatedAt string `json:"created_at"`
}

func (s *Store) CreateAuditLog(ctx context.Context, log AuditLog) error {
	if log.ID == "" {
		return errors.New("audit log id is required")
	}
	if log.CreatedAt == "" {
		log.CreatedAt = now()
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO audit_logs (id,actor,role,action,target,status,message,ip,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
		log.ID, log.Actor, log.Role, log.Action, log.Target, log.Status, log.Message, log.IP, log.CreatedAt)
	return err
}

func (s *Store) ListAuditLogs(ctx context.Context, limit int) ([]AuditLog, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := s.reader().QueryContext(ctx, `SELECT id,actor,role,action,target,status,message,ip,created_at FROM audit_logs ORDER BY created_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AuditLog
	for rows.Next() {
		var item AuditLog
		if err := rows.Scan(&item.ID, &item.Actor, &item.Role, &item.Action, &item.Target, &item.Status, &item.Message, &item.IP, &item.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}
