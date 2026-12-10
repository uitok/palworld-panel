package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/gin-gonic/gin"

	"palpanel/internal/db"
	"palpanel/internal/playeruid"
	"palpanel/internal/saveindex"
	"palpanel/internal/server"
)

type saveMigrationMappingInput struct {
	SourceUID string `json:"source_uid"`
	SteamID   string `json:"steam_id"`
}

type saveMigrationInput struct {
	SourceID               string                      `json:"source_id"`
	TargetMode             string                      `json:"target_mode"`
	Mappings               []saveMigrationMappingInput `json:"mappings"`
	ReplaceExistingTargets bool                        `json:"replace_existing_targets"`
	ExpectedFingerprint    string                      `json:"expected_fingerprint"`
	ExpectedTargetID       string                      `json:"expected_target_id"`
	ManualModeConfirmation string                      `json:"manual_mode_confirmation"`
	Confirmation           string                      `json:"confirmation"`
}

type saveMigrationMappingPreview struct {
	SourceUID          string `json:"source_uid"`
	Nickname           string `json:"nickname"`
	Level              int    `json:"level"`
	SteamID            string `json:"steam_id"`
	SteamUID           string `json:"steam_uid"`
	NoSteamUID         string `json:"nosteam_uid"`
	TargetUID          string `json:"target_uid,omitempty"`
	ConflictPlayerName string `json:"conflict_player_name,omitempty"`
	ConflictLevel      *int   `json:"conflict_level,omitempty"`
	Replaceable        bool   `json:"replaceable,omitempty"`
}

type saveMigrationPreview struct {
	Source                     db.SaveSource                 `json:"source"`
	SourceFingerprint          string                        `json:"source_fingerprint"`
	TargetID                   string                        `json:"target_id"`
	TargetMode                 playeruid.Mode                `json:"target_mode"`
	ModeSource                 string                        `json:"mode_source"`
	ModeMatched                int                           `json:"mode_matched"`
	ModeTotal                  int                           `json:"mode_total"`
	RequiresManualConfirmation bool                          `json:"requires_manual_confirmation"`
	Mappings                   []saveMigrationMappingPreview `json:"mappings"`
	Conflicts                  []string                      `json:"conflicts"`
	Ready                      bool                          `json:"ready"`
	SourcePath                 string                        `json:"-"`
	TargetPath                 string                        `json:"-"`
}

var migrationUIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

const migrationLocalHostUID = "00000000-0000-0000-0000-000000000001"

type migrationCandidate struct {
	PlayerUID     string `json:"player_uid"`
	Nickname      string `json:"nickname"`
	Level         int    `json:"level"`
	GuildName     string `json:"guild_name"`
	SteamID       string `json:"steam_id"`
	SteamIDSource string `json:"steam_id_source,omitempty"`
	SteamUID      string `json:"steam_uid,omitempty"`
	NoSteamUID    string `json:"nosteam_uid,omitempty"`
	IsLocalHost   bool   `json:"is_local_host"`
}

func (s *Server) saveMigrationPlayers(c *gin.Context) {
	ctx := c.Request.Context()
	source, index, _, err := s.loadMigrationSource(ctx, c.Param("id"))
	if err != nil {
		failSaveMigration(c, err)
		return
	}
	liveIndex := index
	if source.ID != "server" {
		targetPath, _ := s.server.MigrationTargetWorld()
		liveIndex = s.migrationServerIndex(ctx, targetPath)
	}
	known := append([]saveindex.Player(nil), liveIndex.Players...)
	for _, player := range index.Players {
		if _, err := playeruid.Calculate(player.SteamID); err == nil {
			continue
		}
		for _, online := range s.onlinePlayers(c).Players {
			known = append(known, saveindex.Player{PlayerUID: online.PlayerUID, Nickname: online.Nickname, SteamID: online.SteamID})
		}
		break
	}
	detection := detectMigrationUIDMode(liveIndex)
	ok(c, gin.H{
		"source": source, "source_fingerprint": index.Snapshot.Fingerprint, "target_mode": detection.Mode,
		"players": migrationCandidates(index.Players, known),
	})
}

type migrationSteamEvidence struct {
	id        string
	ambiguous bool
}

func addMigrationSteamEvidence(records map[string]migrationSteamEvidence, key, steamID string) {
	if key == "" {
		return
	}
	evidence, exists := records[key]
	if exists && evidence.id != steamID {
		evidence.ambiguous = true
	} else {
		evidence.id = steamID
	}
	records[key] = evidence
}

func migrationCandidates(players, known []saveindex.Player) []migrationCandidate {
	names := make(map[string]int, len(players))
	for _, player := range players {
		names[migrationNicknameKey(player.Nickname)]++
	}
	byUID := make(map[string]migrationSteamEvidence)
	for _, player := range known {
		uid := migrationPlayerUID(player.PlayerUID)
		if steamID := migrationSteamID(player.SteamID); steamID != "" && uid != migrationLocalHostUID {
			addMigrationSteamEvidence(byUID, uid, steamID)
		}
	}
	byName := make(map[string]migrationSteamEvidence)
	for _, player := range known {
		steamID := migrationSteamID(player.SteamID)
		if steamID == "" {
			evidence := byUID[migrationPlayerUID(player.PlayerUID)]
			if !evidence.ambiguous {
				steamID = evidence.id
			}
		}
		addMigrationSteamEvidence(byName, migrationNicknameKey(player.Nickname), steamID)
	}
	candidates := make([]migrationCandidate, 0, len(players))
	for _, player := range players {
		uid := migrationPlayerUID(player.PlayerUID)
		candidate := migrationCandidate{
			PlayerUID: firstNonEmpty(uid, player.PlayerUID), Nickname: player.Nickname,
			Level: player.Level, GuildName: player.GuildName, IsLocalHost: uid == migrationLocalHostUID,
		}
		if steamID := migrationSteamID(player.SteamID); steamID != "" {
			candidate.SteamID, candidate.SteamIDSource = steamID, "direct"
		} else if evidence := byUID[uid]; evidence.id != "" && !evidence.ambiguous {
			candidate.SteamID, candidate.SteamIDSource = evidence.id, "uid_match"
		} else if name := migrationNicknameKey(player.Nickname); name != "" && names[name] == 1 && !byUID[uid].ambiguous {
			if evidence := byName[name]; evidence.id != "" && !evidence.ambiguous {
				candidate.SteamID, candidate.SteamIDSource = evidence.id, "nickname_match"
			}
		}
		if pair, err := playeruid.Calculate(candidate.SteamID); err == nil {
			candidate.SteamUID, candidate.NoSteamUID = pair.Steam, pair.NoSteam
		}
		candidates = append(candidates, candidate)
	}
	return candidates
}

func migrationNicknameKey(name string) string {
	return strings.ToLower(strings.TrimSpace(name))
}

func migrationPlayerUID(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if len(value) == 32 {
		value = value[:8] + "-" + value[8:12] + "-" + value[12:16] + "-" + value[16:20] + "-" + value[20:]
	}
	if !migrationUIDPattern.MatchString(value) {
		return ""
	}
	return value
}

func migrationSteamID(value string) string {
	value = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(value)), "steam_")
	if _, err := playeruid.Calculate(value); err != nil {
		return ""
	}
	return value
}

func (s *Server) previewSaveMigration(c *gin.Context) {
	if c.Query("calculate_uids") == "true" {
		calculateSaveMigrationUIDs(c)
		return
	}
	var input saveMigrationInput
	if err := c.ShouldBindJSON(&input); err != nil {
		fail(c, http.StatusBadRequest, "migration_request_invalid", err.Error())
		return
	}
	preview, err := s.buildSaveMigrationPreview(c.Request.Context(), input)
	if err != nil {
		failSaveMigration(c, err)
		return
	}
	ok(c, preview)
}

// Calculate UID pairs for edited SteamIDs without reopening either world.
func calculateSaveMigrationUIDs(c *gin.Context) {
	var input struct {
		SteamIDs []string `json:"steam_ids"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		fail(c, http.StatusBadRequest, "migration_request_invalid", err.Error())
		return
	}
	pairs := make(map[string]playeruid.Pair, len(input.SteamIDs))
	for _, steamID := range input.SteamIDs {
		pair, err := playeruid.Calculate(steamID)
		if err != nil {
			fail(c, http.StatusBadRequest, "migration_steam_id_invalid", err.Error())
			return
		}
		pairs[strings.TrimSpace(steamID)] = pair
	}
	ok(c, pairs)
}

func (s *Server) startSaveMigration(c *gin.Context) {
	var input saveMigrationInput
	if err := c.ShouldBindJSON(&input); err != nil {
		fail(c, http.StatusBadRequest, "migration_request_invalid", err.Error())
		return
	}
	if input.Confirmation != "MIGRATE PLAYERS" {
		fail(c, http.StatusBadRequest, "migration_confirmation_invalid", "confirmation must be exactly MIGRATE PLAYERS")
		return
	}
	preview, err := s.buildSaveMigrationPreview(c.Request.Context(), input)
	if err != nil {
		failSaveMigration(c, err)
		return
	}
	if preview.RequiresManualConfirmation {
		expected := "USE STEAM UID"
		if preview.TargetMode == playeruid.ModeNoSteam {
			expected = "USE NOSTEAM UID"
		}
		if input.ManualModeConfirmation != expected {
			fail(c, http.StatusBadRequest, "manual_mode_confirmation_required", "unproven target mode requires confirmation "+expected)
			return
		}
	}
	if !preview.Ready {
		fail(c, http.StatusConflict, "migration_preflight_failed", strings.Join(preview.Conflicts, "; "))
		return
	}
	mappings := make([]server.UIDMapping, 0, len(preview.Mappings))
	for _, mapping := range preview.Mappings {
		mappings = append(mappings, server.UIDMapping{SourceUID: mapping.SourceUID, TargetUID: mapping.TargetUID})
	}
	job, err := s.server.MigrateWorld(c.Request.Context(), server.SaveMigrationRequest{
		SourceID: preview.Source.ID, SourcePath: preview.SourcePath, Mappings: mappings,
		ExpectedTargetPath: preview.TargetPath, Confirmation: input.Confirmation, ReplaceExistingTargets: input.ReplaceExistingTargets,
	}, server.WorldMigrationHooks{
		Prepare: func(ctx context.Context) error {
			client := s.palworldREST()
			if _, err := client.Do(ctx, http.MethodPost, "announce", gin.H{"message": "Player save migration starting. Saving progress and stopping the server."}); err != nil {
				return err
			}
			_, err := client.Do(ctx, http.MethodPost, "save", nil)
			return err
		},
		Invalidate: func() {
			s.invalidateServerCaches()
			s.invalidateSaveCaches()
			s.invalidateSaveIndexes()
		},
		ValidateStage: func(ctx context.Context, worldPath string) error {
			cfg := s.cfg
			cfg.SaveIndexCacheDir = filepath.Join(filepath.Dir(worldPath), "validation-index")
			manager := saveindex.NewManager(cfg)
			manager.SetSourcePath(worldPath)
			_, _, err := manager.Rebuild(ctx)
			return err
		},
	})
	if err != nil {
		fail(c, http.StatusBadRequest, "migration_start_rejected", err.Error())
		return
	}
	s.invalidateServerCaches()
	s.invalidateSaveCaches()
	accepted(c, job)
}

func (s *Server) buildSaveMigrationPreview(ctx context.Context, input saveMigrationInput) (saveMigrationPreview, error) {
	source, sourceIndex, sourcePath, err := s.loadMigrationSource(ctx, strings.TrimSpace(input.SourceID))
	if err != nil {
		return saveMigrationPreview{}, err
	}
	if input.ExpectedFingerprint != "" && input.ExpectedFingerprint != sourceIndex.Snapshot.Fingerprint {
		return saveMigrationPreview{}, migrationError{"migration_source_changed", "source save changed; reload the players and preview again"}
	}
	preview := saveMigrationPreview{
		Source: source, SourceFingerprint: sourceIndex.Snapshot.Fingerprint, SourcePath: sourcePath,
		TargetPath: sourcePath,
		TargetMode: playeruid.ModeUnknown, ModeSource: "unproven",
		Mappings: []saveMigrationMappingPreview{}, Conflicts: []string{},
	}
	if source.ID != "server" {
		preview.TargetPath, err = s.server.MigrationTargetWorld()
		if err != nil {
			return saveMigrationPreview{}, migrationError{"migration_target_invalid", err.Error()}
		}
	}
	// Bind approval to the destination without exposing its absolute path.
	targetID := sha256.Sum256([]byte(preview.TargetPath))
	preview.TargetID = hex.EncodeToString(targetID[:])
	if input.ExpectedTargetID != "" && input.ExpectedTargetID != preview.TargetID {
		return saveMigrationPreview{}, migrationError{"migration_target_changed", "the active server world changed; preview the deployment again"}
	}
	if len(input.Mappings) == 0 {
		if source.ID == "server" {
			return saveMigrationPreview{}, migrationError{"migration_mapping_required", "select at least one old player"}
		}
		preview.Ready = true
		return preview, nil
	}

	liveIndex := sourceIndex
	if source.ID != "server" {
		liveIndex = s.migrationServerIndex(ctx, preview.TargetPath)
	}
	detection := detectMigrationUIDMode(liveIndex)
	selectedMode := detection.Mode
	requestedMode := strings.ToLower(strings.TrimSpace(input.TargetMode))
	if requestedMode == "" || requestedMode == "auto" {
		requestedMode = string(selectedMode)
	}
	if requestedMode == string(playeruid.ModeSteam) || requestedMode == string(playeruid.ModeNoSteam) {
		selectedMode = playeruid.Mode(requestedMode)
	} else if requestedMode != string(playeruid.ModeUnknown) {
		return saveMigrationPreview{}, migrationError{"migration_mode_invalid", "target_mode must be auto, steam, or nosteam"}
	}
	if detection.Mode != playeruid.ModeUnknown && selectedMode != detection.Mode {
		return saveMigrationPreview{}, migrationError{"migration_mode_conflict", "selected target mode conflicts with the mode proven by the current server save"}
	}

	preview.TargetMode, preview.ModeMatched, preview.ModeTotal = selectedMode, detection.Matched, detection.Total
	preview.RequiresManualConfirmation = detection.Mode == playeruid.ModeUnknown
	if !preview.RequiresManualConfirmation {
		preview.ModeSource = "server_index"
	}
	onDisk, err := server.MigrationPlayerUIDs(sourcePath)
	if err != nil {
		return saveMigrationPreview{}, migrationError{"migration_source_players_unavailable", err.Error()}
	}
	if err := buildSaveMigrationPlan(&preview, sourceIndex.Players, onDisk, input.Mappings, input.ReplaceExistingTargets); err != nil {
		return saveMigrationPreview{}, err
	}
	return preview, nil
}

func buildSaveMigrationPlan(preview *saveMigrationPreview, players []saveindex.Player, onDisk map[string]bool, mappings []saveMigrationMappingInput, replaceExistingTargets bool) error {
	sourceByUID := make(map[string]saveindex.Player, len(players))
	for _, player := range players {
		if uid := migrationPlayerUID(player.PlayerUID); uid != "" {
			sourceByUID[uid] = player
		}
	}
	seenSources := map[string]bool{}
	seenTargets := map[string]bool{}
	for _, mapping := range mappings {
		sourceUID := strings.ToLower(strings.TrimSpace(mapping.SourceUID))
		if !migrationUIDPattern.MatchString(sourceUID) {
			return migrationError{"migration_source_uid_invalid", "source_uid must be a canonical PlayerUID"}
		}
		player, exists := sourceByUID[sourceUID]
		if !exists {
			return migrationError{"migration_player_not_found", "selected old player was not found in the source save: " + sourceUID}
		}
		if seenSources[sourceUID] {
			return migrationError{"migration_duplicate_source", "the same old player was selected more than once"}
		}
		seenSources[sourceUID] = true
		pair, err := playeruid.Calculate(mapping.SteamID)
		if err != nil {
			return migrationError{"migration_steam_id_invalid", err.Error()}
		}
		row := saveMigrationMappingPreview{
			SourceUID: sourceUID, Nickname: player.Nickname, Level: player.Level, SteamID: strings.TrimSpace(mapping.SteamID),
			SteamUID: pair.Steam, NoSteamUID: pair.NoSteam,
		}
		if preview.TargetMode != playeruid.ModeUnknown {
			targetUID, _ := playeruid.UIDForMode(pair, preview.TargetMode)
			row.TargetUID = targetUID
			if sourceUID == targetUID {
				preview.Conflicts = append(preview.Conflicts, player.Nickname+": target UID is identical to the old UID")
			}
			if seenTargets[targetUID] {
				preview.Conflicts = append(preview.Conflicts, player.Nickname+": target UID is duplicated by another mapping")
			}
			if existing, indexed := sourceByUID[targetUID]; targetUID != sourceUID && (indexed || onDisk[targetUID]) {
				row.ConflictPlayerName = firstNonEmpty(existing.Nickname, targetUID)
				if indexed {
					row.ConflictLevel = &existing.Level
				}
				row.Replaceable = true
				if !replaceExistingTargets {
					preview.Conflicts = append(preview.Conflicts, player.Nickname+": target UID already exists in the source save ("+row.ConflictPlayerName+")")
				}
			}
			seenTargets[targetUID] = true
		}
		preview.Mappings = append(preview.Mappings, row)
	}
	preview.Ready = preview.TargetMode != playeruid.ModeUnknown && len(preview.Conflicts) == 0
	return nil
}

func (s *Server) loadMigrationSource(ctx context.Context, sourceID string) (db.SaveSource, saveindex.Index, string, error) {
	if sourceID == "" {
		return db.SaveSource{}, saveindex.EmptyIndex(), "", migrationError{"migration_source_required", "source_id is required"}
	}
	source, err := s.store.GetSaveSource(ctx, sourceID)
	if err != nil {
		return db.SaveSource{}, saveindex.EmptyIndex(), "", migrationError{"migration_source_not_found", "save source was not found"}
	}
	sourcePath := source.Path
	switch source.Kind {
	case "import":
		if !pathWithin(s.cfg.SaveSourcesDir, sourcePath) {
			return db.SaveSource{}, saveindex.EmptyIndex(), "", migrationError{"migration_source_unsafe", "imported save source path is outside the managed save directory"}
		}
	case "server":
		sourcePath, err = s.server.MigrationTargetWorld()
		if err != nil || sourcePath == "" {
			return db.SaveSource{}, saveindex.EmptyIndex(), "", migrationError{"migration_source_index_failed", "the active server world could not be found"}
		}
	default:
		return db.SaveSource{}, saveindex.EmptyIndex(), "", migrationError{"migration_source_invalid", "select a server world or an imported save"}
	}
	manager := s.migrationIndexer(source.ID, sourcePath)
	index, _, err := manager.Rebuild(ctx)
	if err != nil {
		return db.SaveSource{}, saveindex.EmptyIndex(), "", migrationError{"migration_source_index_failed", err.Error()}
	}
	return source, index, index.SourcePath, nil
}

func (s *Server) migrationIndexer(cacheKey, worldPath string) *saveindex.Manager {
	cfg := s.cfg
	digest := sha256.Sum256([]byte(cacheKey))
	cfg.SaveIndexCacheDir = filepath.Join(cfg.SaveIndexCacheDir, "migration-"+hex.EncodeToString(digest[:8]))
	manager := saveindex.NewManager(cfg)
	manager.SetSourcePath(worldPath)
	return manager
}

func (s *Server) migrationServerIndex(ctx context.Context, path string) saveindex.Index {
	if path == "" {
		return saveindex.EmptyIndex()
	}
	manager := s.serverSaveIndex
	if indexedPath, _ := manager.FindWorldDir(); filepath.Clean(indexedPath) != filepath.Clean(path) {
		manager = s.migrationIndexer("server", path)
	}
	index, status, err := manager.Current(ctx)
	if err != nil || status.State != "ready" {
		index, _, err = manager.Rebuild(ctx)
	}
	if err != nil {
		return saveindex.EmptyIndex()
	}
	return index
}

func detectMigrationUIDMode(index saveindex.Index) playeruid.Detection {
	identities := make([]playeruid.Identity, 0, len(index.Players))
	for _, player := range index.Players {
		uid, steamID := migrationPlayerUID(player.PlayerUID), migrationSteamID(player.SteamID)
		if steamID != "" && uid != "" && uid != migrationLocalHostUID {
			identities = append(identities, playeruid.Identity{SteamID: steamID, PlayerUID: uid})
		}
	}
	detection, err := playeruid.DetectMode(identities)
	if err != nil {
		return playeruid.Detection{Mode: playeruid.ModeUnknown}
	}
	return detection
}

type migrationError struct {
	code    string
	message string
}

func (e migrationError) Error() string { return e.message }

func failSaveMigration(c *gin.Context, err error) {
	var migrationErr migrationError
	if errors.As(err, &migrationErr) {
		status := http.StatusBadRequest
		switch migrationErr.code {
		case "migration_source_not_found":
			status = http.StatusNotFound
		case "migration_source_changed", "migration_target_changed":
			status = http.StatusConflict
		}
		fail(c, status, migrationErr.code, migrationErr.message)
		return
	}
	fail(c, http.StatusInternalServerError, "migration_failed", fmt.Sprint(err))
}
