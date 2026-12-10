package idgen

import (
	"regexp"
	"testing"
)

func TestNewPacketID_MatchesSchemaConstraint(t *testing.T) {
	pattern := regexp.MustCompile(`^[a-z0-9]{12,16}$`)
	seen := map[string]bool{}
	for i := 0; i < 5000; i++ {
		id, err := NewPacketID()
		if err != nil {
			t.Fatal(err)
		}
		if !pattern.MatchString(id) {
			t.Fatalf("id %q does not match packet.id CHECK constraint", id)
		}
		if seen[id] {
			t.Fatalf("duplicate id %q after %d draws", id, i)
		}
		seen[id] = true
	}
}

func TestNewPacketID_UsesWholeAlphabet(t *testing.T) {
	counts := map[rune]int{}
	for i := 0; i < 2000; i++ {
		id, _ := NewPacketID()
		for _, r := range id {
			counts[r]++
		}
	}
	if len(counts) != len(alphabet) {
		t.Fatalf("saw %d distinct symbols, want %d", len(counts), len(alphabet))
	}
}
