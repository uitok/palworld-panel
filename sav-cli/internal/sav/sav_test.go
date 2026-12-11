package sav

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"strings"
	"testing"
)

func TestDecodePlZ1(t *testing.T) {
	gvas := append([]byte("GVAS"), bytes.Repeat([]byte{1}, 32)...)
	var compressed bytes.Buffer
	zw := zlib.NewWriter(&compressed)
	if _, err := zw.Write(gvas); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	header := make([]byte, 12)
	binary.LittleEndian.PutUint32(header[0:4], uint32(len(gvas)))
	binary.LittleEndian.PutUint32(header[4:8], uint32(compressed.Len()))
	copy(header[8:11], []byte("PlZ"))
	header[11] = '1'

	got, info, err := DecodeToGVAS(append(header, compressed.Bytes()...))
	if err != nil {
		t.Fatal(err)
	}
	if info.Magic != "PlZ" || info.SaveType != '1' {
		t.Fatalf("unexpected info: %+v", info)
	}
	if !bytes.Equal(got, gvas) {
		t.Fatalf("decoded payload mismatch")
	}
}

func TestDecodePlMReturnsIncompatible(t *testing.T) {
	data := make([]byte, 24)
	binary.LittleEndian.PutUint32(data[0:4], 100)
	binary.LittleEndian.PutUint32(data[4:8], 12)
	copy(data[8:12], []byte("PlM1"))
	copy(data[20:24], []byte("GVAS"))
	_, _, err := DecodeToGVAS(data)
	var incompatible *IncompatibleError
	if !errors.As(err, &incompatible) {
		t.Fatalf("expected IncompatibleError, got %T %v", err, err)
	}
}

func TestDecodePlMRejectsOversizedDeclaredLength(t *testing.T) {
	// A few kilobytes of input must not be able to reserve gigabytes. The
	// header is otherwise self-consistent so only the length check can reject it.
	payload := make([]byte, 4096)
	data := make([]byte, 12, 12+len(payload))
	binary.LittleEndian.PutUint32(data[0:4], 0xFFFFFFFF)
	binary.LittleEndian.PutUint32(data[4:8], uint32(len(payload)))
	copy(data[8:12], []byte("PlM1"))
	data = append(data, payload...)

	out, _, err := DecodeToGVAS(data)
	if out != nil {
		t.Fatalf("expected no output for an oversized header, got %d bytes", len(out))
	}
	var incompatible *IncompatibleError
	if !errors.As(err, &incompatible) {
		t.Fatalf("expected IncompatibleError, got %T %v", err, err)
	}
	if !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("error should say the length exceeds the limit: %v", err)
	}
}

func TestDecodePlMRejectsNegativeDeclaredLength(t *testing.T) {
	// A negative length only arises on 32-bit builds, where the uint32 header
	// value overflows int. checkUncompressedLen must reject it directly.
	if err := checkUncompressedLen(-1); err == nil {
		t.Fatal("expected a negative declared length to be rejected")
	} else if !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("error should say the length exceeds the limit: %v", err)
	}
}

func TestDecodePlZRejectsZlibBomb(t *testing.T) {
	restore := MaxUncompressedLen
	MaxUncompressedLen = 1 << 20
	defer func() { MaxUncompressedLen = restore }()

	// The stream really inflates to 4 MiB from a few kilobytes.
	var compressed bytes.Buffer
	zw := zlib.NewWriter(&compressed)
	if _, err := zw.Write(bytes.Repeat([]byte{7}, 4<<20)); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if compressed.Len() >= 64<<10 {
		t.Fatalf("test input is not a bomb: %d compressed bytes", compressed.Len())
	}

	// The header claims a small, legal payload, so it passes the header check
	// and only the bounded inflate can detect the bomb.
	header := make([]byte, 12)
	binary.LittleEndian.PutUint32(header[0:4], 4096)
	binary.LittleEndian.PutUint32(header[4:8], uint32(compressed.Len()))
	copy(header[8:11], []byte("PlZ"))
	header[11] = '1'

	out, _, err := DecodeToGVAS(append(header, compressed.Bytes()...))
	if out != nil {
		t.Fatalf("expected no output for a zlib bomb, got %d bytes", len(out))
	}
	var incompatible *IncompatibleError
	if !errors.As(err, &incompatible) {
		t.Fatalf("expected IncompatibleError, got %T %v", err, err)
	}
	if !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("error should report output that exceeds the limit: %v", err)
	}
}

func TestDecodePlZRejectsOversizedDeclaredLength(t *testing.T) {
	// The header alone is enough to reject this before any decompression.
	data := make([]byte, 12)
	binary.LittleEndian.PutUint32(data[0:4], 0xFFFFFFFF)
	binary.LittleEndian.PutUint32(data[4:8], 0)
	copy(data[8:11], []byte("PlZ"))
	data[11] = '1'

	out, _, err := DecodeToGVAS(data)
	if out != nil {
		t.Fatalf("expected no output for an oversized header, got %d bytes", len(out))
	}
	var incompatible *IncompatibleError
	if !errors.As(err, &incompatible) || !strings.Contains(err.Error(), "exceeds") {
		t.Fatalf("expected an IncompatibleError about exceeding the limit, got %T %v", err, err)
	}
}

func TestInflateStopsAtLimitWithoutTrustingHeader(t *testing.T) {
	restore := MaxUncompressedLen
	MaxUncompressedLen = 64 << 10
	defer func() { MaxUncompressedLen = restore }()

	gvas := append([]byte("GVAS"), bytes.Repeat([]byte{1}, 256<<10)...)
	var compressed bytes.Buffer
	zw := zlib.NewWriter(&compressed)
	if _, err := zw.Write(gvas); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	// A header that claims a tiny payload must not lower or raise the bound.
	if _, err := inflate(compressed.Bytes(), 16); !errors.Is(err, ErrUncompressedTooLarge) {
		t.Fatalf("expected ErrUncompressedTooLarge, got %v", err)
	}

	// Output exactly at the limit is accepted.
	exact := append([]byte("GVAS"), bytes.Repeat([]byte{1}, (64<<10)-4)...)
	var exactCompressed bytes.Buffer
	zw = zlib.NewWriter(&exactCompressed)
	if _, err := zw.Write(exact); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	got, err := inflate(exactCompressed.Bytes(), len(exact))
	if err != nil {
		t.Fatalf("output at the limit should be accepted: %v", err)
	}
	if !bytes.Equal(got, exact) {
		t.Fatalf("payload at the limit decoded incorrectly: %d bytes", len(got))
	}
}

func TestInspectKeepsUnrecognizedHeaderError(t *testing.T) {
	// A file that is not a Palworld container must keep reporting an
	// unrecognized header even when its first bytes look like a huge length.
	data := append([]byte("GVAS"), bytes.Repeat([]byte{0x00, 0xff, 0x81, 0x10}, 256)...)
	_, err := Inspect(data)
	if err == nil || !strings.Contains(err.Error(), "unsupported or invalid Palworld .sav header") {
		t.Fatalf("unexpected inspect error: %v", err)
	}
}
