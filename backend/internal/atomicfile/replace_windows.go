//go:build windows

package atomicfile

import (
	"errors"
	"os"
	"time"

	"golang.org/x/sys/windows"
)

func replace(source, target string) error {
	from, err := windows.UTF16PtrFromString(source)
	if err != nil {
		return err
	}
	to, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	const flags = windows.MOVEFILE_REPLACE_EXISTING | windows.MOVEFILE_WRITE_THROUGH
	var lastErr error
	for attempt := range 12 {
		lastErr = windows.MoveFileEx(from, to, flags)
		if lastErr == nil {
			return nil
		}
		if !errors.Is(lastErr, windows.ERROR_ACCESS_DENIED) && !errors.Is(lastErr, windows.ERROR_SHARING_VIOLATION) {
			break
		}
		time.Sleep(time.Duration(attempt+1) * 5 * time.Millisecond)
	}
	return &os.LinkError{Op: "rename", Old: source, New: target, Err: lastErr}
}
