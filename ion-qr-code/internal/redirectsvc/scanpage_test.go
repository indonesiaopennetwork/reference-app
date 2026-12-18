package redirectsvc

import (
	"strings"
	"testing"
)

func TestOpenURL(t *testing.T) {
	cases := []struct {
		web, scan, want string
		bad             bool
	}{
		{web: "http://192.168.0.10:3000", scan: "s1", want: "http://192.168.0.10:3000/?packet_id=abcdefghijkl&scan_id=s1"},
		{web: "https://shop.example.com/qr", want: "https://shop.example.com/qr?packet_id=abcdefghijkl"},
		// The app's own query stays; a stale scan_id or packet_id is replaced.
		{web: "https://shop.example.com/qr?src=ion&scan_id=old&packet_id=x#top", scan: "s2",
			want: "https://shop.example.com/qr?packet_id=abcdefghijkl&scan_id=s2&src=ion"},
		{web: "ftp://shop.example.com", bad: true},
		{web: "shop.example.com", bad: true},
		{web: "", bad: true},
	}
	for _, tc := range cases {
		got, err := openURL(tc.web, "abcdefghijkl", tc.scan)
		if tc.bad {
			if err == nil {
				t.Errorf("openURL(%q) = %q, want an error", tc.web, got)
			}
			continue
		}
		if err != nil || got != tc.want {
			t.Errorf("openURL(%q, %q) = %q, %v; want %q", tc.web, tc.scan, got, err, tc.want)
		}
	}
}

func TestScanPageHelpers(t *testing.T) {
	if got := shortHost("https://www.shop.example.com/qr"); got != "shop.example.com" {
		t.Errorf("shortHost = %q", got)
	}
	for name, want := range map[string]string{"smart-app": "S", "  ion": "I", "9to5": "9", "": "?"} {
		if got := initial(name); got != want {
			t.Errorf("initial(%q) = %q, want %q", name, got, want)
		}
	}
	for in, want := range map[string]string{"https://img.example.com/a.png": "https://img.example.com/a.png", "javascript:alert(1)": "", "/a.png": ""} {
		v := in
		if got := webImage(&v); got != want {
			t.Errorf("webImage(%q) = %q, want %q", in, got, want)
		}
	}
	if webImage(nil) != "" {
		t.Error("webImage(nil) should be empty")
	}
}

func TestScanTemplate(t *testing.T) {
	var b strings.Builder
	err := scanTemplate.Execute(&b, scanView{
		Title:    `Kapde <b>`,
		Merchant: "smart-app",
		Products: 2,
		Apps: []scanApp{
			{Name: "Remiges", Host: "192.168.0.10:3000", Initial: "R", Href: "abcdefghijkl/open?app=cn.bpp.ion.remiges.tech&scan=s1", LastUsed: true},
			{Name: "Shop", Initial: "S", Logo: "https://img.example.com/logo.png", Href: "abcdefghijkl/open?app=shop"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	html := b.String()
	for _, want := range []string{
		"Kapde &lt;b&gt;", "smart-app", "2 products", `src="https://img.example.com/logo.png"`,
		"Choose an app to order", `href="abcdefghijkl/open?app=cn.bpp.ion.remiges.tech&amp;scan=s1"`, ">R<", "Remiges", "Last used",
	} {
		if !strings.Contains(html, want) {
			t.Errorf("scan page lacks %q", want)
		}
	}

	b.Reset()
	if err := scanTemplate.Execute(&b, scanView{Title: "Empty"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b.String(), "No app can take orders") || !strings.Contains(b.String(), "0 products") {
		t.Error("scan page without apps should say so")
	}
}
