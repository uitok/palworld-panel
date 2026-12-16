package catalogsync

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

var allowedRootJSON = map[string]bool{
	"manifest.json":                true,
	"catalog.zh-CN.json":           true,
	"pals.zh-CN.json":              true,
	"pals.advanced.zh-CN.json":     true,
	"pals.meta.zh-CN.json":         true,
	"passives.meta.zh-CN.json":     true,
	"technologies.zh-CN.json":      true,
	"skills.zh-CN.json":            true,
	"skins.zh-CN.json":             true,
	"item-collaborations.zh-CN.json": true,
}

var allowedAssetCategories = map[string]bool{
	"pals":  true,
	"items": true,
	"skins": true,
}

var allowedImageExts = map[string]bool{
	".png":  true,
	".webp": true,
	".jpg":  true,
	".jpeg": true,
}

func normalizeArchiveEntry(raw string) (string, bool) {
	cleaned := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	cleaned = strings.TrimPrefix(cleaned, "./")
	cleaned = path.Clean(cleaned)
	if cleaned == "." || cleaned == "" || strings.HasPrefix(cleaned, "/") || strings.HasPrefix(cleaned, "..") {
		return "", false
	}
	if allowedRootJSON[cleaned] {
		return cleaned, true
	}
	parts := strings.Split(cleaned, "/")
	if len(parts) == 3 && parts[0] == "assets" && allowedAssetCategories[parts[1]] {
		base := parts[2]
		ext := strings.ToLower(path.Ext(base))
		if base != "" && !strings.HasPrefix(base, ".") && allowedImageExts[ext] {
			return cleaned, true
		}
	}
	return "", false
}

func extractCatalogZip(data []byte, destDir string) (int, error) {
	reader, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return 0, fmt.Errorf("invalid catalog zip archive: %w", err)
	}
	var totalBytes int64
	extracted := 0
	for _, f := range reader.File {
		if f.FileInfo().IsDir() {
			continue
		}
		rel, ok := normalizeArchiveEntry(f.Name)
		if !ok {
			continue
		}
		target := filepath.Join(destDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return 0, err
		}
		rc, err := f.Open()
		if err != nil {
			return 0, err
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			_ = rc.Close()
			return 0, err
		}
		written, copyErr := io.Copy(out, io.LimitReader(rc, maxExtractedBytes-totalBytes+1))
		closeOut := out.Close()
		_ = rc.Close()
		if copyErr != nil {
			return 0, copyErr
		}
		if closeOut != nil {
			return 0, closeOut
		}
		totalBytes += written
		if totalBytes > maxExtractedBytes {
			return 0, fmt.Errorf("catalog archive exceeds maximum extracted size")
		}
		extracted++
	}
	if extracted == 0 {
		return 0, fmt.Errorf("catalog archive does not contain any supported JSON or asset files")
	}
	return extracted, nil
}
