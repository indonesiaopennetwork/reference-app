// Package ratelimit implements the per-key fixed-window limits of spec
// §4.1 (e.g. POST /api/v1/scans: 30 req/min/IP and 500 req/min/packet).
//
// Counters live in process memory, so each replica enforces its own limit;
// behind N replicas the effective ceiling is N x limit. That is acceptable
// for abuse damping in Phase 0; move to a shared store (Redis/Postgres) if
// exact global limits are needed.
package ratelimit

import (
	"sync"
	"time"
)

// Limiter allows up to Limit events per Window for each key.
type Limiter struct {
	limit  int
	window time.Duration
	now    func() time.Time

	mu      sync.Mutex
	buckets map[string]*bucket
}

type bucket struct {
	start time.Time
	count int
}

// New returns a Limiter allowing limit events per window per key.
func New(limit int, window time.Duration) *Limiter {
	return &Limiter{limit: limit, window: window, now: time.Now, buckets: map[string]*bucket{}}
}

// Allow records one event for key. It returns false, plus how long until
// the key's window resets, when the key is over its limit.
func (l *Limiter) Allow(key string) (bool, time.Duration) {
	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()

	b, ok := l.buckets[key]
	if !ok || now.Sub(b.start) >= l.window {
		l.buckets[key] = &bucket{start: now, count: 1}
		return true, 0
	}
	if b.count >= l.limit {
		return false, b.start.Add(l.window).Sub(now)
	}
	b.count++
	return true, 0
}

// Sweep drops buckets whose window has ended, bounding memory. Call
// periodically (see internal/janitor).
func (l *Limiter) Sweep() {
	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()
	for key, b := range l.buckets {
		if now.Sub(b.start) >= l.window {
			delete(l.buckets, key)
		}
	}
}
