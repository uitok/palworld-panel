package steamcmd

import (
	"context"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"golang.org/x/sys/windows"
)

func prepareDepotCache(_ context.Context, directory, executable string) (string, func() error, error) {
	// .NET uses a Windows known folder for IsolatedStorage, ignoring
	// LOCALAPPDATA. Redirect this executable's store to the private run
	// directory so token bytes are written under steam-qr-session.
	local, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, windows.KF_FLAG_CREATE)
	if err != nil {
		return "", nil, err
	}
	scope, err := depotStoreScope(filepath.Join(local, "IsolatedStorage"), depotFileURI(executable))
	if err != nil {
		return "", nil, err
	}
	target := filepath.Join(directory, "account")
	if err := os.Mkdir(target, 0o700); err != nil {
		return "", nil, err
	}
	if err := os.MkdirAll(filepath.Dir(scope), 0o700); err != nil {
		return "", nil, err
	}
	if err := validateDepotStorePath(filepath.Join(local, "IsolatedStorage"), filepath.Dir(scope)); err != nil {
		return "", nil, err
	}
	if err := removeDepotStoreLink(scope, filepath.Dir(directory)); err != nil {
		return "", nil, err
	}
	if err := createDepotJunction(scope, target); err != nil {
		return "", nil, err
	}
	return filepath.Join(target, "account.config"), func() error {
		err := os.Remove(scope) // Remove the junction itself, never its contents.
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}, nil
}

func removeDepotStoreLink(scope, sessionRoot string) error {
	info, err := os.Lstat(scope)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	// Go reports NTFS junctions as ModeIrregular on current versions.
	if info.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
		target, err := os.Readlink(scope)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(sessionRoot, target)
		parts := strings.Split(relative, string(filepath.Separator))
		if err != nil || len(parts) != 2 || !strings.HasPrefix(parts[0], "run-") || parts[1] != "account" {
			return errors.New("DepotDownloader isolated storage already has a different target")
		}
	} else if !info.IsDir() {
		return errors.New("invalid DepotDownloader isolated storage directory")
	}
	// An unmodified executable can initialize an empty store with --version.
	// os.Remove will refuse to discard a nonempty store owned by another user.
	return os.Remove(scope)
}

func createDepotJunction(link, target string) error {
	ntPath := `\??\` + strings.TrimPrefix(target, `\\?\`)
	if strings.HasPrefix(target, `\\`) && !strings.HasPrefix(target, `\\?\`) {
		return errors.New("DepotDownloader's Windows session directory must be on a local drive")
	}
	native, err := windows.UTF16FromString(ntPath)
	if err != nil {
		return err
	}
	display, err := windows.UTF16FromString(target)
	if err != nil {
		return err
	}
	data := make([]byte, 16, 16+2*(len(native)+len(display)))
	binary.LittleEndian.PutUint32(data, windows.IO_REPARSE_TAG_MOUNT_POINT)
	binary.LittleEndian.PutUint16(data[4:], uint16(cap(data)-8))
	binary.LittleEndian.PutUint16(data[10:], uint16(2*(len(native)-1)))
	binary.LittleEndian.PutUint16(data[12:], uint16(2*len(native)))
	binary.LittleEndian.PutUint16(data[14:], uint16(2*(len(display)-1)))
	for _, str := range [][]uint16{native, display} {
		for _, value := range str {
			data = binary.LittleEndian.AppendUint16(data, value)
		}
	}
	if err := os.Mkdir(link, 0o700); err != nil {
		return err
	}
	path, err := windows.UTF16PtrFromString(link)
	if err == nil {
		var handle windows.Handle
		handle, err = windows.CreateFile(path, windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING,
			windows.FILE_FLAG_OPEN_REPARSE_POINT|windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
		if err == nil {
			var written uint32
			err = windows.DeviceIoControl(handle, windows.FSCTL_SET_REPARSE_POINT, &data[0], uint32(len(data)), nil, 0, &written, nil)
			_ = windows.CloseHandle(handle)
		}
	}
	if err != nil {
		_ = os.Remove(link)
	}
	return err
}

func secureDepotHome(_ context.Context, path string) error {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return err
	}
	descriptor, err := windows.SecurityDescriptorFromString("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;" + user.User.Sid.String() + ")")
	if err != nil {
		return err
	}
	dacl, _, err := descriptor.DACL()
	if err != nil {
		return err
	}
	err = windows.SetNamedSecurityInfo(path, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, dacl, nil)
	// Keep the Go-owned descriptor alive until Windows finishes copying the ACL.
	runtime.KeepAlive(descriptor)
	return err
}
