package iphash

import (
	"testing"
	"time"
)

func TestHash_RotatesDaily(t *testing.T) {
	h := New("secret-secret-secret-secret-secret")
	day1 := time.Date(2026, 11, 19, 23, 0, 0, 0, time.UTC)
	h.now = func() time.Time { return day1 }
	a, b := h.Hash("203.0.113.7"), h.Hash("203.0.113.7")
	if *a != *b {
		t.Fatal("same IP on the same day must hash identically")
	}
	if *h.Hash("203.0.113.8") == *a {
		t.Fatal("different IPs must hash differently")
	}
	h.now = func() time.Time { return day1.Add(2 * time.Hour) }
	if *h.Hash("203.0.113.7") == *a {
		t.Fatal("hash must change when the UTC day changes")
	}
	if len(*a) != 64 {
		t.Fatalf("hash length %d, want 64 hex chars", len(*a))
	}
}

func TestHash_EmptyIP(t *testing.T) {
	if New("x").Hash("") != nil {
		t.Fatal("empty IP must hash to nil")
	}
}
