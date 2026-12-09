// Package atomicfile replaces files without exposing partial writes.
package atomicfile

import (
	"io/fs"
	"os"
	"path/filepath"
)

// WriteFile writes data to a unique temporary file alongside path, syncs and
// closes it, then replaces path. The parent directory must already exist.
func WriteFile(path string, data []byte, mode fs.FileMode) error {
	temp, err := os.CreateTemp(filepath.Dir(path), ".atomic-*.tmp")
	if err != nil {
		return err
	}
	tempPath := temp.Name()
	replaced := false
	defer func() {
		_ = temp.Close()
		if !replaced {
			_ = os.Remove(tempPath)
		}
	}()

	if _, err := temp.Write(data); err != nil {
		return err
	}
	if err := temp.Chmod(mode); err != nil {
		return err
	}
	if err := temp.Sync(); err != nil {
		return err
	}
	if err := temp.Close(); err != nil {
		return err
	}
	if err := replace(tempPath, path); err != nil {
		return err
	}
	replaced = true
	return nil
}
