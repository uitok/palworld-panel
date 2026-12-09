package sav

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

// MaxUncompressedLen bounds the decompressed size of a single .sav payload.
// A malformed file may declare or inflate far more than any real save needs,
// so both the header value and the actual inflate output are capped by it.
var MaxUncompressedLen = 512 << 20

// ErrUncompressedTooLarge reports a header length or inflate output above MaxUncompressedLen.
var ErrUncompressedTooLarge = errors.New("uncompressed length exceeds the configured limit")

type Info struct {
	UncompressedLen int    `json:"uncompressed_len"`
	CompressedLen   int    `json:"compressed_len"`
	Magic           string `json:"magic"`
	SaveType        byte   `json:"save_type"`
	DataOffset      int    `json:"data_offset"`
	GVASOffset      int    `json:"gvas_offset,omitempty"`
}

type IncompatibleError struct {
	Message string
}

func (e *IncompatibleError) Error() string {
	return e.Message
}

func incompatible(format string, args ...any) *IncompatibleError {
	return &IncompatibleError{Message: fmt.Sprintf(format, args...)}
}

func Inspect(data []byte) (Info, error) {
	info, _, err := parseHeader(data)
	if idx := bytes.Index(data, []byte("GVAS")); idx >= 0 {
		info.GVASOffset = idx
	}
	if err == nil && info.Magic != "PlZ" && info.Magic != "PlM" {
		err = incompatible("unsupported or invalid Palworld .sav header")
	}
	return info, err
}

func DecodeToGVAS(data []byte) ([]byte, Info, error) {
	info, payload, err := parseHeader(data)
	if err != nil {
		return nil, info, err
	}

	switch info.Magic {
	case "PlZ":
		// parseHeader already bounded the declared length. inflate applies the
		// same bound to the bytes it really produces, so a header that lies low
		// is still stopped.
		out, err := inflate(payload, info.UncompressedLen)
		if err != nil {
			return nil, info, incompatible("PlZ zlib decompression failed: %v", err)
		}
		if info.SaveType == '2' {
			if info.CompressedLen != len(out) {
				return nil, info, incompatible("PlZ2 inner compressed length mismatch: header=%d actual=%d", info.CompressedLen, len(out))
			}
			out, err = inflate(out, info.UncompressedLen)
			if err != nil {
				return nil, info, incompatible("PlZ double zlib decompression failed: %v", err)
			}
		}
		if info.UncompressedLen != len(out) {
			return nil, info, incompatible("uncompressed length mismatch: header=%d actual=%d", info.UncompressedLen, len(out))
		}
		if !bytes.HasPrefix(out, []byte("GVAS")) {
			return nil, info, incompatible("decompressed payload does not start with GVAS")
		}
		return out, info, nil
	case "PlM":
		if info.SaveType != '1' {
			return nil, info, incompatible("unsupported PlM save type %q", info.SaveType)
		}
		if info.CompressedLen != len(payload) {
			return nil, info, incompatible("PlM compressed length mismatch: header=%d actual=%d", info.CompressedLen, len(payload))
		}
		// UncompressedLen was rejected in parseHeader when it exceeds
		// MaxUncompressedLen, so this allocation is always bounded.
		out := make([]byte, info.UncompressedLen)
		if err := decompressOodle(payload, out); err != nil {
			gvasOffset := bytes.Index(data, []byte("GVAS"))
			if gvasOffset >= 0 {
				info.GVASOffset = gvasOffset
				return nil, info, incompatible("PlM Oodle decompression failed: %v; observed inline GVAS marker at offset %d", err, gvasOffset)
			}
			return nil, info, incompatible("PlM Oodle decompression failed: %v", err)
		}
		if !bytes.HasPrefix(out, []byte("GVAS")) {
			gvasOffset := bytes.Index(out, []byte("GVAS"))
			if gvasOffset >= 0 {
				info.GVASOffset = gvasOffset
				return nil, info, incompatible("PlM decompressed payload has GVAS marker at offset %d instead of start", gvasOffset)
			}
			return nil, info, incompatible("PlM decompressed payload does not start with GVAS")
		}
		return out, info, nil
	default:
		return nil, info, incompatible("unsupported save magic %q", info.Magic)
	}
}

func parseHeader(data []byte) (Info, []byte, error) {
	var info Info
	if len(data) < 12 {
		return info, nil, incompatible("file is too small for a Palworld .sav header")
	}
	info.UncompressedLen = int(binary.LittleEndian.Uint32(data[0:4]))
	info.CompressedLen = int(binary.LittleEndian.Uint32(data[4:8]))
	info.Magic = string(data[8:11])
	info.SaveType = data[11]
	info.DataOffset = 12

	if info.Magic == "CNK" {
		if len(data) < 24 {
			return info, nil, incompatible("CNK wrapped save is too small")
		}
		info.UncompressedLen = int(binary.LittleEndian.Uint32(data[12:16]))
		info.CompressedLen = int(binary.LittleEndian.Uint32(data[16:20]))
		info.Magic = string(data[20:23])
		info.SaveType = data[23]
		info.DataOffset = 24
	}

	// Only the formats that are decompressed are bounded, so an unrelated file
	// keeps reporting an unrecognized header rather than a length problem.
	if info.Magic == "PlZ" || info.Magic == "PlM" {
		if err := checkUncompressedLen(info.UncompressedLen); err != nil {
			return info, nil, err
		}
	}

	if info.Magic == "PlZ" {
		if info.SaveType != '1' && info.SaveType != '2' {
			return info, nil, incompatible("unsupported PlZ save type %q", info.SaveType)
		}
		if info.SaveType == '1' && info.CompressedLen != len(data)-info.DataOffset {
			return info, nil, incompatible("compressed length mismatch: header=%d actual=%d", info.CompressedLen, len(data)-info.DataOffset)
		}
	}

	return info, data[info.DataOffset:], nil
}

// checkUncompressedLen rejects a declared length that is negative, which only
// happens when a uint32 overflows int on a 32-bit build, or above the limit.
func checkUncompressedLen(length int) error {
	if length < 0 || length > MaxUncompressedLen {
		return incompatible("declared uncompressed length %d exceeds the limit of %d bytes", length, MaxUncompressedLen)
	}
	return nil
}

// inflateCapacityLimit caps how much the header's declared size may reserve up
// front. A tiny hostile file can claim any length up to MaxUncompressedLen, so
// the reservation stays small and growth follows the bytes actually produced.
const inflateCapacityLimit = 1 << 20

// inflate decompresses a zlib stream while never holding more than
// MaxUncompressedLen bytes. expected is the header's declared size and only
// seeds the initial capacity, bounded by inflateCapacityLimit, so a lying
// header cannot raise the real bound. Reading proceeds in fixed chunks so a
// small compressed bomb cannot trigger a huge allocation before the limit is
// checked.
func inflate(data []byte, expected int) ([]byte, error) {
	r, err := zlib.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer r.Close()

	limit := MaxUncompressedLen
	out := make([]byte, 0, min(max(expected, 0), inflateCapacityLimit))
	buf := make([]byte, 64<<10)
	for {
		n, err := r.Read(buf)
		if n > 0 {
			if len(out)+n > limit {
				return nil, fmt.Errorf("%w: zlib output exceeds %d bytes", ErrUncompressedTooLarge, limit)
			}
			out = append(out, buf[:n]...)
		}
		if err == io.EOF {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
	}
}
