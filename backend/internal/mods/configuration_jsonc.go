package mods

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxVisualFields = 160
	maxVisualDepth  = 64
)

const utf8BOM = "\xef\xbb\xbf"

type configValueSpan struct {
	start, end int
}

// ConfigurationPreviewField adds half-open UTF-16 offsets for browser string
// slicing. The offsets address only the value in the supplied draft.
type ConfigurationPreviewField struct {
	ConfigurationField
	Start int `json:"start"`
	End   int `json:"end"`
}

// PreviewConfigurationFields parses an unsaved draft without accessing a file.
func PreviewConfigurationFields(format, draft string) ([]ConfigurationPreviewField, error) {
	extension := "." + strings.TrimPrefix(strings.ToLower(format), ".")
	if !editableConfigExtensions[extension] {
		return nil, configFailure("configuration_file_forbidden", fmt.Errorf("unsupported configuration format"))
	}
	if int64(len(draft)) > MaxConfigFileBytes {
		return nil, configFailure("configuration_file_too_large", fmt.Errorf("configuration file exceeds 1 MiB"))
	}
	content := []byte(draft)
	if err := validateTextContent(extension, content); err != nil {
		return nil, err
	}

	fields := configFields(extension, content)
	sort.Slice(fields, func(i, j int) bool { return fields[i].span.start < fields[j].span.start })
	result := make([]ConfigurationPreviewField, 0, len(fields))
	byteOffset, utf16Offset := 0, 0
	for _, field := range fields {
		start, end := field.span.start, field.span.end
		if start < byteOffset || end < start || end > len(draft) {
			continue
		}
		utf16Offset += utf16Size(draft[byteOffset:start])
		item := ConfigurationPreviewField{ConfigurationField: field, Start: utf16Offset}
		utf16Offset += utf16Size(draft[start:end])
		item.End = utf16Offset
		byteOffset = end
		result = append(result, item)
	}
	return result, nil
}

func utf16Size(text string) int {
	size := 0
	for _, char := range text {
		size++
		if char >= 0x10000 {
			size++
		}
	}
	return size
}

func newConfigField(path, kind string, value any, start, end int, description string) ConfigurationField {
	return decorateConfigurationField(ConfigurationField{
		Path: path, Type: kind, Value: value, Description: description,
		span: configValueSpan{start: start, end: end},
	})
}

func configKeyPath(parent, key string) string {
	if key == "" || strings.ContainsAny(key, ".[]") {
		return parent + "[" + strconv.Quote(key) + "]"
	}
	if parent == "" {
		return key
	}
	return parent + "." + key
}

func configIndexPath(parent string, index int) string {
	return parent + "[" + strconv.Itoa(index) + "]"
}

func configNumber(number json.Number, integer bool) (any, string) {
	kind := "number"
	if integer {
		kind = "integer"
	}
	// JSON numbers outside the browser's exact integer range remain editable
	// as decimal text. Untouched values are never round-tripped through JSON.
	if integer {
		value, err := number.Int64()
		if err != nil || value > (1<<53)-1 || value < -((1<<53)-1) {
			return number.String(), kind
		}
	} else if _, err := number.Float64(); err != nil {
		return number.String(), kind
	}
	return number, kind
}

type configComment struct {
	lineStart int
	text      string
}

// jsoncSource replaces comments and trailing commas with spaces, with every
// other byte kept in place. The resulting strict JSON can be validated by the
// standard library and its input offsets also address the original source.
func jsoncSource(content []byte, collectComments bool) ([]byte, map[int]configComment, error) {
	clean := bytes.Clone(content)
	var comments map[int]configComment
	if collectComments {
		comments = make(map[int]configComment)
	}
	at := 0
	if bytes.HasPrefix(clean, []byte(utf8BOM)) {
		for i := range len(utf8BOM) {
			clean[i] = ' '
		}
		at = len(utf8BOM)
	}
	lineStart, lineHasText := 0, false
	for at < len(clean) {
		switch clean[at] {
		case '\n':
			at++
			lineStart, lineHasText = at, false
		case '"':
			at = endJSONString(clean, at)
			lineHasText = true
		case '/':
			if at+1 >= len(clean) {
				at++
				continue
			}
			start, end := at, at+2
			marker := clean[at+1]
			switch marker {
			case '/':
				for end < len(clean) && clean[end] != '\r' && clean[end] != '\n' {
					end++
				}
			case '*':
				closeAt := bytes.Index(clean[end:], []byte("*/"))
				if closeAt < 0 {
					return nil, nil, fmt.Errorf("unterminated block comment at byte %d", at+1)
				}
				end += closeAt + 2
			default:
				at++
				lineHasText = true
				continue
			}
			if collectComments && !lineHasText {
				lineEnd := end
				for lineEnd < len(content) && content[lineEnd] != '\n' && jsonSpace(content[lineEnd]) {
					lineEnd++
				}
				if lineEnd == len(content) || content[lineEnd] == '\n' {
					var text string
					if marker == '/' {
						text = strings.TrimSpace(string(content[start+2 : end]))
					} else {
						lines := strings.Split(string(content[start+2:end-2]), "\n")
						for i, line := range lines {
							lines[i] = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "*"))
						}
						text = strings.TrimSpace(strings.Join(lines, "\n"))
					}
					comments[lineEnd] = configComment{lineStart: lineStart, text: text}
				}
			}
			for i := start; i < end; i++ {
				if clean[i] == '\n' {
					lineStart = i + 1
				} else if clean[i] != '\r' {
					clean[i] = ' '
				}
			}
			at = end
			lineHasText = true
		default:
			lineHasText = lineHasText || !jsonSpace(clean[at])
			at++
		}
	}

	var previous byte
	for at = 0; at < len(clean); {
		char := clean[at]
		if char == '"' {
			at = endJSONString(clean, at)
			previous = '"'
			continue
		}
		if char == ',' && previous != 0 && previous != '{' && previous != '[' && previous != ':' && previous != ',' {
			next := at + 1
			for next < len(clean) && jsonSpace(clean[next]) {
				next++
			}
			if next < len(clean) && (clean[next] == ']' || clean[next] == '}') {
				clean[at] = ' '
			}
		}
		if !jsonSpace(char) {
			previous = char
		}
		at++
	}
	return clean, comments, nil
}

func endJSONString(content []byte, start int) int {
	for at := start + 1; at < len(content); at++ {
		switch content[at] {
		case '"':
			return at + 1
		case '\\':
			at++
		}
	}
	return len(content)
}

func jsonSpace(b byte) bool {
	return b == ' ' || b == '\t' || b == '\r' || b == '\n'
}

func validateJSONC(content []byte) error {
	clean, _, err := jsoncSource(content, false)
	if err != nil {
		return err
	}
	if !json.Valid(clean) {
		return fmt.Errorf("invalid JSONC")
	}
	return nil
}

func jsonConfigFields(content []byte, commented bool) []ConfigurationField {
	clean := content
	var comments map[int]configComment
	if commented {
		var err error
		clean, comments, err = jsoncSource(content, true)
		if err != nil {
			return nil
		}
	}
	if !json.Valid(clean) {
		return nil
	}
	decoder := json.NewDecoder(bytes.NewReader(clean))
	decoder.UseNumber()
	var source string
	if len(comments) > 0 {
		source = string(content)
	}
	token := func() (json.Token, int) {
		start := int(decoder.InputOffset())
		for start < len(clean) && (jsonSpace(clean[start]) || clean[start] == ',' || clean[start] == ':') {
			start++
		}
		value, _ := decoder.Token() // The input passed json.Valid above.
		return value, start
	}
	var fields []ConfigurationField
	var visit func(string, string, int)
	visit = func(path, description string, depth int) {
		if depth > maxVisualDepth || len(fields) >= maxVisualFields {
			var unread json.RawMessage
			_ = decoder.Decode(&unread)
			return
		}
		value, start := token()
		switch value := value.(type) {
		case json.Delim:
			switch value {
			case '{':
				for decoder.More() {
					key, keyStart := token()
					var hint string
					if source != "" {
						hint = adjacentConfigComments(source, keyStart, func(end int) (configComment, bool) {
							comment, ok := comments[end]
							return comment, ok
						})
					}
					visit(configKeyPath(path, key.(string)), hint, depth+1)
				}
			case '[':
				for index := 0; decoder.More(); index++ {
					visit(configIndexPath(path, index), "", depth+1)
				}
			}
			_, _ = decoder.Token()
		case json.Number:
			number, kind := configNumber(value, !strings.ContainsAny(value.String(), ".eE"))
			fields = append(fields, newConfigField(path, kind, number, start, int(decoder.InputOffset()), description))
		case string:
			fields = append(fields, newConfigField(path, "string", value, start, int(decoder.InputOffset()), description))
		case bool:
			fields = append(fields, newConfigField(path, "boolean", value, start, int(decoder.InputOffset()), description))
		}
	}
	visit("", "", 0)
	sort.SliceStable(fields, func(i, j int) bool { return fields[i].Path < fields[j].Path })
	return fields
}

func adjacentConfigComments(source string, keyStart int, commentAt func(int) (configComment, bool)) string {
	lineStart := keyStart
	for lineStart > 0 && source[lineStart-1] != '\n' {
		char, size := utf8.DecodeLastRuneInString(source[:lineStart])
		if !unicode.IsSpace(char) {
			return ""
		}
		lineStart -= size
	}
	var lines []string
	for lineStart > 0 {
		comment, ok := commentAt(lineStart - 1)
		if !ok {
			break
		}
		lines = append(lines, comment.text)
		lineStart = comment.lineStart
	}
	for left, right := 0, len(lines)-1; left < right; left, right = left+1, right-1 {
		lines[left], lines[right] = lines[right], lines[left]
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func leadingConfigComments(source string, keyStart int, markers ...string) string {
	return adjacentConfigComments(source, keyStart, func(end int) (configComment, bool) {
		start := strings.LastIndexByte(source[:end], '\n') + 1
		line := strings.TrimSpace(strings.TrimPrefix(source[start:end], utf8BOM))
		for _, marker := range markers {
			if text, ok := strings.CutPrefix(line, marker); ok {
				return configComment{lineStart: start, text: strings.TrimSpace(text)}, true
			}
		}
		return configComment{}, false
	})
}

func configRuneColumn(line string, column int) (int, bool) {
	offset := 0
	for i := 1; i < column; i++ {
		if offset >= len(line) || line[offset] == '\n' {
			return 0, false
		}
		_, size := utf8.DecodeRuneInString(line[offset:])
		offset += size
	}
	return offset, true
}
