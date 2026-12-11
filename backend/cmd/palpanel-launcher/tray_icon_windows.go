//go:build windows

package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"math"
	"unsafe"
)

const (
	idiApplication = 32512
	iconFormatVer  = 0x00030000
)

func loadTrayIcon() (uintptr, bool) {
	if pngBytes, err := renderPalPanelIconPNG(32); err == nil && len(pngBytes) > 0 {
		hicon, _, _ := createIconFromResourceExProc.Call(
			uintptr(unsafe.Pointer(&pngBytes[0])),
			uintptr(len(pngBytes)),
			1,
			iconFormatVer,
			32,
			32,
			0,
		)
		if hicon != 0 {
			return hicon, true
		}
	}
	hicon, _, _ := loadIconProc.Call(0, idiApplication)
	return hicon, false
}

func renderPalPanelIconPNG(size int) ([]byte, error) {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	bg := color.NRGBA{R: 0xF7, G: 0xF4, B: 0xEE, A: 0xFF}
	stroke := color.NRGBA{R: 0x30, G: 0x38, B: 0x44, A: 0xFF}
	top := color.NRGBA{R: 0xB8, G: 0x6C, B: 0x50, A: 0xFF}
	bottom := color.NRGBA{R: 0x5D, G: 0x7D, B: 0x95, A: 0xFF}

	center := float64(size-1) / 2.0
	outerR := float64(size) * 0.45
	innerR := float64(size) * 0.37
	bandHalf := float64(size) * 0.08
	hubOuter := float64(size) * 0.14
	hubInner := float64(size) * 0.07

	for y := 0; y < size; y++ {
		dy := float64(y) - center
		for x := 0; x < size; x++ {
			dx := float64(x) - center
			dist := math.Hypot(dx, dy)
			if dist > outerR {
				continue
			}
			c := stroke
			if dist <= innerR {
				if math.Abs(dy) <= bandHalf {
					c = bg
				} else if dy < 0 {
					c = top
				} else {
					c = bottom
				}
				if dist <= hubOuter {
					c = stroke
				}
				if dist <= hubInner {
					c = top
				}
			}
			img.SetNRGBA(x, y, c)
		}
	}

	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
