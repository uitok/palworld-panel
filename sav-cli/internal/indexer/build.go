package indexer

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"palpanel/sav-cli/internal/gvas"
	"palpanel/sav-cli/internal/sav"
)

const ParserName = "palpanel-sav-cli-go"

// Build indexes a save without a deadline. It keeps the original signature
// for the CLI and existing callers.
func Build(savePath string) (Index, error) {
	return BuildContext(context.Background(), savePath)
}

// BuildContext indexes a save and stops with a CodeIndexCanceled error once
// ctx is canceled or its deadline passes. The check runs between stages and
// inside the directory walk, which are the only places that scale with the
// size of the save tree.
func BuildContext(ctx context.Context, savePath string) (Index, error) {
	started := time.Now()
	if err := ctx.Err(); err != nil {
		return EmptyIndex(savePath, ParserName), canceled(err)
	}
	worldDir, err := findWorldDir(ctx, savePath)
	if err != nil {
		return EmptyIndex(savePath, ParserName), err
	}
	if err := ctx.Err(); err != nil {
		return EmptyIndex(worldDir, ParserName), canceled(err)
	}
	snapshot, err := CopySnapshot(worldDir)
	if err != nil {
		return EmptyIndex(worldDir, ParserName), err
	}
	defer os.RemoveAll(snapshot)

	if err := ctx.Err(); err != nil {
		return EmptyIndex(worldDir, ParserName), canceled(err)
	}
	manifest, err := SnapshotManifest(snapshot)
	if err != nil {
		return EmptyIndex(worldDir, ParserName), err
	}
	if err := ctx.Err(); err != nil {
		return EmptyIndex(worldDir, ParserName), canceled(err)
	}
	levelData, err := os.ReadFile(filepath.Join(snapshot, "Level.sav"))
	if err != nil {
		return EmptyIndex(worldDir, ParserName), NewError(CodeLevelSavNotFound, "read Level.sav: %v", err)
	}
	gvasData, info, err := sav.DecodeToGVAS(levelData)
	if err != nil {
		var incompatible *sav.IncompatibleError
		if errors.As(err, &incompatible) {
			return EmptyIndex(worldDir, ParserName), ParserIncompatible("%s; magic=%s save_type=%q data_offset=%d gvas_offset=%d", incompatible.Message, info.Magic, info.SaveType, info.DataOffset, info.GVASOffset)
		}
		return EmptyIndex(worldDir, ParserName), ParserIncompatible("decode Level.sav: %v", err)
	}
	parsed, err := gvas.ReadWithOptions(gvasData, gvas.ReadOptions{SkipProperty: skipUnusedWorldProperty})
	if err != nil {
		return EmptyIndex(worldDir, ParserName), ParserIncompatible("parse GVAS: %v", err)
	}

	if err := ctx.Err(); err != nil {
		return EmptyIndex(worldDir, ParserName), canceled(err)
	}
	index := Normalize(parsed, worldDir)
	normalizePlayerSaves(&index, filepath.Join(snapshot, "Players"))
	index.Snapshot = manifest
	index.DurationMS = int(time.Since(started).Milliseconds())
	index.Finalize()
	return index, nil
}

// Only these direct worldSaveData children feed Normalize. Keep the complete
// contents of each retained section, especially MapObjectSaveData.
func skipUnusedWorldProperty(path string) bool {
	section, ok := strings.CutPrefix(path, ".worldSaveData.")
	if !ok || strings.Contains(section, ".") {
		return false
	}
	switch section {
	case "GroupSaveDataMap", "CharacterSaveParameterMap", "BaseCampSaveData",
		"ItemContainerSaveData", "CharacterContainerSaveData", "MapObjectSaveData":
		return false
	default:
		return true
	}
}

func FindWorldDir(path string) (string, error) {
	return findWorldDir(context.Background(), path)
}

func findWorldDir(ctx context.Context, path string) (string, error) {
	src, err := filepath.Abs(filepath.Clean(path))
	if err != nil {
		return "", err
	}
	st, err := os.Stat(src)
	if err == nil && !st.IsDir() && filepath.Base(src) == "Level.sav" {
		return filepath.Dir(src), nil
	}
	if err != nil {
		return "", NewError(CodeSavePathNotFound, "save path does not exist: %s", src)
	}
	if _, err := os.Stat(filepath.Join(src, "Level.sav")); err == nil {
		return src, nil
	}

	var candidates []string
	err = filepath.WalkDir(src, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		// Abort the walk when the caller stopped waiting. The candidate list
		// is only used when no Level.sav sits at the root, so it is not
		// consulted for cancellation before this point.
		if walkErr := ctx.Err(); walkErr != nil {
			return canceled(walkErr)
		}
		if d.IsDir() {
			name := strings.ToLower(d.Name())
			if name == "backup" || name == "backups" {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Name() == "Level.sav" {
			candidates = append(candidates, filepath.Dir(path))
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if len(candidates) == 0 {
		return "", NewError(CodeLevelSavNotFound, "Level.sav was not found under: %s", src)
	}
	sort.Slice(candidates, func(i, j int) bool {
		ii, _ := os.Stat(filepath.Join(candidates[i], "Level.sav"))
		jj, _ := os.Stat(filepath.Join(candidates[j], "Level.sav"))
		if ii == nil || jj == nil {
			return candidates[i] < candidates[j]
		}
		return ii.ModTime().After(jj.ModTime())
	})
	return filepath.Abs(candidates[0])
}

func CopySnapshot(worldDir string) (string, error) {
	snapshot, err := os.MkdirTemp("", "palpanel-sav-cli-")
	if err != nil {
		return "", err
	}
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.RemoveAll(snapshot)
		}
	}()

	savs, err := filepath.Glob(filepath.Join(worldDir, "*.sav"))
	if err != nil {
		return "", err
	}
	for _, src := range savs {
		if err := copyFileStable(src, filepath.Join(snapshot, filepath.Base(src))); err != nil {
			return "", err
		}
	}
	playerDir := filepath.Join(worldDir, "Players")
	if st, err := os.Stat(playerDir); err == nil && st.IsDir() {
		dest := filepath.Join(snapshot, "Players")
		if err := os.MkdirAll(dest, 0o755); err != nil {
			return "", err
		}
		players, readErr := os.ReadDir(playerDir)
		if readErr != nil {
			return "", readErr
		}
		for _, player := range players {
			if player.IsDir() || !strings.EqualFold(filepath.Ext(player.Name()), ".sav") {
				continue
			}
			src := filepath.Join(playerDir, player.Name())
			// A player can disconnect or save again while the snapshot is copied.
			// The player-save normalization stage reports the missing copy without
			// invalidating the otherwise consistent Level.sav index.
			_ = copyFileStable(src, filepath.Join(dest, player.Name()))
		}
	}
	if _, err := os.Stat(filepath.Join(snapshot, "Level.sav")); err != nil {
		return "", NewError(CodeLevelSavNotFound, "Level.sav was not copied from: %s", worldDir)
	}
	cleanup = false
	return snapshot, nil
}

func SnapshotManifest(snapshot string) (Snapshot, error) {
	files := snapshotSaveFiles(snapshot)
	files = append(files, snapshotSaveFiles(filepath.Join(snapshot, "Players"))...)
	sort.Strings(files)
	h := sha256.New()
	out := Snapshot{Files: []SnapshotFile{}}
	for _, path := range files {
		st, err := os.Stat(path)
		if err != nil {
			continue
		}
		rel, _ := filepath.Rel(snapshot, path)
		_, _ = h.Write([]byte(rel))
		_, _ = h.Write([]byte(fmt.Sprintf("%d:%d:", st.Size(), st.ModTime().UnixNano())))
		out.Files = append(out.Files, SnapshotFile{
			Path:  filepath.ToSlash(rel),
			Size:  st.Size(),
			MTime: st.ModTime().Unix(),
		})
	}
	out.Fingerprint = hex.EncodeToString(h.Sum(nil))
	return out, nil
}

func copyFileStable(src, dst string) error {
	backoffs := []time.Duration{150 * time.Millisecond, 400 * time.Millisecond, 800 * time.Millisecond}
	var lastErr error
	for attempt := 0; attempt <= len(backoffs); attempt++ {
		before, err := os.Stat(src)
		if err != nil {
			return err
		}
		if err := copyFile(src, dst); err != nil {
			lastErr = err
		} else {
			after, statErr := os.Stat(src)
			if statErr == nil && after.Size() == before.Size() && after.ModTime().Equal(before.ModTime()) {
				return nil
			}
			lastErr = fmt.Errorf("source save %s changed while copying", filepath.Base(src))
		}
		if attempt < len(backoffs) {
			time.Sleep(backoffs[attempt])
		}
	}
	return lastErr
}

func snapshotSaveFiles(directory string) []string {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return nil
	}
	files := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() && strings.EqualFold(filepath.Ext(entry.Name()), ".sav") {
			files = append(files, filepath.Join(directory, entry.Name()))
		}
	}
	return files
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	if _, err := io.Copy(out, in); err != nil {
		return err
	}
	return out.Close()
}
