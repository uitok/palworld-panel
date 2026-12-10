package steamcmd

import (
	"bytes"
	"compress/flate"
	"crypto/rand"
	"crypto/sha1"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"google.golang.org/protobuf/encoding/protowire"
)

const maxDepotCache = 1 << 20
const qrDepotAuthMethod = "qr_depotdownloader"

type depotCredentials struct {
	AuthMethod     string    `json:"auth_method"`
	AccountName    string    `json:"account_name"`
	LastVerifiedAt time.Time `json:"last_verified_at"`
	Cache          []byte    `json:"cache"`
}

func (d *DepotDownloader) sessionDir() string {
	return filepath.Join(d.files.cfg.DataDir, "steam-qr-session")
}

func (d *DepotDownloader) sessionFile() string {
	return filepath.Join(d.sessionDir(), "authorization.json")
}

func (d *DepotDownloader) readDepotCredentials() (depotCredentials, error) {
	var record depotCredentials
	path := d.sessionFile()
	if err := d.files.cfg.ValidateRuntimePath(path); err != nil {
		return record, err
	}
	payload, err := readDepotFile(path, maxDepotCache*2)
	if err != nil {
		return record, err
	}
	if err := json.Unmarshal(payload, &record); err != nil {
		return record, errors.New("invalid DepotDownloader authorization record")
	}
	if record.AuthMethod != qrDepotAuthMethod || record.LastVerifiedAt.IsZero() ||
		len(record.Cache) == 0 || len(record.Cache) > maxDepotCache || ValidateAccountName(record.AccountName) != nil {
		return record, errors.New("invalid DepotDownloader authorization record")
	}
	return record, nil
}

func (d *DepotDownloader) saveDepotCredentials(account string, cache []byte) error {
	if err := d.files.cfg.ValidateRuntimePath(d.sessionFile()); err != nil {
		return err
	}
	file, err := os.CreateTemp(d.sessionDir(), ".authorization-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	record := depotCredentials{qrDepotAuthMethod, account, time.Now().UTC(), cache}
	if err := json.NewEncoder(file).Encode(record); err != nil {
		_ = file.Close()
		return err
	}
	if err := file.Sync(); err != nil {
		_ = file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), d.sessionFile())
}

func readDepotFile(path string, limit int) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > int64(limit) {
		return nil, errors.New("invalid DepotDownloader cache file")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	payload, err := io.ReadAll(io.LimitReader(file, int64(limit)+1))
	if err == nil && len(payload) > limit {
		err = errors.New("DepotDownloader cache exceeds size limit")
	}
	return payload, err
}

// DepotDownloader 3.4 writes a deflated protobuf account.config and may
// omit the account name from stdout. LoginTokens is map field 4. Read the key
// of its single entry and leave the token opaque.
func depotCacheAccount(cache []byte) (string, error) {
	reader := flate.NewReader(bytes.NewReader(cache))
	defer reader.Close()
	payload, err := io.ReadAll(io.LimitReader(reader, maxDepotCache+1))
	if err != nil || len(payload) > maxDepotCache {
		return "", errors.New("invalid DepotDownloader account cache")
	}
	var account string
	for len(payload) > 0 {
		number, typ, n := protowire.ConsumeTag(payload)
		if n < 0 {
			return "", errors.New("invalid DepotDownloader account cache tag")
		}
		payload = payload[n:]
		if number != 4 || typ != protowire.BytesType {
			n = protowire.ConsumeFieldValue(number, typ, payload)
		} else {
			var entry []byte
			entry, n = protowire.ConsumeBytes(payload)
			if n >= 0 {
				key, token := depotTokenMapPair(entry)
				if account != "" || !token || ValidateAccountName(key) != nil {
					return "", errors.New("invalid DepotDownloader account cache entry")
				}
				account = key
			}
		}
		if n < 0 {
			return "", errors.New("invalid DepotDownloader account cache field")
		}
		payload = payload[n:]
	}
	if account == "" {
		return "", errors.New("no saved DepotDownloader sign-in")
	}
	return account, nil
}

func depotTokenMapPair(entry []byte) (key string, token bool) {
	for len(entry) > 0 {
		number, typ, n := protowire.ConsumeTag(entry)
		if n < 0 || typ != protowire.BytesType {
			return "", false
		}
		data, m := protowire.ConsumeBytes(entry[n:])
		if m < 0 {
			return "", false
		}
		switch number {
		case 1:
			key = string(data)
		case 2:
			token = len(data) != 0
		}
		entry = entry[n+m:]
	}
	return key, token
}

// .NET names a default IsolatedStorageFile store using the URI of the
// unsigned single-file executable. SHA-1 here is the runtime's directory
// naming convention. Release integrity is verified separately with SHA-256.
func depotStoreIdentity(uri string) string {
	name := strings.ToUpper(uri)
	prefixed := binary.AppendUvarint(nil, uint64(len(name)))
	digest := sha1.Sum(append(prefixed, name...))
	const alphabet = "abcdefghijklmnopqrstuvwxyz012345"
	out := []byte("Url.")
	for i := 0; i < len(digest); i += 5 {
		a, b, c, d, e := digest[i], digest[i+1], digest[i+2], digest[i+3], digest[i+4]
		out = append(out, alphabet[a&31], alphabet[b&31], alphabet[c&31], alphabet[d&31], alphabet[e&31],
			alphabet[a>>5|(d&0x60)>>2], alphabet[b>>5|(e&0x60)>>2], alphabet[c>>5|(d&0x80)>>4|(e&0x80)>>3])
	}
	return string(out)
}

func depotFileURI(binaryPath string) string {
	path := strings.NewReplacer("%", "%25", "#", "%23", "?", "%3F").Replace(filepath.ToSlash(binaryPath))
	if runtime.GOOS == "windows" && !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	if strings.HasPrefix(path, "//") && runtime.GOOS == "windows" {
		return "file:" + path
	}
	return "file://" + path
}

func createDepotStore(root, uri string) (string, error) {
	scope, err := depotStoreScope(root, uri)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(scope, 0o700); err != nil {
		return "", err
	}
	if err := validateDepotStorePath(root, scope); err != nil {
		return "", err
	}
	return filepath.Join(scope, "account.config"), nil
}

func depotStoreScope(root, uri string) (string, error) {
	pair, err := findDepotStorePair(root)
	if err != nil {
		return "", err
	}
	if pair == "" {
		var random [12]byte
		if _, err := rand.Read(random[:]); err != nil {
			return "", err
		}
		n := hex.EncodeToString(random[:])
		pair = filepath.Join(root, n[:8]+"."+n[8:11], n[11:19]+"."+n[19:22])
	}
	return filepath.Join(pair, depotStoreIdentity(uri), "AssemFiles"), nil
}

func findDepotStorePair(root string) (string, error) {
	dirs, err := depotStoreDirs(root)
	if err != nil {
		return "", err
	}
	for _, dir := range dirs {
		subs, err := depotStoreDirs(filepath.Join(root, dir))
		if err != nil {
			return "", err
		}
		if len(subs) > 0 {
			return filepath.Join(root, dir, subs[0]), nil
		}
	}
	return "", nil
}

func depotStoreDirs(root string) ([]string, error) {
	// Readdir uses filesystem enumeration order, as does Directory.GetDirectories.
	file, err := os.Open(root)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	entries, err := file.Readdir(-1)
	if err != nil {
		return nil, err
	}
	var names []string
	for _, info := range entries {
		if info.IsDir() && len(info.Name()) == 12 {
			names = append(names, info.Name())
		}
	}
	return names, nil
}

func validateDepotStorePath(root, scope string) error {
	resolvedRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return err
	}
	resolvedScope, err := filepath.EvalSymlinks(scope)
	if err != nil {
		return err
	}
	relative, err := filepath.Rel(resolvedRoot, resolvedScope)
	expected, _ := filepath.Rel(root, scope)
	if err != nil || relative != expected {
		return errors.New("invalid DepotDownloader isolated-storage path")
	}
	return nil
}
