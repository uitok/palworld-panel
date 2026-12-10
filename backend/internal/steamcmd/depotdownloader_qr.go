package steamcmd

import (
	"regexp"
	"strings"
)

var (
	depotChallengePattern = regexp.MustCompile(`^https://s\.team/q/[A-Za-z0-9/_-]{1,89}$`)
	depotLoggedOnCellID   = regexp.MustCompile(`^using steam3 suggested cellid: [0-9]+$`)
)

// DepotDownloader 3.4 emits QRCoder's level-L terminal matrix. Support both
// that format and a raw challenge URL from an offline build.
type depotQRParser struct {
	challenge func(string)
	rows      [][]bool
	drawing   bool
	signedIn  bool
	failure   error
}

func (p *depotQRParser) line(line string) {
	lower := strings.ToLower(strings.TrimSpace(line))
	if failure := steamServiceFailure(lower); failure != nil {
		p.failure = failure
	}
	// The probe can exit after logon without receiving the separate license list.
	if depotLoggedOnCellID.MatchString(lower) ||
		(strings.HasPrefix(lower, "got ") && strings.HasSuffix(lower, " licenses for account!")) {
		p.signedIn = true
	}
	for _, word := range strings.Fields(line) {
		if challenge := strings.Trim(word, `"'()<[]>`); depotChallengePattern.MatchString(challenge) {
			p.challenge(challenge)
			return
		}
	}
	if lower == "use the steam mobile app to sign in with this qr code:" {
		p.drawing, p.rows = true, nil
		return
	}
	if !p.drawing {
		return
	}
	row := depotTerminalRow(line)
	if len(row) < 29 || len(row) > 45 || (len(row)-29)%4 != 0 || (len(p.rows) != 0 && len(p.rows[0]) != len(row)) {
		p.drawing, p.rows = false, nil
		return
	}
	p.rows = append(p.rows, row)
	if len(p.rows) == len(row) {
		if challenge := decodeDepotQR(p.rows); challenge != "" {
			p.challenge(challenge)
		}
		p.drawing, p.rows = false, nil
	}
}

func depotTerminalRow(line string) []bool {
	var row []bool
	for len(line) > 0 {
		switch {
		case strings.HasPrefix(line, "  "):
			row, line = append(row, false), line[2:]
		case strings.HasPrefix(line, "██"):
			row, line = append(row, true), line[len("██"):]
		case strings.HasPrefix(line, "??"), strings.HasPrefix(line, "\xdb\xdb"):
			// Windows consoles can use an OEM code page or replace U+2588.
			row, line = append(row, true), line[2:]
		case strings.HasPrefix(line, "\xa8\x80\xa8\x80"), strings.HasPrefix(line, "\xa2\x62\xa2\x62"), strings.HasPrefix(line, "\xa6\x88\xa6\x88"):
			row, line = append(row, true), line[4:]
		default:
			return nil
		}
	}
	return row
}

func decodeDepotQR(rows [][]bool) string {
	const quietZone = 4
	size := len(rows) - 2*quietZone
	module := func(x, y int) bool { return rows[y+quietZone][x+quietZone] }
	format := 0
	for i := 0; i < 15; i++ {
		var x, y int
		switch {
		case i < 6:
			x, y = 8, i
		case i < 8:
			x, y = 8, i+1
		case i == 8:
			x, y = 7, 8
		default:
			x, y = 14-i, 8
		}
		if module(x, y) {
			format |= 1 << i
		}
	}
	mask := 0
	for ; mask < 8; mask++ {
		levelL := 8 | mask
		remainder := levelL
		for i := 0; i < 10; i++ {
			remainder = remainder<<1 ^ (remainder>>9)*0x537
		}
		if (levelL<<10|remainder)^0x5412 == format {
			break
		}
	}
	if mask == 8 {
		return ""
	}
	var bits []bool
	up := true
	for right := size - 1; right > 0; right -= 2 {
		if right == 6 {
			right--
		}
		for step := 0; step < size; step++ {
			y := step
			if up {
				y = size - 1 - step
			}
			for x := right; x >= right-1; x-- {
				if depotQRFunction(size, x, y) {
					continue
				}
				bits = append(bits, module(x, y) != depotQRMask(mask, x, y))
			}
		}
		up = !up
	}
	read := func(n int) int {
		value := 0
		for _, bit := range bits[:n] {
			value <<= 1
			if bit {
				value++
			}
		}
		bits = bits[n:]
		return value
	}
	if len(bits) < 12 || read(4) != 4 { // byte mode
		return ""
	}
	n := read(8)
	if n*8 > len(bits) {
		return ""
	}
	url := make([]byte, n)
	for i := range url {
		url[i] = byte(read(8))
	}
	if !depotChallengePattern.Match(url) {
		return ""
	}
	return string(url)
}

func depotQRFunction(size, x, y int) bool {
	if x == 6 || y == 6 || (x < 9 && y < 9) || (x >= size-8 && y < 9) || (x < 9 && y >= size-8) {
		return true
	}
	return size > 21 && x >= size-9 && x <= size-5 && y >= size-9 && y <= size-5
}

func depotQRMask(mask, x, y int) bool {
	switch mask {
	case 0:
		return (x+y)%2 == 0
	case 1:
		return y%2 == 0
	case 2:
		return x%3 == 0
	case 3:
		return (x+y)%3 == 0
	case 4:
		return (x/3+y/2)%2 == 0
	case 5:
		return x*y%2+x*y%3 == 0
	case 6:
		return (x*y%2+x*y%3)%2 == 0
	default:
		return ((x+y)%2+x*y%3)%2 == 0
	}
}
