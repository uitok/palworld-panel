package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

type MonitorSample struct {
	ID                       string              `json:"id"`
	InstanceID               string              `json:"instance_id"`
	CreatedAt                string              `json:"created_at"`
	CPUAvailable             bool                `json:"cpu_available"`
	CPUPercent               float64             `json:"cpu_percent"`
	MemoryAvailable          bool                `json:"memory_available"`
	MemoryUsageBytes         int64               `json:"memory_usage_bytes"`
	MemoryLimitBytes         int64               `json:"memory_limit_bytes"`
	HostMemoryAvailable      bool                `json:"host_memory_available"`
	HostMemoryTotalBytes     int64               `json:"host_memory_total_bytes"`
	HostMemoryAvailableBytes int64               `json:"host_memory_available_bytes"`
	HostSwapTotalBytes       int64               `json:"host_swap_total_bytes"`
	HostSwapFreeBytes        int64               `json:"host_swap_free_bytes"`
	WorkloadMemoryAvailable  bool                `json:"workload_memory_available"`
	WorkloadMemoryUsageBytes int64               `json:"workload_memory_usage_bytes"`
	WorkloadMemoryLimitBytes int64               `json:"workload_memory_limit_bytes"`
	OOMKilled                bool                `json:"oom_killed"`
	LifecycleAvailable       bool                `json:"lifecycle_available"`
	ExitCode                 int                 `json:"exit_code"`
	RestartCount             int                 `json:"restart_count"`
	StartedAt                string              `json:"started_at,omitempty"`
	FinishedAt               string              `json:"finished_at,omitempty"`
	RiskReasons              []MonitorRiskReason `json:"risk_reasons"`
	DiskAvailable            bool                `json:"disk_available"`
	DiskFreeBytes            int64               `json:"disk_free_bytes"`
	DiskTotalBytes           int64               `json:"disk_total_bytes"`
	CurrentPlayers           int                 `json:"current_players"`
	MaxPlayers               int                 `json:"max_players"`
	RESTHealthy              bool                `json:"rest_healthy"`
	RCONHealthy              bool                `json:"rcon_healthy"`
	GamePortHealthy          bool                `json:"game_port_healthy"`
	QueryPortHealthy         bool                `json:"query_port_healthy"`
	UnavailableReason        string              `json:"unavailable_reason,omitempty"`
}

type MonitorRiskReason struct {
	Code     string `json:"code"`
	Message  string `json:"message"`
	Severity string `json:"severity"`
}

type MonitorAlertState struct {
	Code           string `json:"code"`
	UnhealthyCount int    `json:"unhealthy_count"`
	HealthyCount   int    `json:"healthy_count"`
	Open           bool   `json:"open"`
	AlertID        string `json:"alert_id,omitempty"`
	UpdatedAt      string `json:"updated_at"`
}

type Alert struct {
	ID        string `json:"id"`
	Severity  string `json:"severity"`
	Title     string `json:"title"`
	Message   string `json:"message"`
	Source    string `json:"source"`
	Status    string `json:"status"`
	CreatedAt string `json:"created_at"`
	AckAt     string `json:"ack_at,omitempty"`
}

func (s *Store) InsertMonitorSample(ctx context.Context, sample MonitorSample) error {
	if sample.ID == "" {
		return errors.New("monitor sample id is required")
	}
	if sample.CreatedAt == "" {
		sample.CreatedAt = now()
	}
	riskReasons, err := json.Marshal(sample.RiskReasons)
	if err != nil {
		return fmt.Errorf("encode monitor risk reasons: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO monitor_samples (
		id,created_at,cpu_available,cpu_percent,memory_available,memory_usage_bytes,memory_limit_bytes,
		disk_available,disk_free_bytes,disk_total_bytes,current_players,max_players,rest_healthy,rcon_healthy,
		game_port_healthy,query_port_healthy,unavailable_reason,
		host_memory_available,host_memory_total_bytes,host_memory_available_bytes,host_swap_total_bytes,host_swap_free_bytes,
		workload_memory_available,workload_memory_usage_bytes,workload_memory_limit_bytes,oom_killed,exit_code,restart_count,
		started_at,finished_at,risk_reasons_json,lifecycle_available
	) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		sample.ID, sample.CreatedAt, boolInt(sample.CPUAvailable), sample.CPUPercent,
		boolInt(sample.MemoryAvailable), sample.MemoryUsageBytes, sample.MemoryLimitBytes,
		boolInt(sample.DiskAvailable), sample.DiskFreeBytes, sample.DiskTotalBytes,
		sample.CurrentPlayers, sample.MaxPlayers, boolInt(sample.RESTHealthy), boolInt(sample.RCONHealthy),
		boolInt(sample.GamePortHealthy), boolInt(sample.QueryPortHealthy), sample.UnavailableReason,
		boolInt(sample.HostMemoryAvailable), sample.HostMemoryTotalBytes, sample.HostMemoryAvailableBytes,
		sample.HostSwapTotalBytes, sample.HostSwapFreeBytes, boolInt(sample.WorkloadMemoryAvailable),
		sample.WorkloadMemoryUsageBytes, sample.WorkloadMemoryLimitBytes, boolInt(sample.OOMKilled), sample.ExitCode,
		sample.RestartCount, sample.StartedAt, sample.FinishedAt, string(riskReasons), boolInt(sample.LifecycleAvailable))
	return err
}

func (s *Store) ListMonitorSamples(ctx context.Context, limit int) ([]MonitorSample, error) {
	if limit <= 0 || limit > 1000 {
		limit = 120
	}
	rows, err := s.reader().QueryContext(ctx, `SELECT id,instance_id,created_at,cpu_available,cpu_percent,memory_available,memory_usage_bytes,memory_limit_bytes,
		disk_available,disk_free_bytes,disk_total_bytes,current_players,max_players,rest_healthy,rcon_healthy,
		game_port_healthy,query_port_healthy,unavailable_reason,
		host_memory_available,host_memory_total_bytes,host_memory_available_bytes,host_swap_total_bytes,host_swap_free_bytes,
		workload_memory_available,workload_memory_usage_bytes,workload_memory_limit_bytes,oom_killed,exit_code,restart_count,
		started_at,finished_at,risk_reasons_json,lifecycle_available
		FROM monitor_samples ORDER BY created_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MonitorSample
	for rows.Next() {
		var item MonitorSample
		var cpuAvailable, memoryAvailable, diskAvailable, restHealthy, rconHealthy, gameHealthy, queryHealthy int
		var hostMemoryAvailable, workloadMemoryAvailable, oomKilled, lifecycleAvailable int
		var riskReasonsJSON string
		if err := rows.Scan(&item.ID, &item.InstanceID, &item.CreatedAt, &cpuAvailable, &item.CPUPercent, &memoryAvailable,
			&item.MemoryUsageBytes, &item.MemoryLimitBytes, &diskAvailable, &item.DiskFreeBytes,
			&item.DiskTotalBytes, &item.CurrentPlayers, &item.MaxPlayers, &restHealthy, &rconHealthy,
			&gameHealthy, &queryHealthy, &item.UnavailableReason,
			&hostMemoryAvailable, &item.HostMemoryTotalBytes, &item.HostMemoryAvailableBytes,
			&item.HostSwapTotalBytes, &item.HostSwapFreeBytes, &workloadMemoryAvailable,
			&item.WorkloadMemoryUsageBytes, &item.WorkloadMemoryLimitBytes, &oomKilled, &item.ExitCode,
			&item.RestartCount, &item.StartedAt, &item.FinishedAt, &riskReasonsJSON, &lifecycleAvailable); err != nil {
			return nil, err
		}
		item.CPUAvailable = cpuAvailable == 1
		item.MemoryAvailable = memoryAvailable == 1
		item.DiskAvailable = diskAvailable == 1
		item.RESTHealthy = restHealthy == 1
		item.RCONHealthy = rconHealthy == 1
		item.GamePortHealthy = gameHealthy == 1
		item.QueryPortHealthy = queryHealthy == 1
		item.HostMemoryAvailable = hostMemoryAvailable == 1
		item.WorkloadMemoryAvailable = workloadMemoryAvailable == 1
		item.OOMKilled = oomKilled == 1
		item.LifecycleAvailable = lifecycleAvailable == 1
		if err := json.Unmarshal([]byte(riskReasonsJSON), &item.RiskReasons); err != nil {
			return nil, fmt.Errorf("decode monitor risk reasons: %w", err)
		}
		if item.RiskReasons == nil {
			item.RiskReasons = []MonitorRiskReason{}
		}
		out = append(out, item)
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, rows.Err()
}

func (s *Store) DeleteMonitorSamplesBefore(ctx context.Context, cutoff time.Time, batchSize int) (int64, error) {
	if batchSize <= 0 || batchSize > 10000 {
		batchSize = 1000
	}
	result, err := s.db.ExecContext(ctx, `DELETE FROM monitor_samples WHERE id IN (
		SELECT id FROM monitor_samples WHERE created_at < ? ORDER BY created_at LIMIT ?
	)`, cutoff.UTC().Format(time.RFC3339Nano), batchSize)
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

func (s *Store) UpsertMonitorAlertState(ctx context.Context, state MonitorAlertState) error {
	if strings.TrimSpace(state.Code) == "" {
		return errors.New("monitor alert state code is required")
	}
	state.UpdatedAt = now()
	_, err := s.db.ExecContext(ctx, `INSERT INTO monitor_alert_states(code,unhealthy_count,healthy_count,open,alert_id,updated_at)
		VALUES (?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET unhealthy_count=excluded.unhealthy_count,
		healthy_count=excluded.healthy_count,open=excluded.open,alert_id=excluded.alert_id,updated_at=excluded.updated_at`,
		state.Code, state.UnhealthyCount, state.HealthyCount, boolInt(state.Open), state.AlertID, state.UpdatedAt)
	return err
}

func (s *Store) GetMonitorAlertState(ctx context.Context, code string) (MonitorAlertState, bool, error) {
	var state MonitorAlertState
	var open int
	err := s.reader().QueryRowContext(ctx, `SELECT code,unhealthy_count,healthy_count,open,alert_id,updated_at FROM monitor_alert_states WHERE code=?`, code).
		Scan(&state.Code, &state.UnhealthyCount, &state.HealthyCount, &open, &state.AlertID, &state.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return MonitorAlertState{}, false, nil
	}
	if err != nil {
		return MonitorAlertState{}, false, err
	}
	state.Open = open == 1
	return state, true, nil
}

func (s *Store) ApplyMonitorAlertSample(ctx context.Context, code string, unhealthy, immediate bool, alert Alert) error {
	if strings.TrimSpace(code) == "" {
		return errors.New("monitor alert state code is required")
	}
	observer := s.live.alert.Load()
	if observer != nil && *observer != nil {
		s.live.alertWrite.Lock()
		defer s.live.alertWrite.Unlock()
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var transition Alert
	state := MonitorAlertState{Code: code}
	var open int
	err = tx.QueryRowContext(ctx, `SELECT unhealthy_count,healthy_count,open,alert_id,updated_at FROM monitor_alert_states WHERE code=?`, code).
		Scan(&state.UnhealthyCount, &state.HealthyCount, &open, &state.AlertID, &state.UpdatedAt)
	found := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	state.Open = open == 1

	if unhealthy {
		state.HealthyCount = 0
		if immediate {
			state.UnhealthyCount = 3
		} else if state.UnhealthyCount < 3 {
			state.UnhealthyCount++
		}
		if !state.Open && state.UnhealthyCount >= 3 {
			if strings.TrimSpace(alert.ID) == "" {
				return errors.New("monitor alert id is required when opening a round")
			}
			if alert.CreatedAt == "" {
				alert.CreatedAt = now()
			}
			if alert.Status == "" {
				alert.Status = "open"
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO alerts(id,severity,title,message,source,status,created_at,ack_at) VALUES (?,?,?,?,?,?,?,?)`,
				alert.ID, alert.Severity, alert.Title, alert.Message, alert.Source, alert.Status, alert.CreatedAt, alert.AckAt); err != nil {
				return err
			}
			state.Open = true
			state.AlertID = alert.ID
			transition = alert
		} else if state.Open && immediate {
			result, err := tx.ExecContext(ctx, `UPDATE alerts SET severity=?,title=?,message=?,source=? WHERE id=?`,
				alert.Severity, alert.Title, alert.Message, alert.Source, state.AlertID)
			if err != nil {
				return err
			}
			if count, err := result.RowsAffected(); err != nil || count == 0 {
				if err != nil {
					return err
				}
				return sql.ErrNoRows
			}
		}
	} else if found {
		state.UnhealthyCount = 0
		if state.Open {
			state.HealthyCount++
			if state.HealthyCount >= 3 {
				resolvedAt := now()
				if observer != nil && *observer != nil {
					var current Alert
					if err := tx.QueryRowContext(ctx, `SELECT id,severity,title,message,source,status,created_at,ack_at FROM alerts WHERE id=?`, state.AlertID).
						Scan(&current.ID, &current.Severity, &current.Title, &current.Message, &current.Source, &current.Status, &current.CreatedAt, &current.AckAt); err == nil && current.Status == "open" {
						current.Status = "resolved"
						current.AckAt = resolvedAt
						transition = current
					}
				}
				result, err := tx.ExecContext(ctx, `UPDATE alerts SET
					status=CASE WHEN status='open' THEN 'resolved' ELSE status END,
					ack_at=CASE WHEN status='open' THEN ? ELSE ack_at END WHERE id=?`, resolvedAt, state.AlertID)
				if err != nil {
					return err
				}
				if count, err := result.RowsAffected(); err != nil || count == 0 {
					if err != nil {
						return err
					}
					return sql.ErrNoRows
				}
				state.Open = false
				state.HealthyCount = 0
				state.AlertID = ""
			}
		} else {
			state.HealthyCount = 0
		}
	}
	if !found && !unhealthy {
		return tx.Commit()
	}
	state.UpdatedAt = now()
	if _, err := tx.ExecContext(ctx, `INSERT INTO monitor_alert_states(code,unhealthy_count,healthy_count,open,alert_id,updated_at)
		VALUES (?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET unhealthy_count=excluded.unhealthy_count,
		healthy_count=excluded.healthy_count,open=excluded.open,alert_id=excluded.alert_id,updated_at=excluded.updated_at`,
		state.Code, state.UnhealthyCount, state.HealthyCount, boolInt(state.Open), state.AlertID, state.UpdatedAt); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if transition.ID != "" && observer != nil && *observer != nil {
		(*observer)(transition)
	}
	return nil
}

func (s *Store) CreateAlert(ctx context.Context, item Alert) error {
	if item.ID == "" {
		return errors.New("alert id is required")
	}
	if item.CreatedAt == "" {
		item.CreatedAt = now()
	}
	if item.Status == "" {
		item.Status = "open"
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO alerts (id,severity,title,message,source,status,created_at,ack_at) VALUES (?,?,?,?,?,?,?,?)`,
		item.ID, item.Severity, item.Title, item.Message, item.Source, item.Status, item.CreatedAt, item.AckAt)
	return err
}

func (s *Store) UpdateAlert(ctx context.Context, item Alert) error {
	res, err := s.db.ExecContext(ctx, `UPDATE alerts SET severity=?,title=?,message=?,source=? WHERE id=?`,
		item.Severity, item.Title, item.Message, item.Source, item.ID)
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

func (s *Store) ResolveAlert(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `UPDATE alerts SET status='resolved',ack_at=? WHERE id=?`, now(), id)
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

func (s *Store) ListAlerts(ctx context.Context, limit int) ([]Alert, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := s.reader().QueryContext(ctx, `SELECT id,severity,title,message,source,status,created_at,ack_at FROM alerts ORDER BY created_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Alert
	for rows.Next() {
		var item Alert
		if err := rows.Scan(&item.ID, &item.Severity, &item.Title, &item.Message, &item.Source, &item.Status, &item.CreatedAt, &item.AckAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) AckAlert(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `UPDATE alerts SET status='acked', ack_at=? WHERE id=?`, now(), id)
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
