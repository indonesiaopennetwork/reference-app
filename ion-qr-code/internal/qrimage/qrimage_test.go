package qrimage

import (
	"bytes"
	"encoding/xml"
	"image/png"
	"testing"
)

const link = "https://qr.ion.example/p/k8x2m9pq7r4w"

func TestPNG(t *testing.T) {
	b, err := PNG(link, 512)
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("not a PNG: %v", err)
	}
	if got := img.Bounds().Dx(); got != 512 {
		t.Fatalf("width = %d, want 512", got)
	}
}

func TestSVG_IsWellFormed(t *testing.T) {
	b, err := SVG(link)
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		XMLName xml.Name `xml:"svg"`
		ViewBox string   `xml:"viewBox,attr"`
		Path    struct {
			D string `xml:"d,attr"`
		} `xml:"path"`
	}
	if err := xml.Unmarshal(b, &doc); err != nil {
		t.Fatalf("SVG is not well-formed XML: %v", err)
	}
	if doc.ViewBox == "" || doc.Path.D == "" {
		t.Fatalf("SVG missing viewBox or path: %+v", doc)
	}
}
