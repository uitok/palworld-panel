package db

import (
	"context"
	"database/sql"
	"encoding/json"
)

type Mod struct {
	ID            string   `json:"id"`
	InstanceID    string   `json:"instance_id"`
	Name          string   `json:"name"`
	Source        string   `json:"source"`
	PackageName   string   `json:"package_name"`
	Path          string   `json:"path"`
	Version       string   `json:"version,omitempty"`
	Enabled       bool     `json:"enabled"`
	WorkshopID    string   `json:"workshop_id,omitempty"`
	PreviewURL    string   `json:"preview_url,omitempty"`
	SteamURL      string   `json:"steam_url,omitempty"`
	Summary       string   `json:"summary,omitempty"`
	Tags          []string `json:"tags,omitempty"`
	FileSize      int64    `json:"file_size,omitempty"`
	Subscriptions int64    `json:"subscriptions,omitempty"`
	TimeUpdated   int64    `json:"time_updated,omitempty"`
	LastCheckedAt string   `json:"last_checked_at,omitempty"`
	CreatedAt     string   `json:"created_at"`
	UpdatedAt     string   `json:"updated_at"`
}

type AITranslation struct {
	WorkshopID     string `json:"workshop_id"`
	SourceSHA256   string `json:"source_sha256"`
	TargetLanguage string `json:"target_language"`
	Provider       string `json:"provider"`
	Model          string `json:"model"`
	Translation    string `json:"translation"`
	CreatedAt      string `json:"created_at"`
}

func (s *Store) UpsertMod(ctx context.Context, m Mod) error {
	now := now()
	if m.CreatedAt == "" {
		m.CreatedAt = now
	}
	m.UpdatedAt = now
	tagsJSON := encodeTags(m.Tags)
	_, err := s.db.ExecContext(ctx, `INSERT INTO mods (
			id,name,source,package_name,path,version,enabled,workshop_id,preview_url,steam_url,summary,tags_json,
			file_size,subscriptions,time_updated,last_checked_at,created_at,updated_at
		)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name, source=excluded.source, package_name=excluded.package_name,
		path=excluded.path, version=excluded.version, enabled=excluded.enabled, workshop_id=excluded.workshop_id,
		preview_url=excluded.preview_url, steam_url=excluded.steam_url, summary=excluded.summary, tags_json=excluded.tags_json,
		file_size=excluded.file_size, subscriptions=excluded.subscriptions, time_updated=excluded.time_updated,
		last_checked_at=excluded.last_checked_at, updated_at=excluded.updated_at`,
		m.ID, m.Name, m.Source, m.PackageName, m.Path, m.Version, boolInt(m.Enabled), m.WorkshopID, m.PreviewURL, m.SteamURL,
		m.Summary, tagsJSON, m.FileSize, m.Subscriptions, m.TimeUpdated, m.LastCheckedAt, m.CreatedAt, m.UpdatedAt)
	return err
}

func (s *Store) ListMods(ctx context.Context) ([]Mod, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT id,instance_id,name,source,package_name,path,version,enabled,workshop_id,preview_url,steam_url,summary,tags_json,file_size,subscriptions,time_updated,last_checked_at,created_at,updated_at FROM mods ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var mods []Mod
	for rows.Next() {
		var m Mod
		var enabled int
		var tagsJSON string
		if err := rows.Scan(
			&m.ID, &m.InstanceID, &m.Name, &m.Source, &m.PackageName, &m.Path, &m.Version, &enabled, &m.WorkshopID, &m.PreviewURL,
			&m.SteamURL, &m.Summary, &tagsJSON, &m.FileSize, &m.Subscriptions, &m.TimeUpdated, &m.LastCheckedAt,
			&m.CreatedAt, &m.UpdatedAt,
		); err != nil {
			return nil, err
		}
		m.Enabled = enabled == 1
		m.Tags = decodeTags(tagsJSON)
		mods = append(mods, m)
	}
	return mods, rows.Err()
}

func (s *Store) GetMod(ctx context.Context, id string) (Mod, error) {
	row := s.reader().QueryRowContext(ctx, `SELECT id,instance_id,name,source,package_name,path,version,enabled,workshop_id,preview_url,steam_url,summary,tags_json,file_size,subscriptions,time_updated,last_checked_at,created_at,updated_at FROM mods WHERE id=?`, id)
	var m Mod
	var enabled int
	var tagsJSON string
	err := row.Scan(
		&m.ID, &m.InstanceID, &m.Name, &m.Source, &m.PackageName, &m.Path, &m.Version, &enabled, &m.WorkshopID, &m.PreviewURL,
		&m.SteamURL, &m.Summary, &tagsJSON, &m.FileSize, &m.Subscriptions, &m.TimeUpdated, &m.LastCheckedAt,
		&m.CreatedAt, &m.UpdatedAt,
	)
	m.Enabled = enabled == 1
	m.Tags = decodeTags(tagsJSON)
	return m, err
}

func (s *Store) SetModEnabled(ctx context.Context, id string, enabled bool) error {
	res, err := s.db.ExecContext(ctx, `UPDATE mods SET enabled=?, updated_at=? WHERE id=?`, boolInt(enabled), now(), id)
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

func (s *Store) DeleteMod(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM mods WHERE id=?`, id)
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

func (s *Store) GetAITranslation(ctx context.Context, workshopID, sourceSHA256, targetLanguage, provider, model string) (AITranslation, error) {
	row := s.reader().QueryRowContext(ctx, `SELECT workshop_id,source_sha256,target_language,provider,model,translation,created_at
		FROM ai_translations WHERE workshop_id=? AND source_sha256=? AND target_language=? AND provider=? AND model=?`,
		workshopID, sourceSHA256, targetLanguage, provider, model)
	var item AITranslation
	err := row.Scan(&item.WorkshopID, &item.SourceSHA256, &item.TargetLanguage, &item.Provider, &item.Model, &item.Translation, &item.CreatedAt)
	return item, err
}

func (s *Store) UpsertAITranslation(ctx context.Context, item AITranslation) error {
	if item.CreatedAt == "" {
		item.CreatedAt = now()
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO ai_translations (
		workshop_id,source_sha256,target_language,provider,model,translation,created_at
	) VALUES (?,?,?,?,?,?,?)
	ON CONFLICT(workshop_id,source_sha256,target_language,provider,model)
	DO UPDATE SET translation=excluded.translation, created_at=excluded.created_at`,
		item.WorkshopID, item.SourceSHA256, item.TargetLanguage, item.Provider, item.Model, item.Translation, item.CreatedAt)
	return err
}

func encodeTags(tags []string) string {
	if len(tags) == 0 {
		return "[]"
	}
	data, err := json.Marshal(tags)
	if err != nil {
		return "[]"
	}
	return string(data)
}

func decodeTags(value string) []string {
	if value == "" {
		return nil
	}
	var tags []string
	if err := json.Unmarshal([]byte(value), &tags); err != nil {
		return nil
	}
	return tags
}
