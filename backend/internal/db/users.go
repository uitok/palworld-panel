package db

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

type User struct {
	ID           string `json:"id"`
	Username     string `json:"username"`
	PasswordHash string `json:"-"`
	Role         string `json:"role"`
	Disabled     bool   `json:"disabled"`
	CreatedAt    string `json:"created_at"`
	UpdatedAt    string `json:"updated_at"`
}

type Session struct {
	ID         string `json:"id"`
	UserID     string `json:"user_id"`
	TokenHash  string `json:"-"`
	ExpiresAt  string `json:"expires_at"`
	LastSeenAt string `json:"last_seen_at"`
	CreatedAt  string `json:"created_at"`
}

type APIKey struct {
	ID         string `json:"id"`
	UserID     string `json:"user_id"`
	Name       string `json:"name"`
	Prefix     string `json:"prefix"`
	TokenHash  string `json:"-"`
	LastUsedAt string `json:"last_used_at,omitempty"`
	RevokedAt  string `json:"revoked_at,omitempty"`
	CreatedAt  string `json:"created_at"`
}

var ErrAlreadyInitialized = errors.New("panel is already initialized")

func (s *Store) UserCount(ctx context.Context) (int, error) {
	var count int
	err := s.reader().QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&count)
	return count, err
}

func (s *Store) CreateInitialUser(ctx context.Context, user User) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
		return err
	}
	if count != 0 {
		return ErrAlreadyInitialized
	}
	if user.CreatedAt == "" {
		user.CreatedAt = now()
	}
	user.UpdatedAt = user.CreatedAt
	_, err = tx.ExecContext(ctx, `INSERT INTO users (id,username,password_hash,role,disabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
		user.ID, user.Username, user.PasswordHash, user.Role, boolInt(user.Disabled), user.CreatedAt, user.UpdatedAt)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) GetUserByUsername(ctx context.Context, username string) (User, error) {
	var user User
	var disabled int
	err := s.reader().QueryRowContext(ctx, `SELECT id,username,password_hash,role,disabled,created_at,updated_at FROM users WHERE username=?`, username).
		Scan(&user.ID, &user.Username, &user.PasswordHash, &user.Role, &disabled, &user.CreatedAt, &user.UpdatedAt)
	user.Disabled = disabled == 1
	return user, err
}

func (s *Store) FirstUser(ctx context.Context) (User, error) {
	var user User
	var disabled int
	err := s.reader().QueryRowContext(ctx, `SELECT id,username,password_hash,role,disabled,created_at,updated_at FROM users ORDER BY created_at LIMIT 1`).
		Scan(&user.ID, &user.Username, &user.PasswordHash, &user.Role, &disabled, &user.CreatedAt, &user.UpdatedAt)
	user.Disabled = disabled == 1
	return user, err
}

func (s *Store) CreateSession(ctx context.Context, session Session) error {
	if session.CreatedAt == "" {
		session.CreatedAt = now()
	}
	if session.LastSeenAt == "" {
		session.LastSeenAt = session.CreatedAt
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO sessions (id,user_id,token_hash,expires_at,last_seen_at,created_at) VALUES (?,?,?,?,?,?)`,
		session.ID, session.UserID, session.TokenHash, session.ExpiresAt, session.LastSeenAt, session.CreatedAt)
	return err
}

func (s *Store) GetUserBySessionHash(ctx context.Context, tokenHash string, at time.Time) (User, Session, error) {
	var user User
	var session Session
	var disabled int
	err := s.reader().QueryRowContext(ctx, `SELECT u.id,u.username,u.password_hash,u.role,u.disabled,u.created_at,u.updated_at,
		s.id,s.user_id,s.token_hash,s.expires_at,s.last_seen_at,s.created_at
		FROM sessions s JOIN users u ON u.id=s.user_id
		WHERE s.token_hash=? AND s.expires_at>? AND u.disabled=0`, tokenHash, at.UTC().Format(time.RFC3339Nano)).
		Scan(&user.ID, &user.Username, &user.PasswordHash, &user.Role, &disabled, &user.CreatedAt, &user.UpdatedAt,
			&session.ID, &session.UserID, &session.TokenHash, &session.ExpiresAt, &session.LastSeenAt, &session.CreatedAt)
	user.Disabled = disabled == 1
	return user, session, err
}

func (s *Store) TouchSession(ctx context.Context, id string, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE sessions SET last_seen_at=? WHERE id=?`, at.UTC().Format(time.RFC3339Nano), id)
	return err
}

func (s *Store) DeleteSessionByHash(ctx context.Context, tokenHash string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash=?`, tokenHash)
	return err
}

func (s *Store) DeleteExpiredSessions(ctx context.Context, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at<=?`, at.UTC().Format(time.RFC3339Nano))
	return err
}

func (s *Store) CreateAPIKey(ctx context.Context, key APIKey) error {
	if key.CreatedAt == "" {
		key.CreatedAt = now()
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO api_keys (id,user_id,name,prefix,token_hash,last_used_at,revoked_at,created_at) VALUES (?,?,?,?,?,?,?,?)`,
		key.ID, key.UserID, key.Name, key.Prefix, key.TokenHash, key.LastUsedAt, key.RevokedAt, key.CreatedAt)
	return err
}

func (s *Store) ListAPIKeys(ctx context.Context, userID string) ([]APIKey, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT id,user_id,name,prefix,last_used_at,revoked_at,created_at FROM api_keys WHERE user_id=? ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]APIKey, 0)
	for rows.Next() {
		var key APIKey
		if err := rows.Scan(&key.ID, &key.UserID, &key.Name, &key.Prefix, &key.LastUsedAt, &key.RevokedAt, &key.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, key)
	}
	return items, rows.Err()
}

func (s *Store) GetUserByAPIKeyHash(ctx context.Context, tokenHash string) (User, APIKey, error) {
	var user User
	var key APIKey
	var disabled int
	err := s.reader().QueryRowContext(ctx, `SELECT u.id,u.username,u.password_hash,u.role,u.disabled,u.created_at,u.updated_at,
		k.id,k.user_id,k.name,k.prefix,k.token_hash,k.last_used_at,k.revoked_at,k.created_at
		FROM api_keys k JOIN users u ON u.id=k.user_id
		WHERE k.token_hash=? AND k.revoked_at='' AND u.disabled=0`, tokenHash).
		Scan(&user.ID, &user.Username, &user.PasswordHash, &user.Role, &disabled, &user.CreatedAt, &user.UpdatedAt,
			&key.ID, &key.UserID, &key.Name, &key.Prefix, &key.TokenHash, &key.LastUsedAt, &key.RevokedAt, &key.CreatedAt)
	user.Disabled = disabled == 1
	return user, key, err
}

func (s *Store) TouchAPIKey(ctx context.Context, id string, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE api_keys SET last_used_at=? WHERE id=?`, at.UTC().Format(time.RFC3339Nano), id)
	return err
}

func (s *Store) RevokeAPIKey(ctx context.Context, userID, id string) error {
	result, err := s.db.ExecContext(ctx, `UPDATE api_keys SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at=''`, now(), id, userID)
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

func (s *Store) ResetUserPassword(ctx context.Context, username, passwordHash string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, `UPDATE users SET password_hash=?,updated_at=? WHERE username=?`, passwordHash, now(), username)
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
	var userID string
	if err := tx.QueryRowContext(ctx, `SELECT id FROM users WHERE username=?`, username).Scan(&userID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id=?`, userID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE api_keys SET revoked_at=? WHERE user_id=? AND revoked_at=''`, now(), userID); err != nil {
		return err
	}
	return tx.Commit()
}

type PlayerAccessEntry struct {
	SteamID   string `json:"steam_id"`
	Nickname  string `json:"nickname,omitempty"`
	Reason    string `json:"reason,omitempty"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

func (s *Store) ListPlayerAccess(ctx context.Context, listType string) ([]PlayerAccessEntry, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT steam_id,nickname,reason,created_at,updated_at FROM player_access WHERE list_type=? ORDER BY updated_at DESC`, listType)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PlayerAccessEntry
	for rows.Next() {
		var item PlayerAccessEntry
		if err := rows.Scan(&item.SteamID, &item.Nickname, &item.Reason, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) UpsertPlayerAccess(ctx context.Context, listType string, item PlayerAccessEntry) error {
	if item.SteamID == "" {
		return errors.New("steam_id is required")
	}
	now := now()
	if item.CreatedAt == "" {
		item.CreatedAt = now
	}
	item.UpdatedAt = now
	_, err := s.db.ExecContext(ctx, `INSERT INTO player_access (list_type,steam_id,nickname,reason,created_at,updated_at)
		VALUES (?,?,?,?,?,?)
		ON CONFLICT(list_type, steam_id) DO UPDATE SET nickname=excluded.nickname, reason=excluded.reason, updated_at=excluded.updated_at`,
		listType, item.SteamID, item.Nickname, item.Reason, item.CreatedAt, item.UpdatedAt)
	return err
}

func (s *Store) DeletePlayerAccess(ctx context.Context, listType, steamID string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM player_access WHERE list_type=? AND steam_id=?`, listType, steamID)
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

func (s *Store) ReplacePlayerAccess(ctx context.Context, listType string, items []PlayerAccessEntry) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM player_access WHERE list_type=?`, listType); err != nil {
		_ = tx.Rollback()
		return err
	}
	now := now()
	for _, item := range items {
		if item.SteamID == "" {
			_ = tx.Rollback()
			return errors.New("steam_id is required")
		}
		if item.CreatedAt == "" {
			item.CreatedAt = now
		}
		item.UpdatedAt = now
		if _, err := tx.ExecContext(ctx, `INSERT INTO player_access (list_type,steam_id,nickname,reason,created_at,updated_at) VALUES (?,?,?,?,?,?)`,
			listType, item.SteamID, item.Nickname, item.Reason, item.CreatedAt, item.UpdatedAt); err != nil {
			_ = tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}
