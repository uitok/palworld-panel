package db

import (
	"context"
	"database/sql"
	"fmt"
)

// DefaultInstanceID is the instance managed by the single-instance panel.
const DefaultInstanceID = "default"

func (s *Store) SchemaVersion(ctx context.Context) (int, error) {
	var version int
	err := s.reader().QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version)
	return version, err
}

func (s *Store) Migrate(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		version INTEGER PRIMARY KEY,
		applied_at TEXT NOT NULL
	)`); err != nil {
		return fmt.Errorf("create schema migrations table: %w", err)
	}
	for _, migration := range migrations() {
		var applied int
		if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM schema_migrations WHERE version=?`, migration.version).Scan(&applied); err != nil {
			return fmt.Errorf("read schema migration %d: %w", migration.version, err)
		}
		if applied > 0 {
			continue
		}
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("begin schema migration %d: %w", migration.version, err)
		}
		if err := migration.apply(ctx, tx); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("apply schema migration %d: %w", migration.version, err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`, migration.version, now()); err != nil {
			_ = tx.Rollback()
			return fmt.Errorf("record schema migration %d: %w", migration.version, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit schema migration %d: %w", migration.version, err)
		}
	}
	return nil
}

type schemaMigration struct {
	version int
	apply   func(context.Context, *sql.Tx) error
}

func migrations() []schemaMigration {
	return []schemaMigration{
		{version: 1, apply: migrateBaseline},
		{version: 2, apply: migrateOperationalReliability},
		{version: 3, apply: migrateJobErrorCodes},
		{version: 4, apply: migrateAccountAuthentication},
		{version: 5, apply: migrateBreedingAndSaveSources},
		{version: 6, apply: migrateSaveSourceIndexMetadata},
		{version: 7, apply: migrateConfigDrafts},
		{version: 8, apply: migrateConfigDraftSafety},
		{version: 9, apply: migrateMonitorDiagnostics},
		{version: 10, apply: migrateMonitorLifecycleAvailability},
		{version: 11, apply: migrateDefaultInstance},
		{version: 12, apply: migrateGMBundles},
	}
}

func migrateDefaultInstance(ctx context.Context, tx *sql.Tx) error {
	for _, table := range []string{"monitor_samples", "schedules", "mods", "save_sources"} {
		if err := ensureColumn(ctx, tx, table, "instance_id", "TEXT NOT NULL DEFAULT '"+DefaultInstanceID+"'"); err != nil {
			return err
		}
	}
	return nil
}

func migrateMonitorLifecycleAvailability(ctx context.Context, tx *sql.Tx) error {
	if err := ensureColumn(ctx, tx, "monitor_samples", "lifecycle_available", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	return execAll(ctx, tx,
		`UPDATE monitor_alert_states SET
			alert_id=COALESCE(
				(SELECT alerts.id FROM alerts WHERE alerts.id=monitor_alert_states.alert_id
					AND alerts.status='open' AND alerts.source='monitor:' || monitor_alert_states.code),
				(SELECT MIN(alerts.id) FROM alerts WHERE alerts.status='open'
					AND alerts.source='monitor:' || monitor_alert_states.code),
				''
			),
			open=CASE WHEN EXISTS (
				SELECT 1 FROM alerts WHERE alerts.status='open' AND alerts.source='monitor:' || monitor_alert_states.code
			) THEN 1 ELSE 0 END,
			unhealthy_count=CASE WHEN EXISTS (
				SELECT 1 FROM alerts WHERE alerts.status='open' AND alerts.source='monitor:' || monitor_alert_states.code
			) THEN unhealthy_count ELSE 0 END,
			healthy_count=CASE WHEN EXISTS (
				SELECT 1 FROM alerts WHERE alerts.status='open' AND alerts.source='monitor:' || monitor_alert_states.code
			) THEN healthy_count ELSE 0 END
			WHERE open=1`,
		`INSERT INTO monitor_alert_states(code,unhealthy_count,healthy_count,open,alert_id,updated_at)
			SELECT SUBSTR(alerts.source,9),3,0,1,MIN(alerts.id),CURRENT_TIMESTAMP
			FROM alerts
			WHERE alerts.status='open' AND alerts.source LIKE 'monitor:%'
				AND NOT EXISTS (
					SELECT 1 FROM monitor_alert_states state WHERE 'monitor:' || state.code=alerts.source
				)
			GROUP BY alerts.source`,
		`UPDATE monitor_alert_states SET
			open=1,
			alert_id=(SELECT MIN(alerts.id) FROM alerts WHERE alerts.status='open'
				AND alerts.source='monitor:' || monitor_alert_states.code),
			unhealthy_count=CASE WHEN unhealthy_count < 3 THEN 3 ELSE unhealthy_count END,
			healthy_count=0
			WHERE open=0 AND EXISTS (
				SELECT 1 FROM alerts WHERE alerts.status='open' AND alerts.source='monitor:' || monitor_alert_states.code
			)`,
		`UPDATE alerts SET status='resolved',ack_at=CASE WHEN ack_at='' THEN CURRENT_TIMESTAMP ELSE ack_at END
			WHERE status='open' AND source LIKE 'monitor:%' AND NOT EXISTS (
				SELECT 1 FROM monitor_alert_states state
				WHERE state.open=1 AND state.alert_id=alerts.id AND 'monitor:' || state.code=alerts.source
			)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_open_monitor_source ON alerts(source) WHERE status='open' AND source LIKE 'monitor:%'`,
	)
}

func migrateMonitorDiagnostics(ctx context.Context, tx *sql.Tx) error {
	for _, column := range []struct{ name, definition string }{
		{"host_memory_available", "INTEGER NOT NULL DEFAULT 0"},
		{"host_memory_total_bytes", "INTEGER NOT NULL DEFAULT 0"},
		{"host_memory_available_bytes", "INTEGER NOT NULL DEFAULT 0"},
		{"host_swap_total_bytes", "INTEGER NOT NULL DEFAULT 0"},
		{"host_swap_free_bytes", "INTEGER NOT NULL DEFAULT 0"},
		{"workload_memory_available", "INTEGER NOT NULL DEFAULT 0"},
		{"workload_memory_usage_bytes", "INTEGER NOT NULL DEFAULT 0"},
		{"workload_memory_limit_bytes", "INTEGER NOT NULL DEFAULT 0"},
		{"oom_killed", "INTEGER NOT NULL DEFAULT 0"},
		{"exit_code", "INTEGER NOT NULL DEFAULT 0"},
		{"restart_count", "INTEGER NOT NULL DEFAULT 0"},
		{"started_at", "TEXT NOT NULL DEFAULT ''"},
		{"finished_at", "TEXT NOT NULL DEFAULT ''"},
		{"risk_reasons_json", "TEXT NOT NULL DEFAULT '[]'"},
	} {
		if err := ensureColumn(ctx, tx, "monitor_samples", column.name, column.definition); err != nil {
			return err
		}
	}
	return execAll(ctx, tx, `CREATE TABLE IF NOT EXISTS monitor_alert_states (
		code TEXT PRIMARY KEY,
		unhealthy_count INTEGER NOT NULL DEFAULT 0,
		healthy_count INTEGER NOT NULL DEFAULT 0,
		open INTEGER NOT NULL DEFAULT 0,
		alert_id TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL
	)`)
}

func migrateSaveSourceIndexMetadata(ctx context.Context, tx *sql.Tx) error {
	return execAll(ctx, tx,
		`ALTER TABLE save_sources ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE save_sources ADD COLUMN parser_version TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE save_sources ADD COLUMN warnings_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE save_sources ADD COLUMN indexed_at TEXT NOT NULL DEFAULT ''`,
	)
}

func migrateBreedingAndSaveSources(ctx context.Context, tx *sql.Tx) error {
	return execAll(ctx, tx,
		`CREATE TABLE IF NOT EXISTS save_sources (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			kind TEXT NOT NULL,
			path TEXT NOT NULL DEFAULT '',
			active INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_save_sources_active ON save_sources(active) WHERE active=1`,
		`CREATE TABLE IF NOT EXISTS breeding_results (
			id TEXT PRIMARY KEY,
			job_id TEXT NOT NULL UNIQUE,
			subject TEXT NOT NULL,
			source_id TEXT NOT NULL,
			fingerprint TEXT NOT NULL,
			request_json TEXT NOT NULL,
			result_json TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_breeding_results_subject ON breeding_results(subject,created_at)`,
		`CREATE TABLE IF NOT EXISTS breeding_presets (
			id TEXT PRIMARY KEY,
			subject TEXT NOT NULL,
			name TEXT NOT NULL,
			config_json TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			UNIQUE(subject,name)
		)`,
		`CREATE TABLE IF NOT EXISTS custom_pal_containers (
			id TEXT PRIMARY KEY,
			subject TEXT NOT NULL,
			name TEXT NOT NULL,
			pals_json TEXT NOT NULL DEFAULT '[]',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS breed_sessions (
			id TEXT PRIMARY KEY,
			subject TEXT NOT NULL,
			token_hash TEXT NOT NULL UNIQUE,
			player_uid TEXT NOT NULL,
			expires_at TEXT NOT NULL,
			created_at TEXT NOT NULL
		)`,
	)
}

func migrateBaseline(ctx context.Context, tx *sql.Tx) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS jobs (
			id TEXT PRIMARY KEY,
			type TEXT NOT NULL,
			status TEXT NOT NULL,
			progress INTEGER NOT NULL DEFAULT 0,
			message TEXT NOT NULL DEFAULT '',
			error TEXT NOT NULL DEFAULT '',
			error_code TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS mods (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			source TEXT NOT NULL,
			package_name TEXT NOT NULL,
			path TEXT NOT NULL,
			version TEXT NOT NULL DEFAULT '',
			enabled INTEGER NOT NULL DEFAULT 0,
			workshop_id TEXT NOT NULL DEFAULT '',
			preview_url TEXT NOT NULL DEFAULT '',
			steam_url TEXT NOT NULL DEFAULT '',
			summary TEXT NOT NULL DEFAULT '',
			tags_json TEXT NOT NULL DEFAULT '[]',
			file_size INTEGER NOT NULL DEFAULT 0,
			subscriptions INTEGER NOT NULL DEFAULT 0,
			time_updated INTEGER NOT NULL DEFAULT 0,
			last_checked_at TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS kv (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS audit_logs (
			id TEXT PRIMARY KEY,
			actor TEXT NOT NULL,
			role TEXT NOT NULL,
			action TEXT NOT NULL,
			target TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL,
			message TEXT NOT NULL DEFAULT '',
			ip TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS player_access (
			list_type TEXT NOT NULL,
			steam_id TEXT NOT NULL,
			nickname TEXT NOT NULL DEFAULT '',
			reason TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			PRIMARY KEY (list_type, steam_id)
		)`,
		`CREATE TABLE IF NOT EXISTS monitor_samples (
			id TEXT PRIMARY KEY,
			created_at TEXT NOT NULL,
			cpu_available INTEGER NOT NULL DEFAULT 0,
			cpu_percent REAL NOT NULL DEFAULT 0,
			memory_available INTEGER NOT NULL DEFAULT 0,
			memory_usage_bytes INTEGER NOT NULL DEFAULT 0,
			memory_limit_bytes INTEGER NOT NULL DEFAULT 0,
			disk_available INTEGER NOT NULL DEFAULT 0,
			disk_free_bytes INTEGER NOT NULL DEFAULT 0,
			disk_total_bytes INTEGER NOT NULL DEFAULT 0,
			current_players INTEGER NOT NULL DEFAULT 0,
			max_players INTEGER NOT NULL DEFAULT 0,
			rest_healthy INTEGER NOT NULL DEFAULT 0,
			rcon_healthy INTEGER NOT NULL DEFAULT 0,
			game_port_healthy INTEGER NOT NULL DEFAULT 0,
			query_port_healthy INTEGER NOT NULL DEFAULT 0,
			unavailable_reason TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE TABLE IF NOT EXISTS schedules (
			id TEXT PRIMARY KEY,
			type TEXT NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			interval_minutes INTEGER NOT NULL DEFAULT 0,
			time_of_day TEXT NOT NULL DEFAULT '',
			waittime INTEGER NOT NULL DEFAULT 30,
			message TEXT NOT NULL DEFAULT '',
			last_run_at TEXT NOT NULL DEFAULT '',
			next_run_at TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS alerts (
			id TEXT PRIMARY KEY,
			severity TEXT NOT NULL,
			title TEXT NOT NULL,
			message TEXT NOT NULL,
			source TEXT NOT NULL,
			status TEXT NOT NULL,
			created_at TEXT NOT NULL,
			ack_at TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE TABLE IF NOT EXISTS ai_translations (
			workshop_id TEXT NOT NULL,
			source_sha256 TEXT NOT NULL,
			target_language TEXT NOT NULL,
			provider TEXT NOT NULL,
			model TEXT NOT NULL,
			translation TEXT NOT NULL,
			created_at TEXT NOT NULL,
			PRIMARY KEY (workshop_id, source_sha256, target_language, provider, model)
		)`,
	}
	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	for _, column := range []struct{ name, definition string }{
		{"workshop_id", "TEXT NOT NULL DEFAULT ''"},
		{"preview_url", "TEXT NOT NULL DEFAULT ''"},
		{"steam_url", "TEXT NOT NULL DEFAULT ''"},
		{"summary", "TEXT NOT NULL DEFAULT ''"},
		{"tags_json", "TEXT NOT NULL DEFAULT '[]'"},
		{"file_size", "INTEGER NOT NULL DEFAULT 0"},
		{"subscriptions", "INTEGER NOT NULL DEFAULT 0"},
		{"time_updated", "INTEGER NOT NULL DEFAULT 0"},
		{"last_checked_at", "TEXT NOT NULL DEFAULT ''"},
	} {
		if err := ensureColumn(ctx, tx, "mods", column.name, column.definition); err != nil {
			return err
		}
	}
	return execAll(ctx, tx,
		`CREATE INDEX IF NOT EXISTS idx_mods_workshop_id ON mods(workshop_id)`,
		`CREATE INDEX IF NOT EXISTS idx_ai_translations_workshop_id ON ai_translations(workshop_id)`,
	)
}

func migrateOperationalReliability(ctx context.Context, tx *sql.Tx) error {
	if err := ensureColumn(ctx, tx, "schedules", "timezone", "TEXT NOT NULL DEFAULT 'UTC'"); err != nil {
		return err
	}
	return execAll(ctx, tx, `CREATE INDEX IF NOT EXISTS idx_monitor_samples_created_at ON monitor_samples(created_at)`)
}

func migrateJobErrorCodes(ctx context.Context, tx *sql.Tx) error {
	return ensureColumn(ctx, tx, "jobs", "error_code", "TEXT NOT NULL DEFAULT ''")
}

func migrateAccountAuthentication(ctx context.Context, tx *sql.Tx) error {
	return execAll(ctx, tx,
		`CREATE TABLE IF NOT EXISTS users (
			id TEXT PRIMARY KEY,
			username TEXT NOT NULL UNIQUE COLLATE NOCASE,
			password_hash TEXT NOT NULL,
			role TEXT NOT NULL,
			disabled INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS sessions (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			token_hash TEXT NOT NULL UNIQUE,
			expires_at TEXT NOT NULL,
			last_seen_at TEXT NOT NULL,
			created_at TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS api_keys (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			prefix TEXT NOT NULL,
			token_hash TEXT NOT NULL UNIQUE,
			last_used_at TEXT NOT NULL DEFAULT '',
			revoked_at TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash)`,
		`CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)`,
		`CREATE INDEX IF NOT EXISTS idx_api_keys_token_hash ON api_keys(token_hash)`,
		`CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id)`,
	)
}

func execAll(ctx context.Context, tx *sql.Tx, statements ...string) error {
	for _, stmt := range statements {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	return nil
}

func ensureColumn(ctx context.Context, tx *sql.Tx, table, column, definition string) error {
	rows, err := tx.QueryContext(ctx, `PRAGMA table_info(`+table+`)`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, typ string
		var notNull int
		var defaultValue sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &typ, &notNull, &defaultValue, &pk); err != nil {
			return err
		}
		if name == column {
			return nil
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `ALTER TABLE `+table+` ADD COLUMN `+column+` `+definition)
	return err
}
