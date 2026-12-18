package clientsvc

import (
	"strings"
	"testing"
)

func TestResourceIDFilter(t *testing.T) {
	got := resourceIDFilter([]string{"res-a", "res-b"})
	want := "$[?(@.id == 'res-a' || @.id == 'res-b')]"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	got = resourceIDFilter([]string{`it's\x`})
	want = `$[?(@.id == 'it\'s\\x')]`
	if got != want {
		t.Fatalf("escaping: got %q, want %q", got, want)
	}
}

func TestDiscoverIntent(t *testing.T) {
	ids := &ClientDiscoverRequest{ResourceIDs: []string{"res-a"}}
	in := discoverIntent(ids)
	if _, ok := in["textSearch"]; ok {
		t.Fatalf("ids only: textSearch should be left out, got %v", in)
	}
	if f, ok := in["filters"].(map[string]any); !ok || f["type"] != "jsonpath" {
		t.Fatalf("ids only: want jsonpath filters, got %v", in["filters"])
	}

	text := discoverIntent(&ClientDiscoverRequest{TextSearch: "batik", ProviderName: "Toko"})
	if text["textSearch"] != "batik Toko" {
		t.Fatalf("text: got %v", text["textSearch"])
	}
	if _, ok := text["filters"]; ok {
		t.Fatalf("text: no filters expected, got %v", text)
	}

	empty := discoverIntent(&ClientDiscoverRequest{})
	if v, ok := empty["textSearch"]; !ok || v != "" {
		t.Fatalf("empty: textSearch should stay as before, got %v", empty)
	}
}

func TestParseResourceIDs(t *testing.T) {
	ids, msg := parseResourceIDs([]string{" res-a ", "res-b", "res-a"})
	if msg != "" || len(ids) != 2 || ids[0] != "res-a" || ids[1] != "res-b" {
		t.Fatalf("got %v %q", ids, msg)
	}
	if ids, msg := parseResourceIDs(nil); msg != "" || len(ids) != 0 {
		t.Fatalf("none: got %v %q", ids, msg)
	}
	for name, vals := range map[string][]string{
		"empty":   {"  "},
		"long":    {strings.Repeat("a", maxResourceIDLen+1)},
		"control": {"a\nb"},
		"many":    make([]string, maxDiscoverResourceIDs+1),
	} {
		if _, msg := parseResourceIDs(vals); msg == "" {
			t.Errorf("%s: want an error", name)
		}
	}
}
