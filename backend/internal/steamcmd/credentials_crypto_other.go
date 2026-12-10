//go:build !windows

package steamcmd

import "errors"

var errDPAPIUnavailable = errors.New("Windows DPAPI is unavailable on this host")

func protectCredentialDPAPI(_, _ []byte) ([]byte, error) {
	return nil, errDPAPIUnavailable
}

func unprotectCredentialDPAPI(_, _ []byte) ([]byte, error) {
	return nil, errDPAPIUnavailable
}
