package server

import (
	"archive/zip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"palpanel/internal/db"
)

const saveMigrationConfirmation = "MIGRATE PLAYERS"

type UIDMapping struct {
	SourceUID string `json:"source_uid"`
	TargetUID string `json:"target_uid"`
}

type SaveMigrationRequest struct {
	SourceID               string       `json:"source_id"`
	SourcePath             string       `json:"-"`
	ExpectedTargetPath     string       `json:"-"`
	Mappings               []UIDMapping `json:"mappings"`
	Confirmation           string       `json:"confirmation"`
	ReplaceExistingTargets bool         `json:"replace_existing_targets"`
}

type WorldMigrationHooks struct {
	Prepare       func(context.Context) error
	ValidateStage func(context.Context, string) error
	Invalidate    func()
}

func (m Manager) MigrateWorld(ctx context.Context, request SaveMigrationRequest, hooks WorldMigrationHooks) (db.Job, error) {
	request.SourceID = strings.TrimSpace(request.SourceID)
	if request.Confirmation != saveMigrationConfirmation {
		return db.Job{}, fmt.Errorf("confirmation must be exactly %q", saveMigrationConfirmation)
	}
	if strings.TrimSpace(request.SourcePath) == "" {
		return db.Job{}, errors.New("migration source path is required")
	}
	var err error
	request.SourcePath, err = filepath.Abs(request.SourcePath)
	if err != nil {
		return db.Job{}, err
	}
	if _, hasWorld, err := migrationWorldState(request.SourcePath); err != nil || !hasWorld {
		return db.Job{}, errors.New("migration source requires a non-empty Level.sav")
	}
	if len(request.Mappings) == 0 && (request.SourceID == "" || request.SourceID == "server") {
		return db.Job{}, errors.New("migration requires at least one UID mapping")
	}
	seenSources := map[string]bool{}
	seenTargets := map[string]bool{}
	for _, mapping := range request.Mappings {
		if !canonicalMigrationUID(mapping.SourceUID) || !canonicalMigrationUID(mapping.TargetUID) {
			return db.Job{}, errors.New("migration UIDs must be canonical lowercase GUIDs")
		}
		if mapping.SourceUID == mapping.TargetUID {
			return db.Job{}, fmt.Errorf("source and target UID are identical: %s", mapping.SourceUID)
		}
		if seenSources[mapping.SourceUID] || seenTargets[mapping.TargetUID] {
			return db.Job{}, errors.New("migration contains duplicate source or target UIDs")
		}
		seenSources[mapping.SourceUID] = true
		seenTargets[mapping.TargetUID] = true
	}
	return m.startLifecycleJob(ctx, "save_migration", "queued player save migration", func(jobCtx context.Context, jobID string) {
		m.runSaveMigration(jobCtx, jobID, request, hooks)
	})
}

func (m Manager) runSaveMigration(ctx context.Context, jobID string, request SaveMigrationRequest, hooks WorldMigrationHooks) {
	status, err := m.migrationServerStatus(ctx)
	if err != nil {
		m.update(jobID, "failed", 3, "server status read failed", err.Error())
		return
	}
	serverState := status.Container.Status
	wasRunning := serverState == "running" || serverState == "starting" || serverState == "restarting"
	if wasRunning {
		if serverState == "running" && hooks.Prepare != nil {
			liveWorld, err := m.MigrationTargetWorld()
			if err != nil {
				m.update(jobID, "failed", 5, "target world check failed", err.Error())
				return
			}
			if liveWorld != "" {
				m.update(jobID, "running", 5, "saving world before player migration", "")
				if err := hooks.Prepare(ctx); err != nil {
					m.update(jobID, "failed", 5, "world save failed", err.Error())
					return
				}
			}
		}
		m.update(jobID, "running", 10, "stopping server before player migration", "")
		if err := m.migrationServerStop(ctx); err != nil {
			m.update(jobID, "failed", 10, "server stop failed", err.Error())
			return
		}
	}

	// Resolve the target after shutdown so a world saved during Prepare is backed up.
	worldID, err := m.migrationTargetWorldID()
	if err == nil && worldID == "" {
		worldID, err = m.newMigrationWorldID(request.SourcePath)
	}
	if err != nil {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 15, "target world resolution failed", err.Error())
		return
	}
	targetPath, err := filepath.Abs(m.worldPath(worldID))
	if err != nil {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 15, "target world path failed", err.Error())
		return
	}
	targetExists, targetHasWorld, err := migrationWorldState(targetPath)
	if err != nil {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 15, "target world check failed", err.Error())
		return
	}
	if request.SourceID == "server" && (!targetHasWorld || targetPath != request.SourcePath) {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 15, "target world changed", "preview the active server world again")
		return
	}
	if request.ExpectedTargetPath != "" && (!targetHasWorld || targetPath != request.ExpectedTargetPath) {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 15, "target world changed", "preview the active server world again")
		return
	}

	backupReport := "; target was empty; backup skipped"
	if targetHasWorld {
		m.update(jobID, "running", 20, "creating verified pre-save-migration backup", "")
		backup, err := m.createBackupArchive("pre-save-migration")
		if err != nil {
			m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 20, "backup failed", err.Error())
			return
		}
		verified, err := verifyBackupArchive(backup.Path, backup.Name)
		if err != nil || !verified.Valid || verified.CheckedFiles == 0 {
			detail := errorDetail(err, strings.Join(verified.Errors, "; "))
			m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 22, "backup verification failed", detail+"; backup retained at "+backup.Path)
			return
		}
		if err := m.checkMigrationBackupWorld(backup.Path, targetPath); err != nil {
			m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 22, "backup verification failed", err.Error()+"; backup retained at "+backup.Path)
			return
		}
		backupReport = "; verified backup retained at " + backup.Path
	} else {
		m.update(jobID, "running", 20, "target was empty; backup skipped", "")
	}

	stagingRoot := filepath.Join(m.cfg.ServerDirectory(), "Pal", "Saved", ".palpanel-save-migration", jobID)
	outputPath := filepath.Join(stagingRoot, "converted-world")
	if err := os.MkdirAll(filepath.Dir(stagingRoot), 0o700); err != nil {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 28, "migration staging setup failed", err.Error()+backupReport)
		return
	}
	if err := os.Mkdir(stagingRoot, 0o700); err != nil {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, 28, "migration staging setup failed", err.Error()+backupReport)
		return
	}
	cleanStaging := func(detail string) string {
		if err := os.RemoveAll(stagingRoot); err != nil {
			detail += "; staging cleanup failed: " + err.Error()
		}
		return detail
	}
	failBeforeSwap := func(progress int, message string, cause error) {
		m.failMigrationBeforeSwap(ctx, jobID, wasRunning, progress, message, cleanStaging(cause.Error()+backupReport))
	}

	m.update(jobID, "running", 40, "staging world and converting player UID references", "")
	finalMappings, err := m.stageSaveMigration(ctx, request, outputPath)
	if err != nil {
		failBeforeSwap(40, "world staging failed", err)
		return
	}
	if err := verifyMigratedWorld(outputPath, finalMappings); err != nil {
		failBeforeSwap(48, "staged world validation failed", err)
		return
	}
	if hooks.ValidateStage != nil {
		if err := hooks.ValidateStage(ctx, outputPath); err != nil {
			failBeforeSwap(48, "staged world validation failed", err)
			return
		}
	}
	if err := ctx.Err(); err != nil {
		failBeforeSwap(48, "migration interrupted before activation", err)
		return
	}
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
		failBeforeSwap(55, "target directory setup failed", err)
		return
	}

	m.update(jobID, "running", 60, "atomically switching converted world", "")
	rollbackPath := ""
	if targetExists {
		rollbackPath = filepath.Join(stagingRoot, "original-world")
		if err := os.Rename(targetPath, rollbackPath); err != nil {
			failBeforeSwap(60, "target world staging failed", err)
			return
		}
	}
	if err := os.Rename(outputPath, targetPath); err != nil {
		if rollbackPath != "" {
			if restoreErr := os.Rename(rollbackPath, targetPath); restoreErr != nil {
				m.update(jobID, "failed", 62, "converted world activation failed", err.Error()+"; original world retained at "+rollbackPath+": "+restoreErr.Error()+backupReport)
				return
			}
		}
		failBeforeSwap(62, "converted world activation failed", err)
		return
	}

	var undoConfig func() error
	rollback := func(progress int, message string, cause error) {
		detail := cause.Error()
		if err := rollbackMigrationWorld(targetPath, outputPath, rollbackPath, undoConfig); err != nil {
			detail += "; automatic rollback failed: " + err.Error() + "; staging retained at " + stagingRoot
		} else {
			detail += "; rolled back to the previous target state"
			detail = cleanStaging(detail)
			if wasRunning {
				if err := m.migrationServerStart(ctx); err != nil {
					detail += "; rollback server restart failed: " + err.Error()
				}
			}
		}
		m.invalidateMigrationCaches(hooks)
		m.update(jobID, "failed", progress, message, detail+backupReport)
	}
	if !targetHasWorld {
		undoConfig, err = m.configureEmptyMigrationTarget(ctx, worldID)
		if err != nil {
			rollback(65, "target settings initialization failed", err)
			return
		}
	}

	verify := m.migrationVerify
	if verify == nil {
		verify = verifyMigratedWorld
	}
	m.update(jobID, "running", 72, "verifying deployed player migration", "")
	if err := verify(targetPath, finalMappings); err != nil {
		rollback(72, "deployed migration verification failed", err)
		return
	}

	if wasRunning {
		m.update(jobID, "running", 86, "starting server with migrated world", "")
		if err := m.migrationServerStart(ctx); err != nil {
			if stopErr := m.migrationServerStop(ctx); stopErr != nil {
				m.invalidateMigrationCaches(hooks)
				m.update(jobID, "failed", 86, "migrated server start failed", err.Error()+"; could not stop the partially started server for rollback: "+stopErr.Error()+"; staging retained at "+stagingRoot+backupReport)
				return
			}
			rollback(86, "migrated server start failed", err)
			return
		}
	}
	m.invalidateMigrationCaches(hooks)
	m.update(jobID, "completed", 100, cleanStaging("save deployment completed; first-login verification required"+backupReport), "")
}

func (m Manager) invalidateMigrationCaches(hooks WorldMigrationHooks) {
	m.invalidateSaveIndexCache()
	if hooks.Invalidate != nil {
		hooks.Invalidate()
	}
}

func (m Manager) failMigrationBeforeSwap(ctx context.Context, jobID string, wasRunning bool, progress int, message, detail string) {
	if wasRunning {
		if err := m.migrationServerStart(ctx); err != nil {
			detail += "; original world was not changed, but restarting the server failed: " + err.Error()
		}
	}
	m.update(jobID, "failed", progress, message, detail)
}

func rollbackMigrationWorld(targetPath, outputPath, rollbackPath string, undoConfig func() error) error {
	if err := os.Rename(targetPath, outputPath); err != nil {
		return fmt.Errorf("move converted world back to staging: %w", err)
	}
	if rollbackPath != "" {
		if err := os.Rename(rollbackPath, targetPath); err != nil {
			return fmt.Errorf("restore previous target directory: %w", err)
		}
	}
	if undoConfig != nil {
		return undoConfig()
	}
	return nil
}

func (m Manager) checkMigrationBackupWorld(archivePath, targetPath string) error {
	serverPath, err := filepath.Abs(m.cfg.ServerDirectory())
	if err != nil {
		return err
	}
	level, err := filepath.Rel(serverPath, filepath.Join(targetPath, "Level.sav"))
	if err != nil {
		return err
	}
	archive, err := zip.OpenReader(archivePath)
	if err != nil {
		return err
	}
	defer archive.Close()
	for _, file := range archive.File {
		if file.Name == filepath.ToSlash(level) && file.UncompressedSize64 > 0 {
			return nil
		}
	}
	return errors.New("verified backup is missing the target Level.sav")
}

// MigrationTargetWorld returns the live world used for both preflight and deployment.
// An empty result means no active Level.sav exists yet.
func (m Manager) MigrationTargetWorld() (string, error) {
	worldID, err := m.migrationTargetWorldID()
	if err != nil || worldID == "" {
		return "", err
	}
	path, err := filepath.Abs(m.worldPath(worldID))
	if err != nil {
		return "", err
	}
	if _, hasWorld, err := migrationWorldState(path); err != nil || !hasWorld {
		return "", err
	}
	return path, nil
}

func migrationWorldState(path string) (directoryExists, hasWorld bool, err error) {
	dir, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return false, false, nil
	}
	if err != nil {
		return false, false, err
	}
	if !dir.IsDir() {
		return false, false, fmt.Errorf("expected a world directory at %s", path)
	}
	level, err := os.Lstat(filepath.Join(path, "Level.sav"))
	if os.IsNotExist(err) {
		return true, false, nil
	}
	if err != nil {
		return true, false, err
	}
	if !level.Mode().IsRegular() {
		return true, false, errors.New("Level.sav must be a regular file")
	}
	return true, level.Size() > 0, nil
}

func (m Manager) newMigrationWorldID(source string) (string, error) {
	name := filepath.Base(source)
	if _, err := hex.DecodeString(name); err == nil && len(name) == 32 {
		return name, nil
	}
	for {
		var raw [16]byte
		if _, err := rand.Read(raw[:]); err != nil {
			return "", err
		}
		worldID := strings.ToUpper(hex.EncodeToString(raw[:]))
		if _, err := os.Lstat(m.worldPath(worldID)); os.IsNotExist(err) {
			return worldID, nil
		} else if err != nil {
			return "", err
		}
	}
}

const migrationGameUserSettingsSection = "[/Script/Pal.PalGameLocalSettings]"

func (m Manager) migrationGameUserSettingsPath() string {
	return filepath.Join(filepath.Dir(m.cfg.PalWorldSettingsPath()), "GameUserSettings.ini")
}

func (m Manager) migrationTargetWorldID() (string, error) {
	content, err := os.ReadFile(m.migrationGameUserSettingsPath())
	if err != nil && !os.IsNotExist(err) {
		return "", err
	}
	if worldID, _, _ := migrationGameUserWorldSetting(strings.SplitAfter(string(content), "\n")); worldID != "" {
		if err := validateWorldID(worldID); err != nil {
			return "", fmt.Errorf("GameUserSettings.ini DedicatedServerName is invalid: %w", err)
		}
		return worldID, nil
	}
	return m.activeWorldID()
}

// Return the last effective key and the insertion point in the game section.
func migrationGameUserWorldSetting(lines []string) (worldID string, keyIndex, sectionEnd int) {
	keyIndex, sectionEnd = -1, -1
	inSection := false
	for i, line := range lines {
		line = strings.TrimSpace(strings.TrimPrefix(line, "\ufeff"))
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			inSection = strings.EqualFold(line, migrationGameUserSettingsSection)
		}
		if inSection {
			sectionEnd = i + 1
			if key, value, found := strings.Cut(line, "="); found && strings.EqualFold(strings.TrimSpace(key), "DedicatedServerName") {
				worldID, keyIndex = strings.Trim(strings.TrimSpace(value), "\""), i
			}
		}
	}
	return
}

func withMigrationWorldID(content, worldID string) string {
	lines := strings.SplitAfter(content, "\n")
	current, keyIndex, sectionEnd := migrationGameUserWorldSetting(lines)
	if current == worldID {
		return content
	}
	newline := "\n"
	if strings.Contains(content, "\r\n") {
		newline = "\r\n"
	}
	setting := "DedicatedServerName=" + worldID + newline
	if keyIndex >= 0 {
		lines[keyIndex] = setting
		return strings.Join(lines, "")
	}
	if sectionEnd < 0 {
		if content != "" && !strings.HasSuffix(content, "\n") {
			content += newline
		}
		return content + migrationGameUserSettingsSection + newline + setting
	}
	before := strings.Join(lines[:sectionEnd], "")
	if !strings.HasSuffix(before, "\n") {
		before += newline
	}
	return before + setting + strings.Join(lines[sectionEnd:], "")
}

func (m Manager) configureEmptyMigrationTarget(ctx context.Context, worldID string) (func() error, error) {
	palPath, gamePath := m.cfg.PalWorldSettingsPath(), m.migrationGameUserSettingsPath()
	var gameChanged, palCreated bool
	gameBefore, gameErr := os.ReadFile(gamePath)
	if gameErr != nil && !os.IsNotExist(gameErr) {
		return nil, gameErr
	}
	undo := func() error {
		var gameRestore, palRestore error
		if gameChanged {
			if os.IsNotExist(gameErr) {
				gameRestore = removeMigrationSettings(gamePath)
			} else {
				gameRestore = writeMigrationSettings(gamePath, gameBefore)
			}
		}
		if palCreated {
			palRestore = removeMigrationSettings(palPath)
		}
		return errors.Join(gameRestore, palRestore)
	}
	if _, err := os.Lstat(palPath); os.IsNotExist(err) {
		palCreated = true
		if err := m.InitializeConfig(ctx); err != nil {
			return undo, err
		}
	} else if err != nil {
		return undo, err
	}
	gameAfter := withMigrationWorldID(string(gameBefore), worldID)
	if gameAfter != string(gameBefore) {
		gameChanged = true
		return undo, writeMigrationSettings(gamePath, []byte(gameAfter))
	}
	return undo, nil
}

func removeMigrationSettings(path string) error {
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

func writeMigrationSettings(path string, content []byte) error {
	// PalServer is stopped. Keep the existing file's ownership and permissions.
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(content)
	if writeErr == nil {
		writeErr = file.Sync()
	}
	return errors.Join(writeErr, file.Close())
}

func (m Manager) stageSaveMigration(ctx context.Context, request SaveMigrationRequest, output string) ([]UIDMapping, error) {
	if len(request.Mappings) == 0 {
		return nil, copyMigrationWorld(ctx, request.SourcePath, output)
	}
	phase1, phase2, err := migrationRemapPhases(request)
	if err != nil {
		return nil, err
	}
	remap := m.migrationRemap
	if remap == nil {
		remap = m.runUIDRemapper
	}
	input := request.SourcePath
	if len(phase1) > 0 {
		intermediate := filepath.Join(filepath.Dir(output), "evacuated-world")
		if err := remap(ctx, input, intermediate, phase1); err != nil {
			return nil, fmt.Errorf("phase 1 (evacuate occupied UIDs): %w", err)
		}
		input = intermediate
	}
	if err := remap(ctx, input, output, phase2); err != nil {
		return nil, fmt.Errorf("phase 2 (assign target UIDs): %w", err)
	}
	if len(phase1) == 0 {
		return request.Mappings, nil
	}
	moving := make(map[string]bool, len(request.Mappings))
	for _, mapping := range request.Mappings {
		moving[mapping.SourceUID] = true
	}
	finalMappings := append([]UIDMapping(nil), request.Mappings...)
	for _, evacuation := range phase1 {
		if !moving[evacuation.SourceUID] {
			finalMappings = append(finalMappings, evacuation)
		}
	}
	return finalMappings, nil
}

func copyMigrationWorld(ctx context.Context, source, output string) error {
	return filepath.WalkDir(source, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		relative, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		destination := filepath.Join(output, relative)
		if entry.IsDir() {
			return os.Mkdir(destination, 0o755)
		}
		if !entry.Type().IsRegular() {
			return fmt.Errorf("unsupported entry in imported world: %s", relative)
		}
		return copyFile(path, destination)
	})
}

// MigrationPlayerUIDs includes known player files that may be absent from the index.
func MigrationPlayerUIDs(worldPath string) (map[string]bool, error) {
	entries, err := os.ReadDir(filepath.Join(worldPath, "Players"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	occupied := make(map[string]bool, len(entries))
	for _, entry := range entries {
		name := strings.ToLower(entry.Name())
		if !strings.HasSuffix(name, ".sav") {
			continue
		}
		stem := strings.TrimSuffix(strings.TrimSuffix(name, ".sav"), "_dps")
		if len(stem) == 32 {
			uid := stem[:8] + "-" + stem[8:12] + "-" + stem[12:16] + "-" + stem[16:20] + "-" + stem[20:]
			if canonicalMigrationUID(uid) {
				occupied[uid] = true
			}
		}
	}
	return occupied, nil
}

func migrationRemapPhases(request SaveMigrationRequest) (phase1, phase2 []UIDMapping, err error) {
	occupied, err := MigrationPlayerUIDs(request.SourcePath)
	if err != nil {
		return nil, nil, err
	}
	if occupied == nil {
		return nil, nil, errors.New("source world is missing its Players directory")
	}
	reserved := make(map[string]bool, len(occupied)+2*len(request.Mappings))
	for uid := range occupied {
		reserved[uid] = true
	}
	for _, mapping := range request.Mappings {
		occupied[mapping.SourceUID] = true // Also detect intersection with any requested source.
		reserved[mapping.SourceUID], reserved[mapping.TargetUID] = true, true
	}
	archived := make(map[string]string)
	for _, mapping := range request.Mappings {
		target := mapping.TargetUID
		if !occupied[target] {
			continue
		}
		if !request.ReplaceExistingTargets {
			return nil, nil, fmt.Errorf("target UID %s exists in the source world; replacement requires explicit consent", target)
		}
		digest := sha256.Sum256([]byte(target))
		archive := "0000dead-0000-0000-0000-" + hex.EncodeToString(digest[:6])
		if reserved[archive] {
			return nil, nil, fmt.Errorf("archive UID %s for %s is already in use", archive, target)
		}
		reserved[archive] = true
		archived[target] = archive
		phase1 = append(phase1, UIDMapping{SourceUID: target, TargetUID: archive})
	}
	// In a chain or swap, an evacuated occupant may itself be a selected
	// mover. Use its temporary UID so both remapper calls stay disjoint.
	phase2 = append([]UIDMapping(nil), request.Mappings...)
	for i := range phase2 {
		if archive, moved := archived[phase2[i].SourceUID]; moved {
			phase2[i].SourceUID = archive
		}
	}
	return phase1, phase2, nil
}

func (m Manager) migrationServerStatus(ctx context.Context) (Status, error) {
	if m.migrationStatus != nil {
		return m.migrationStatus(ctx)
	}
	return m.Status(ctx)
}

func (m Manager) migrationServerStop(ctx context.Context) error {
	if m.migrationStop != nil {
		return m.migrationStop(ctx)
	}
	return m.stopUnlocked(ctx)
}

func (m Manager) migrationServerStart(ctx context.Context) error {
	if m.migrationStart != nil {
		return m.migrationStart(ctx)
	}
	return m.startUnlocked(ctx)
}

func (m Manager) runUIDRemapper(ctx context.Context, input, output string, mappings []UIDMapping) error {
	if err := os.MkdirAll(filepath.Dir(output), 0o700); err != nil {
		return err
	}
	mappingFile, err := os.CreateTemp(filepath.Dir(output), ".uid-mapping-*.json")
	if err != nil {
		return err
	}
	mappingPath := mappingFile.Name()
	defer os.Remove(mappingPath)
	if err := mappingFile.Chmod(0o600); err != nil {
		_ = mappingFile.Close()
		return err
	}
	if err := json.NewEncoder(mappingFile).Encode(mappings); err != nil {
		_ = mappingFile.Close()
		return err
	}
	if err := mappingFile.Close(); err != nil {
		return err
	}
	command := exec.CommandContext(ctx, m.uidRemapperPath(), "--input", input, "--output", output, "--mapping", mappingPath)
	payload, err := command.CombinedOutput()
	if err != nil {
		return fmt.Errorf("palworld-uid-remap failed: %w: %s", err, strings.TrimSpace(string(payload)))
	}
	return nil
}

func (m Manager) uidRemapperPath() string {
	if configured := strings.TrimSpace(os.Getenv("PALPANEL_UID_REMAPPER_PATH")); configured != "" {
		return configured
	}
	name := "palworld-uid-remap"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	if executable, err := os.Executable(); err == nil {
		candidate := filepath.Join(filepath.Dir(executable), name)
		if fileExists(candidate) {
			return candidate
		}
	}
	if m.cfg.RuntimeRoot != "" {
		candidate := filepath.Join(m.cfg.RuntimeRoot, "bin", name)
		if fileExists(candidate) {
			return candidate
		}
	}
	if m.cfg.RepositoryRoot != "" {
		profile := "release"
		candidate := filepath.Join(m.cfg.RepositoryRoot, "tools", "palworld-uid-remap", "target", profile, name)
		if fileExists(candidate) {
			return candidate
		}
	}
	return name
}

func verifyMigratedWorld(worldPath string, mappings []UIDMapping) error {
	if !levelSaveReady(filepath.Join(worldPath, "Level.sav")) {
		return errors.New("migrated Level.sav is missing or empty")
	}
	for _, mapping := range mappings {
		name := migrationPlayerFile(mapping.TargetUID)
		if !levelSaveReady(filepath.Join(worldPath, "Players", name)) {
			return fmt.Errorf("migrated player file is missing: %s", name)
		}
	}
	return nil
}

func migrationPlayerFile(uid string) string {
	return strings.ToUpper(strings.ReplaceAll(uid, "-", "")) + ".sav"
}

func canonicalMigrationUID(value string) bool {
	if len(value) != 36 || strings.ToLower(value) != value {
		return false
	}
	for index, char := range value {
		if index == 8 || index == 13 || index == 18 || index == 23 {
			if char != '-' {
				return false
			}
			continue
		}
		if !((char >= '0' && char <= '9') || (char >= 'a' && char <= 'f')) {
			return false
		}
	}
	return true
}

func errorDetail(err error, fallback string) string {
	if err != nil {
		return err.Error()
	}
	if strings.TrimSpace(fallback) != "" {
		return fallback
	}
	return "unknown error"
}
