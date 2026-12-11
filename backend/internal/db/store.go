package db

import (
	"context"
	"database/sql"
	"fmt"
	"runtime"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type Store struct {
	db     *sql.DB
	readDB *sql.DB
	live   liveObservers
}

func Open(path string) (*Store, error) {
	d, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	d.SetMaxOpenConns(1)
	if err := configureSQLite(d); err != nil {
		_ = d.Close()
		return nil, err
	}
	s := &Store{db: d, readDB: d}
	if err := s.Migrate(context.Background()); err != nil {
		_ = d.Close()
		return nil, err
	}
	if !isMemorySQLitePath(path) {
		readPool, err := openReadPool(path)
		if err != nil {
			_ = d.Close()
			return nil, err
		}
		s.readDB = readPool
	}
	return s, nil
}

func isMemorySQLitePath(path string) bool {
	lower := strings.ToLower(strings.TrimSpace(path))
	return lower == ":memory:" || strings.Contains(lower, "mode=memory")
}

func openReadPool(path string) (*sql.DB, error) {
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	dsn := path + sep + "_pragma=busy_timeout(5000)&_pragma=query_only(1)"
	rd, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite read pool: %w", err)
	}
	rd.SetMaxOpenConns(4)
	if runtime.GOOS == "windows" {
		rd.SetMaxIdleConns(0)
	} else {
		rd.SetMaxIdleConns(4)
	}
	return rd, nil
}

func (s *Store) reader() *sql.DB {
	if s != nil && s.readDB != nil {
		return s.readDB
	}
	return s.db
}

func configureSQLite(d *sql.DB) error {
	for _, stmt := range []string{
		`PRAGMA busy_timeout = 5000`,
		`PRAGMA journal_mode = WAL`,
		`PRAGMA synchronous = NORMAL`,
		`PRAGMA foreign_keys = ON`,
	} {
		if _, err := d.Exec(stmt); err != nil {
			return fmt.Errorf("configure sqlite: %w", err)
		}
	}
	return nil
}

func (s *Store) Close() error {
	var firstErr error
	if s.readDB != nil && s.readDB != s.db {
		if err := s.readDB.Close(); err != nil {
			firstErr = err
		}
	}
	if s.db != nil {
		_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
		if err := s.db.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func (s *Store) Ping(ctx context.Context) error {
	return s.reader().PingContext(ctx)
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func now() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}
