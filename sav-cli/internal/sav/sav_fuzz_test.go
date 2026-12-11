package sav

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"testing"
)

func FuzzDecodeToGVAS(f *testing.F) {
	const maxInput = 64 << 10
	const maxOutput = 256 << 10

	// Limit both inflate passes and the PlM allocation across the fuzz run.
	originalLimit := MaxUncompressedLen
	MaxUncompressedLen = maxOutput
	f.Cleanup(func() { MaxUncompressedLen = originalLimit })

	gvas := []byte("GVAS synthetic save payload")
	compressed := compressFuzzSAV(f, gvas)
	plz1 := fuzzSAVContainer("PlZ1", uint32(len(gvas)), uint32(len(compressed)), compressed)
	plz2 := fuzzSAVContainer("PlZ2", uint32(len(gvas)), uint32(len(compressed)), compressFuzzSAV(f, compressed))
	wrapped := append(fuzzSAVContainer("CNK1", 0, 0, nil), plz2...)
	for _, seed := range [][]byte{plz1, plz2, wrapped} {
		got, info, err := DecodeToGVAS(seed)
		if err != nil || !bytes.Equal(got, gvas) {
			f.Fatalf("valid seed (%+v) failed to decode: %v", info, err)
		}
		f.Add(seed)
	}

	f.Add([]byte{})
	f.Add(plz1[:11])
	f.Add(wrapped[:23])
	f.Add(fuzzSAVContainer("BAD1", 0, 0, nil))
	f.Add(fuzzSAVContainer("PlZ9", 0, 0, nil))
	f.Add(fuzzSAVContainer("PlZ1", uint32(len(gvas)), 0, compressed))
	truncated := compressed[:len(compressed)-1]
	f.Add(fuzzSAVContainer("PlZ1", uint32(len(gvas)), uint32(len(truncated)), truncated))
	f.Add(fuzzSAVContainer("PlZ1", ^uint32(0), 0, nil))
	f.Add(fuzzSAVContainer("PlM1", ^uint32(0), 0, nil))
	oversized := compressFuzzSAV(f, make([]byte, maxOutput+1))
	f.Add(fuzzSAVContainer("PlZ1", 4, uint32(len(oversized)), oversized))

	f.Fuzz(func(t *testing.T, data []byte) {
		if len(data) > maxInput {
			t.Skip()
		}
		if OodleAvailable() {
			info, _, err := parseHeader(data)
			if err == nil && info.Magic == "PlM" {
				// The optional native Oodle backend is outside this Go fuzz target.
				t.Skip()
			}
		}
		out, info, err := DecodeToGVAS(data)
		if err != nil {
			if out != nil {
				t.Fatalf("failed decode returned %d bytes: %v", len(out), err)
			}
			return
		}
		if len(out) > maxOutput || len(out) != info.UncompressedLen || !bytes.HasPrefix(out, []byte("GVAS")) {
			t.Fatalf("invalid successful decode: output length=%d, info=%+v", len(out), info)
		}
	})
}

func compressFuzzSAV(f *testing.F, data []byte) []byte {
	f.Helper()
	var compressed bytes.Buffer
	writer := zlib.NewWriter(&compressed)
	if _, err := writer.Write(data); err != nil {
		f.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		f.Fatal(err)
	}
	return compressed.Bytes()
}

func fuzzSAVContainer(tag string, uncompressedLen, compressedLen uint32, payload []byte) []byte {
	data := make([]byte, 12+len(payload))
	binary.LittleEndian.PutUint32(data[0:4], uncompressedLen)
	binary.LittleEndian.PutUint32(data[4:8], compressedLen)
	copy(data[8:12], tag)
	copy(data[12:], payload)
	return data
}
