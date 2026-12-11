package server

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"palpanel/internal/db"
)

type BackupInfo struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	SizeBytes int64  `json:"size_bytes"`
	CreatedAt string `json:"created_at"`
	Reason    string `json:"reason,omitempty"`
	Status    string `json:"status"`
}

type BackupManifest struct {
	Version   int                  `json:"version"`
	Reason    string               `json:"reason"`
	CreatedAt string               `json:"created_at"`
	Files     []BackupManifestFile `json:"files"`
}

type BackupManifestFile struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type BackupVerifyResult struct {
	Name         string   `json:"name"`
	Valid        bool     `json:"valid"`
	Format       string   `json:"format"`
	CheckedFiles int      `json:"checked_files"`
	Errors       []string `json:"errors"`
}

func (m Manager) Backup(ctx context.Context) (db.Job, error) {
	return m.startLifecycleJob(ctx, "backup", "queued backup", func(jobCtx context.Context, jobID string) {
		m.update(jobID, "running", 20, "creating backup archive", "")
		backup, err := m.createBackupArchive("manual")
		if err != nil {
			m.update(jobID, "failed", 20, "backup failed", err.Error())
			return
		}
		if err := m.maybeUploadBackup(jobCtx, jobID, backup); err != nil {
			m.update(jobID, "failed", 70, "backup created but WebDAV upload failed; local backup retained", err.Error())
			return
		}
		m.update(jobID, "completed", 100, "backup created: "+backup.Name, "")
	})
}

func (m Manager) ListBackups() ([]BackupInfo, error) {
	entries, err := os.ReadDir(m.cfg.BackupsDir)
	if err != nil {
		return nil, err
	}
	out := []BackupInfo{}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(strings.ToLower(entry.Name()), ".zip") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			return nil, err
		}
		out = append(out, BackupInfo{
			Name:      entry.Name(),
			Path:      filepath.Join(m.cfg.BackupsDir, entry.Name()),
			SizeBytes: info.Size(),
			CreatedAt: info.ModTime().UTC().Format(time.RFC3339Nano),
			Reason:    backupReason(entry.Name()),
			Status:    "available",
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out, nil
}

func (m Manager) RestoreBackup(ctx context.Context, name string) (db.Job, error) {
	pathAbs, name, err := m.backupPath(name)
	if err != nil {
		return db.Job{}, err
	}
	if !fileExists(pathAbs) {
		return db.Job{}, fmt.Errorf("backup not found")
	}
	return m.startLifecycleJob(ctx, "restore", "queued backup restore", func(jobCtx context.Context, jobID string) {
		m.update(jobID, "running", 5, "verifying backup archive", "")
		result, err := verifyBackupArchive(pathAbs, name)
		if err != nil {
			m.update(jobID, "failed", 5, "backup verify failed", err.Error())
			return
		}
		if !result.Valid {
			m.update(jobID, "failed", 5, "backup verify failed", strings.Join(result.Errors, "; "))
			return
		}
		m.update(jobID, "running", 10, "stopping server before restore", "")
		if err := m.stopUnlocked(jobCtx); err != nil {
			m.update(jobID, "failed", 10, "stop failed", err.Error())
			return
		}
		m.update(jobID, "running", 30, "creating pre-restore backup", "")
		if _, err := m.createBackupArchive("pre-restore"); err != nil {
			m.update(jobID, "failed", 30, "pre-restore backup failed", err.Error())
			return
		}
		m.update(jobID, "running", 65, "restoring backup archive", "")
		validateTarget := func(path string) error { return m.cfg.ValidateManagedPath(path, false) }
		if err := extractZipSafeValidated(pathAbs, m.cfg.ServerDirectory(), validateTarget); err != nil {
			m.update(jobID, "failed", 65, "restore failed", err.Error())
			return
		}
		if err := m.store.SetKV(jobCtx, "pending_restart", "true"); err != nil {
			m.update(jobID, "failed", 90, "restore state persistence failed", err.Error())
			return
		}
		m.update(jobID, "completed", 100, "backup restored; start the server after verifying files", "")
	})
}

func (m Manager) BackupDownloadPath(name string) (string, error) {
	path, _, err := m.backupPath(name)
	if err != nil {
		return "", err
	}
	if !fileExists(path) {
		return "", fmt.Errorf("backup not found")
	}
	return path, nil
}

func (m Manager) DeleteBackup(name string) error {
	path, _, err := m.backupPath(name)
	if err != nil {
		return err
	}
	if !fileExists(path) {
		return fmt.Errorf("backup not found")
	}
	if err := m.cfg.ValidateManagedPath(path, false); err != nil {
		return err
	}
	if err := m.cfg.ValidateManagedPath(path, false); err != nil {
		return err
	}
	return os.Remove(path)
}

func (m Manager) VerifyBackup(name string) (BackupVerifyResult, error) {
	path, cleanName, err := m.backupPath(name)
	if err != nil {
		return BackupVerifyResult{}, err
	}
	if !fileExists(path) {
		return BackupVerifyResult{}, fmt.Errorf("backup not found")
	}
	return verifyBackupArchive(path, cleanName)
}

func (m Manager) createBackupArchive(reason string) (BackupInfo, error) {
	if err := os.MkdirAll(m.cfg.BackupsDir, 0o755); err != nil {
		return BackupInfo{}, err
	}
	now := time.Now().UTC()
	createdAt := now.Format(time.RFC3339Nano)
	name := fmt.Sprintf("%s-%s.zip", now.Format("20060102T150405.000000000Z"), reason)
	path := filepath.Join(m.cfg.BackupsDir, name)
	out, err := os.Create(path)
	if err != nil {
		return BackupInfo{}, err
	}
	complete := false
	defer func() {
		if !complete {
			_ = os.Remove(path)
		}
	}()
	zw := zip.NewWriter(out)
	var files []BackupManifestFile
	for _, root := range []string{
		filepath.Join(m.cfg.ServerDirectory(), "Pal", "Saved"),
		m.cfg.ModsDir(),
		m.cfg.PalDefenderDir(),
		filepath.Join(m.cfg.Win64Dir(), "PalDefender.dll"),
		filepath.Join(m.cfg.Win64Dir(), "d3d9.dll"),
	} {
		added, err := addPathToZip(zw, m.cfg.ServerDirectory(), root)
		if err != nil {
			_ = zw.Close()
			_ = out.Close()
			return BackupInfo{}, err
		}
		files = append(files, added...)
	}
	manifest := BackupManifest{Version: 1, Reason: reason, CreatedAt: createdAt, Files: files}
	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		_ = zw.Close()
		_ = out.Close()
		return BackupInfo{}, err
	}
	w, err := zw.Create(".palpanel-backup.json")
	if err != nil {
		_ = zw.Close()
		_ = out.Close()
		return BackupInfo{}, err
	}
	if _, err := w.Write(append(manifestBytes, '\n')); err != nil {
		_ = zw.Close()
		_ = out.Close()
		return BackupInfo{}, err
	}
	if err := zw.Close(); err != nil {
		_ = out.Close()
		return BackupInfo{}, err
	}
	if err := out.Close(); err != nil {
		return BackupInfo{}, err
	}
	complete = true
	info, err := os.Stat(path)
	if err != nil {
		return BackupInfo{}, err
	}
	return BackupInfo{Name: name, Path: path, SizeBytes: info.Size(), CreatedAt: info.ModTime().UTC().Format(time.RFC3339Nano), Reason: reason, Status: "available"}, nil
}

func addPathToZip(zw *zip.Writer, base, path string) ([]BackupManifestFile, error) {
	if !fileExists(path) && !dirExists(path) {
		return nil, nil
	}
	baseAbs, err := filepath.Abs(base)
	if err != nil {
		return nil, err
	}
	var files []BackupManifestFile
	err = filepath.WalkDir(path, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(baseAbs, p)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		w, err := zw.Create(rel)
		if err != nil {
			return err
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		hasher := sha256.New()
		written, copyErr := io.Copy(io.MultiWriter(w, hasher), in)
		closeErr := in.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
		// Files such as PalDefender logs may grow while an online backup is
		// being created. Record the bytes actually written to the archive,
		// rather than a size sampled before the copy started.
		files = append(files, BackupManifestFile{Path: rel, Size: written, SHA256: hex.EncodeToString(hasher.Sum(nil))})
		return nil
	})
	return files, err
}

func extractZipSafe(zipPath, dst string) error {
	return extractZipSafeValidated(zipPath, dst, nil)
}

func extractZipSafeValidated(zipPath, dst string, validate func(string) error) error {
	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer reader.Close()
	dst, err = filepath.Abs(dst)
	if err != nil {
		return err
	}
	if len(reader.File) > 200_000 {
		return fmt.Errorf("zip contains too many entries")
	}
	if validate != nil {
		if err := validate(dst); err != nil {
			return err
		}
	}
	if err := os.MkdirAll(dst, 0o755); err != nil {
		return err
	}
	seen := make(map[string]struct{}, len(reader.File))
	const maxExtractedBytes int64 = 64 << 30
	var declaredBytes int64
	var extractedBytes int64
	for _, file := range reader.File {
		if file.Name == ".palpanel-backup.json" {
			continue
		}
		if unsafeZipName(file.Name) {
			return fmt.Errorf("zip contains unsafe path: %s", file.Name)
		}
		normalized := strings.ReplaceAll(strings.TrimSuffix(file.Name, "/"), "\\", "/")
		key := strings.ToLower(normalized)
		if _, exists := seen[key]; exists {
			return fmt.Errorf("zip contains duplicate path: %s", file.Name)
		}
		seen[key] = struct{}{}
		if file.UncompressedSize64 > uint64(maxExtractedBytes) || declaredBytes > maxExtractedBytes-int64(file.UncompressedSize64) {
			return fmt.Errorf("zip exceeds the extracted size limit")
		}
		declaredBytes += int64(file.UncompressedSize64)
		mode := file.Mode()
		isDirectory := file.FileInfo().IsDir()
		if mode&os.ModeSymlink != 0 || (!isDirectory && mode.Type() != 0) {
			return fmt.Errorf("zip contains unsupported file type: %s", file.Name)
		}
		target := filepath.Join(dst, filepath.FromSlash(normalized))
		targetAbs, err := filepath.Abs(target)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(dst, targetAbs)
		if err != nil || relative == "." || relative == ".." || strings.HasPrefix(relative, ".."+string(os.PathSeparator)) {
			return fmt.Errorf("zip contains unsafe path: %s", file.Name)
		}
		if validate != nil {
			if err := validate(targetAbs); err != nil {
				return err
			}
		}
		if isDirectory {
			if err := os.MkdirAll(targetAbs, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(targetAbs), 0o755); err != nil {
			return err
		}
		if validate != nil {
			if err := validate(targetAbs); err != nil {
				return err
			}
		}
		in, err := file.Open()
		if err != nil {
			return err
		}
		permissions := mode.Perm()
		if permissions == 0 {
			permissions = 0o644
		}
		out, err := os.OpenFile(targetAbs, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, permissions)
		if err != nil {
			_ = in.Close()
			return err
		}
		remaining := maxExtractedBytes - extractedBytes
		written, copyErr := io.Copy(out, io.LimitReader(in, remaining+1))
		extractedBytes += written
		closeErr := out.Close()
		_ = in.Close()
		if copyErr != nil {
			return copyErr
		}
		if extractedBytes > maxExtractedBytes {
			return fmt.Errorf("zip exceeds the extracted size limit")
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

func backupReason(name string) string {
	name = strings.TrimSuffix(name, filepath.Ext(name))
	if i := strings.Index(name, "-"); i >= 0 && i+1 < len(name) {
		return name[i+1:]
	}
	return "manual"
}

func (m Manager) backupPath(name string) (string, string, error) {
	trimmed := strings.TrimSpace(name)
	cleanName := filepath.Base(trimmed)
	if cleanName == "." || cleanName == "" || cleanName != trimmed || !strings.HasSuffix(strings.ToLower(cleanName), ".zip") {
		return "", "", fmt.Errorf("invalid backup name")
	}
	baseAbs, err := filepath.Abs(m.cfg.BackupsDir)
	if err != nil {
		return "", "", err
	}
	pathAbs, err := filepath.Abs(filepath.Join(m.cfg.BackupsDir, cleanName))
	if err != nil {
		return "", "", err
	}
	if pathAbs != baseAbs && !strings.HasPrefix(pathAbs, baseAbs+string(os.PathSeparator)) {
		return "", "", fmt.Errorf("invalid backup path")
	}
	return pathAbs, cleanName, nil
}

func verifyBackupArchive(path, name string) (BackupVerifyResult, error) {
	reader, err := zip.OpenReader(path)
	if err != nil {
		return BackupVerifyResult{}, err
	}
	defer reader.Close()

	result := BackupVerifyResult{Name: name, Valid: true, Format: "legacy"}
	byPath := map[string]*zip.File{}
	var manifestFile *zip.File
	for _, file := range reader.File {
		if file.Name == ".palpanel-backup.json" {
			manifestFile = file
			continue
		}
		if unsafeZipName(file.Name) {
			result.Errors = append(result.Errors, "unsafe path: "+file.Name)
		}
		if !file.FileInfo().IsDir() {
			byPath[file.Name] = file
		}
	}
	if manifestFile == nil {
		for name, file := range byPath {
			if err := readZipFile(file); err != nil {
				result.Errors = append(result.Errors, "read failed: "+name+": "+err.Error())
				continue
			}
			result.CheckedFiles++
		}
		result.Valid = len(result.Errors) == 0
		return result, nil
	}

	result.Format = "manifest_v1"
	manifestReader, err := manifestFile.Open()
	if err != nil {
		return BackupVerifyResult{}, err
	}
	var manifest BackupManifest
	if err := json.NewDecoder(manifestReader).Decode(&manifest); err != nil {
		_ = manifestReader.Close()
		result.Valid = false
		result.Errors = append(result.Errors, "manifest parse failed: "+err.Error())
		return result, nil
	}
	_ = manifestReader.Close()
	if manifest.Version != 1 {
		result.Errors = append(result.Errors, fmt.Sprintf("unsupported manifest version: %d", manifest.Version))
	}

	expectedPaths := map[string]bool{}
	for _, expected := range manifest.Files {
		expectedPaths[expected.Path] = true
		file := byPath[expected.Path]
		if file == nil {
			result.Errors = append(result.Errors, "missing file: "+expected.Path)
			continue
		}
		if file.UncompressedSize64 != uint64(expected.Size) {
			result.Errors = append(result.Errors, "size mismatch: "+expected.Path)
		}
		r, err := file.Open()
		if err != nil {
			result.Errors = append(result.Errors, "read failed: "+expected.Path)
			continue
		}
		hasher := sha256.New()
		_, copyErr := io.Copy(hasher, r)
		closeErr := r.Close()
		if copyErr != nil {
			result.Errors = append(result.Errors, "hash failed: "+expected.Path)
			continue
		}
		if closeErr != nil {
			result.Errors = append(result.Errors, "close failed: "+expected.Path)
			continue
		}
		if !strings.EqualFold(hex.EncodeToString(hasher.Sum(nil)), expected.SHA256) {
			result.Errors = append(result.Errors, "sha256 mismatch: "+expected.Path)
		}
		result.CheckedFiles++
	}
	for path := range byPath {
		if !expectedPaths[path] {
			result.Errors = append(result.Errors, "unexpected file: "+path)
		}
	}
	result.Valid = len(result.Errors) == 0
	return result, nil
}

func readZipFile(file *zip.File) error {
	r, err := file.Open()
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(io.Discard, r)
	closeErr := r.Close()
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}

func unsafeZipName(name string) bool {
	normalized := strings.ReplaceAll(name, "\\", "/")
	normalized = strings.TrimSuffix(normalized, "/")
	if strings.TrimSpace(normalized) == "" || strings.HasPrefix(normalized, "/") || strings.Contains(normalized, ":") {
		return true
	}
	clean := filepath.ToSlash(filepath.Clean(filepath.FromSlash(normalized)))
	if clean != normalized || clean == "." || clean == ".." || strings.HasPrefix(clean, "../") || filepath.IsAbs(filepath.FromSlash(clean)) {
		return true
	}
	for _, component := range strings.Split(clean, "/") {
		if !safeWindowsArchiveComponent(component) {
			return true
		}
	}
	return false
}

func safeWindowsArchiveComponent(component string) bool {
	if component == "" || strings.HasSuffix(component, ".") || strings.HasSuffix(component, " ") || strings.ContainsAny(component, `<>"|?*`) {
		return false
	}
	for _, character := range component {
		if character < 0x20 || character == 0x7f {
			return false
		}
	}
	base := component
	if index := strings.IndexByte(base, '.'); index >= 0 {
		base = base[:index]
	}
	base = strings.ToUpper(base)
	if base == "CON" || base == "PRN" || base == "AUX" || base == "NUL" || base == "CLOCK$" {
		return false
	}
	return !(len(base) == 4 && (strings.HasPrefix(base, "COM") || strings.HasPrefix(base, "LPT")) && base[3] >= '1' && base[3] <= '9')
}
