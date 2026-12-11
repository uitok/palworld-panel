//go:build windows

package steamcmd

import (
	"bytes"
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
)

func protectCredentialDPAPI(password, binding []byte) ([]byte, error) {
	return runCredentialDPAPI(password, binding, false)
}

func unprotectCredentialDPAPI(ciphertext, binding []byte) ([]byte, error) {
	return runCredentialDPAPI(ciphertext, binding, true)
}

func runCredentialDPAPI(input, binding []byte, decrypt bool) ([]byte, error) {
	in := windows.DataBlob{Size: uint32(len(input)), Data: unsafe.SliceData(input)}
	entropy := windows.DataBlob{Size: uint32(len(binding)), Data: unsafe.SliceData(binding)}
	var out windows.DataBlob
	var err error
	if decrypt {
		err = windows.CryptUnprotectData(&in, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptProtectData(&in, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if out.Data != nil {
		defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	}
	if err != nil {
		return nil, err
	}
	if out.Data == nil || out.Size == 0 {
		return nil, errors.New("Windows DPAPI returned empty Steam credential data")
	}
	result := unsafe.Slice(out.Data, out.Size)
	if decrypt {
		defer clear(result)
	}
	return bytes.Clone(result), nil
}
