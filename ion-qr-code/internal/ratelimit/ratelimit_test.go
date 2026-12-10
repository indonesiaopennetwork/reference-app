package ratelimit

import (
	"testing"
	"time"
)

func TestLimiter_FixedWindow(t *testing.T) {
	now := time.Date(2026, 11, 19, 10, 0, 0, 0, time.UTC)
	l := New(3, time.Minute)
	l.now = func() time.Time { return now }

	for i := 0; i < 3; i++ {
		if ok, _ := l.Allow("ip:1"); !ok {
			t.Fatalf("event %d rejected, want allowed", i+1)
		}
	}
	ok, retry := l.Allow("ip:1")
	if ok || retry != time.Minute {
		t.Fatalf("4th event: ok=%v retry=%v, want rejected with 1m retry", ok, retry)
	}
	if ok, _ := l.Allow("ip:2"); !ok {
		t.Fatal("other key must have its own budget")
	}

	now = now.Add(time.Minute)
	if ok, _ := l.Allow("ip:1"); !ok {
		t.Fatal("new window must reset the count")
	}
}

func TestLimiter_SweepDropsExpiredBuckets(t *testing.T) {
	now := time.Now()
	l := New(1, time.Minute)
	l.now = func() time.Time { return now }
	l.Allow("a")
	now = now.Add(2 * time.Minute)
	l.Sweep()
	if len(l.buckets) != 0 {
		t.Fatalf("buckets = %d after sweep, want 0", len(l.buckets))
	}
}
