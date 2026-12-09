package gvas

import (
	"encoding/binary"
	"fmt"
	"math"
)

type Header struct {
	Magic                 int32     `json:"magic"`
	SaveGameVersion       int32     `json:"save_game_version"`
	PackageFileVersionUE4 int32     `json:"package_file_version_ue4"`
	PackageFileVersionUE5 int32     `json:"package_file_version_ue5"`
	EngineVersionMajor    uint16    `json:"engine_version_major"`
	EngineVersionMinor    uint16    `json:"engine_version_minor"`
	EngineVersionPatch    uint16    `json:"engine_version_patch"`
	EngineVersionChange   uint32    `json:"engine_version_changelist"`
	EngineVersionBranch   string    `json:"engine_version_branch"`
	CustomVersionFormat   int32     `json:"custom_version_format"`
	CustomVersions        []Version `json:"custom_versions"`
	SaveGameClassName     string    `json:"save_game_class_name"`
}

type Version struct {
	GUID    string `json:"guid"`
	Version int32  `json:"version"`
}

type File struct {
	Header     Header         `json:"header"`
	Properties map[string]any `json:"properties"`
	TrailerLen int            `json:"trailer_len"`
	Warnings   []Warning      `json:"warnings,omitempty"`
}

// Warning describes a property that could be skipped at a known byte boundary.
type Warning struct {
	Code         string `json:"code"`
	Path         string `json:"path"`
	PropertyType string `json:"property_type"`
	StructType   string `json:"struct_type,omitempty"`
	Offset       int    `json:"offset"` // start of the tag, relative to the GVAS file
	Size         uint32 `json:"size"`   // declared payload bytes
	Message      string `json:"message"`
}

func (w Warning) String() string {
	return fmt.Sprintf("GVAS %s at %q (%q, offset %d, size %d): %s",
		w.Code, w.Path, w.PropertyType, w.Offset, w.Size, w.Message)
}

type ReadOptions struct {
	// SkipProperty can discard a tagged property's payload without decoding it.
	// Paths are dot-prefixed (for example, ".worldSaveData.FoliageGridSaveDataMap").
	// Intentionally skipped properties are omitted without a warning.
	SkipProperty func(path string) bool
}

func Read(data []byte) (*File, error) {
	return ReadWithOptions(data, ReadOptions{})
}

func ReadWithOptions(data []byte, opts ReadOptions) (*File, error) {
	r := NewReader(data)
	r.state = &readState{options: opts}
	header, err := readHeader(r)
	if err != nil {
		return nil, err
	}
	props, err := r.PropertiesUntilEnd("")
	if err != nil {
		return nil, err
	}
	return &File{
		Header:     header,
		Properties: props,
		TrailerLen: r.Remaining(),
		Warnings:   r.state.warnings,
	}, nil
}

func readHeader(r *Reader) (Header, error) {
	var h Header
	magic, err := r.I32()
	if err != nil {
		return h, err
	}
	h.Magic = magic
	if h.Magic != 0x53415647 {
		return h, fmt.Errorf("invalid GVAS magic: 0x%x", uint32(h.Magic))
	}
	if h.SaveGameVersion, err = r.I32(); err != nil {
		return h, err
	}
	if h.SaveGameVersion != 3 {
		return h, fmt.Errorf("expected save game version 3, got %d", h.SaveGameVersion)
	}
	if h.PackageFileVersionUE4, err = r.I32(); err != nil {
		return h, err
	}
	if h.PackageFileVersionUE5, err = r.I32(); err != nil {
		return h, err
	}
	if h.EngineVersionMajor, err = r.U16(); err != nil {
		return h, err
	}
	if h.EngineVersionMinor, err = r.U16(); err != nil {
		return h, err
	}
	if h.EngineVersionPatch, err = r.U16(); err != nil {
		return h, err
	}
	if h.EngineVersionChange, err = r.U32(); err != nil {
		return h, err
	}
	if h.EngineVersionBranch, err = r.FString(); err != nil {
		return h, err
	}
	if h.CustomVersionFormat, err = r.I32(); err != nil {
		return h, err
	}
	if h.CustomVersionFormat != 3 {
		return h, fmt.Errorf("expected custom version format 3, got %d", h.CustomVersionFormat)
	}
	count, err := r.U32()
	if err != nil {
		return h, err
	}
	if count > 100000 {
		return h, fmt.Errorf("custom version count is unreasonable: %d", count)
	}
	if err := r.checkCount("custom version", count); err != nil {
		return h, err
	}
	h.CustomVersions = make([]Version, 0, count)
	for range count {
		guid, err := r.GUID()
		if err != nil {
			return h, err
		}
		version, err := r.I32()
		if err != nil {
			return h, err
		}
		h.CustomVersions = append(h.CustomVersions, Version{GUID: guid, Version: version})
	}
	if h.SaveGameClassName, err = r.FString(); err != nil {
		return h, err
	}
	return h, nil
}

type Reader struct {
	data       []byte
	pos        int
	baseOffset int
	depth      int
	state      *readState
}

type readState struct {
	options  ReadOptions
	warnings []Warning
}

func NewReader(data []byte) *Reader {
	return &Reader{data: data}
}

func (r *Reader) EOF() bool {
	return r.pos >= len(r.data)
}

func (r *Reader) Remaining() int {
	if r.pos >= len(r.data) {
		return 0
	}
	return len(r.data) - r.pos
}

// maxPreallocCount caps how many elements a collection reserves up front.
// Anything larger grows through append as the elements are really read, so a
// forged count cannot reserve a large slice before the data proves it.
const maxPreallocCount = 1 << 12

// checkCount rejects a collection count that cannot fit in the bytes that
// remain. Every element occupies at least one byte, so a count above the
// remaining size is certainly malformed. The comparison is done in uint64 so
// no signed conversion can overflow.
func (r *Reader) checkCount(kind string, count uint32) error {
	if uint64(count) > uint64(r.Remaining()) {
		return fmt.Errorf("%s count %d exceeds the %d bytes remaining", kind, count, r.Remaining())
	}
	return nil
}

func (r *Reader) Read(n int) ([]byte, error) {
	if n < 0 || n > r.Remaining() {
		return nil, fmt.Errorf("read past end at offset %d size %d remaining %d", r.baseOffset+r.pos, n, r.Remaining())
	}
	b := r.data[r.pos : r.pos+n]
	r.pos += n
	return b, nil
}

// payload advances the parent and returns a zero-copy reader whose reads
// cannot consume bytes from the next sibling property.
func (r *Reader) payload(size uint32) (Reader, error) {
	if uint64(size) > uint64(r.Remaining()) {
		return Reader{}, fmt.Errorf("payload size %d exceeds the %d bytes remaining", size, r.Remaining())
	}
	start := r.pos
	r.pos += int(size)
	child := *r
	child.data = r.data[start:r.pos:r.pos]
	child.pos = 0
	child.baseOffset += start
	return child, nil
}

func (r *Reader) Skip(n int) error {
	_, err := r.Read(n)
	return err
}

func (r *Reader) Byte() (byte, error) {
	b, err := r.Read(1)
	if err != nil {
		return 0, err
	}
	return b[0], nil
}

func (r *Reader) Bool() (bool, error) {
	b, err := r.Byte()
	return b != 0, err
}

func (r *Reader) I16() (int16, error) {
	b, err := r.Read(2)
	if err != nil {
		return 0, err
	}
	return int16(binary.LittleEndian.Uint16(b)), nil
}

func (r *Reader) U16() (uint16, error) {
	b, err := r.Read(2)
	if err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint16(b), nil
}

func (r *Reader) I32() (int32, error) {
	b, err := r.Read(4)
	if err != nil {
		return 0, err
	}
	return int32(binary.LittleEndian.Uint32(b)), nil
}

func (r *Reader) U32() (uint32, error) {
	b, err := r.Read(4)
	if err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint32(b), nil
}

func (r *Reader) I64() (int64, error) {
	b, err := r.Read(8)
	if err != nil {
		return 0, err
	}
	return int64(binary.LittleEndian.Uint64(b)), nil
}

func (r *Reader) U64() (uint64, error) {
	b, err := r.Read(8)
	if err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint64(b), nil
}

func (r *Reader) Float() (float64, error) {
	b, err := r.Read(4)
	if err != nil {
		return 0, err
	}
	return float64(math.Float32frombits(binary.LittleEndian.Uint32(b))), nil
}

func (r *Reader) Double() (float64, error) {
	b, err := r.Read(8)
	if err != nil {
		return 0, err
	}
	return math.Float64frombits(binary.LittleEndian.Uint64(b)), nil
}

func (r *Reader) FString() (string, error) {
	n, err := r.I32()
	if err != nil {
		return "", err
	}
	if n == 0 {
		return "", nil
	}
	if n > 0 {
		if n > 16*1024*1024 {
			return "", fmt.Errorf("ascii fstring is too large: %d", n)
		}
		b, err := r.Read(int(n))
		if err != nil {
			return "", err
		}
		if len(b) == 0 {
			return "", nil
		}
		return string(b[:len(b)-1]), nil
	}
	// Negating in int32 would overflow for math.MinInt32 and turn the guard
	// below into a no-op, so the length is widened first.
	chars := -int64(n)
	if chars > 8*1024*1024 {
		return "", fmt.Errorf("utf16 fstring is too large: %d", chars)
	}
	b, err := r.Read(int(chars) * 2)
	if err != nil {
		return "", err
	}
	if len(b) < 2 {
		return "", nil
	}
	runes := make([]rune, 0, int(chars)-1)
	for i := 0; i+1 < len(b)-2; i += 2 {
		runes = append(runes, rune(binary.LittleEndian.Uint16(b[i:i+2])))
	}
	return string(runes), nil
}

func (r *Reader) GUID() (string, error) {
	b, err := r.Read(16)
	if err != nil {
		return "", err
	}
	return formatGUID(b), nil
}

func (r *Reader) OptionalGUID() (any, error) {
	present, err := r.Byte()
	if err != nil {
		return nil, err
	}
	if present == 0 {
		return nil, nil
	}
	if present != 1 {
		return nil, fmt.Errorf("invalid optional property GUID flag: %d", present)
	}
	return r.GUID()
}

func (r *Reader) TArray(read func(*Reader) (any, error)) ([]any, error) {
	count, err := r.U32()
	if err != nil {
		return nil, err
	}
	if count > 10_000_000 {
		return nil, fmt.Errorf("array count is unreasonable: %d", count)
	}
	if err := r.checkCount("array", count); err != nil {
		return nil, err
	}
	out := make([]any, 0, min(count, maxPreallocCount))
	for range count {
		v, err := read(r)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, nil
}

func formatGUID(b []byte) string {
	if len(b) != 16 {
		return ""
	}
	return fmt.Sprintf("%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
		b[3], b[2], b[1], b[0],
		b[7], b[6],
		b[5], b[4],
		b[11], b[10],
		b[9], b[8], b[15], b[14], b[13], b[12],
	)
}
