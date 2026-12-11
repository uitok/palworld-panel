package steamcmd

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
)

const (
	credentialDPAPI    = "windows-dpapi"
	credentialKeyfile  = "local-keyfile-aes256gcm"
	credentialKeyName  = "steam-workshop-master.key"
	credentialKeyEnv   = "PALPANEL_CREDENTIALS_KEY_FILE"
	credentialKeyBytes = 32
)

func credentialBinding(accountName string) []byte {
	return []byte("palpanel:steam-workshop:v2:" + accountName)
}

func (c *Client) encryptCredentialPassword(ctx context.Context, credentials storedCredentials) (string, []byte, error) {
	binding := credentialBinding(credentials.AccountName)
	password := []byte(credentials.Password)
	defer clear(password)
	if runtime.GOOS == "windows" && c.goos == "windows" {
		ciphertext, err := protectCredentialDPAPI(password, binding)
		return credentialDPAPI, ciphertext, err
	}
	gcm, err := c.credentialGCM(ctx, true)
	if err != nil {
		return "", nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", nil, fmt.Errorf("generate Steam credential nonce: %w", err)
	}
	return credentialKeyfile, gcm.Seal(nonce, nonce, password, binding), nil
}

func (c *Client) decryptCredentialPassword(record credentialFile) (string, error) {
	binding := credentialBinding(record.AccountName)
	var password []byte
	var err error
	switch record.Encryption {
	case credentialDPAPI:
		password, err = unprotectCredentialDPAPI(record.Ciphertext, binding)
	case credentialKeyfile:
		gcm, keyErr := c.credentialGCM(context.Background(), false)
		if keyErr != nil {
			return "", keyErr
		}
		if len(record.Ciphertext) < gcm.NonceSize()+gcm.Overhead() {
			return "", errors.New("invalid Steam credential ciphertext length")
		}
		nonce, ciphertext := record.Ciphertext[:gcm.NonceSize()], record.Ciphertext[gcm.NonceSize():]
		password, err = gcm.Open(nil, nonce, ciphertext, binding)
	default:
		return "", errors.New("unsupported Steam credential encryption")
	}
	if err != nil {
		return "", err
	}
	defer clear(password)
	return string(password), nil
}

func (c *Client) credentialGCM(ctx context.Context, createKey bool) (cipher.AEAD, error) {
	path := os.Getenv(credentialKeyEnv)
	if path == "" {
		path = filepath.Join(filepath.Dir(c.cfg.SteamWorkshopCredentialsPath()), credentialKeyName)
		if err := c.validateManaged(path); err != nil {
			return nil, err
		}
	}
	key, err := readCredentialKey(path)
	if createKey && errors.Is(err, os.ErrNotExist) {
		if err := createCredentialKey(ctx, path); err != nil {
			return nil, fmt.Errorf("create Steam credential key: %w", err)
		}
		key, err = readCredentialKey(path)
	}
	if err != nil {
		return nil, fmt.Errorf("read Steam credential key: %w", err)
	}
	defer clear(key)
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func readCredentialKey(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("Steam credential key must be a regular file")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !os.SameFile(info, opened) {
		return nil, errors.New("Steam credential key changed while opening")
	}
	if runtime.GOOS != "windows" && opened.Mode().Perm()&0o077 != 0 {
		return nil, errors.New("Steam credential key must be private")
	}
	key, err := io.ReadAll(io.LimitReader(file, credentialKeyBytes+1))
	if err != nil {
		return nil, err
	}
	if len(key) != credentialKeyBytes {
		clear(key)
		return nil, errors.New("Steam credential key must contain exactly 32 bytes")
	}
	return key, nil
}

func createCredentialKey(ctx context.Context, path string) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, "steam-workshop-key-*.tmp")
	if err != nil {
		return err
	}
	temporaryPath := file.Name()
	defer func() {
		_ = file.Close()
		_ = os.Remove(temporaryPath)
	}()
	if err := securePrivatePath(ctx, temporaryPath); err != nil {
		return err
	}
	var key [credentialKeyBytes]byte
	defer clear(key[:])
	if _, err := rand.Read(key[:]); err != nil {
		return err
	}
	if _, err := file.Write(key[:]); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	// Publish a complete private key atomically without replacing a key that
	// another client may already have used to encrypt credentials.
	if err := os.Link(temporaryPath, path); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	return nil
}
