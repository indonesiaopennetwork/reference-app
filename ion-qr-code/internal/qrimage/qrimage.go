// Package qrimage renders a packet's deep link ({PUBLIC_BASE_URL}/p/{id}) as
// a QR code: PNG via skip2/go-qrcode, SVG from the same module matrix.
package qrimage

import (
	"fmt"
	"strings"

	qrcode "github.com/skip2/go-qrcode"
)

// recoveryLevel is High (~30% damage tolerance): printed QR codes on walls
// and counters get scuffed, and the short deep-link URL keeps the symbol
// small even at this level.
const recoveryLevel = qrcode.High

// PNG encodes content as a size x size PNG (quiet zone included).
func PNG(content string, size int) ([]byte, error) {
	q, err := qrcode.New(content, recoveryLevel)
	if err != nil {
		return nil, fmt.Errorf("encode QR: %w", err)
	}
	return q.PNG(size)
}

// SVG encodes content as a scalable SVG, one unit per module (quiet zone
// included), with each row's dark runs merged into single path segments.
func SVG(content string) ([]byte, error) {
	q, err := qrcode.New(content, recoveryLevel)
	if err != nil {
		return nil, fmt.Errorf("encode QR: %w", err)
	}
	bitmap := q.Bitmap()
	n := len(bitmap)

	var path strings.Builder
	for y, row := range bitmap {
		for x := 0; x < len(row); {
			if !row[x] {
				x++
				continue
			}
			start := x
			for x < len(row) && row[x] {
				x++
			}
			fmt.Fprintf(&path, "M%d %dh%dv1h-%dz", start, y, x-start, x-start)
		}
	}

	var b strings.Builder
	fmt.Fprintf(&b, `<?xml version="1.0" encoding="UTF-8"?>`+"\n")
	fmt.Fprintf(&b, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges">`, n, n, n*8, n*8)
	fmt.Fprintf(&b, `<rect width="%d" height="%d" fill="#ffffff"/>`, n, n)
	fmt.Fprintf(&b, `<path fill="#000000" d="%s"/></svg>`, path.String())
	return []byte(b.String()), nil
}
