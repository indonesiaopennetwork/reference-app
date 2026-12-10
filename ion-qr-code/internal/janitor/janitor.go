// Package janitor runs qr-service's periodic housekeeping: purging
// packet_scan.client_ip_hash after its 90-day retention, and dropping
// expired rate-limit buckets.
package janitor

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/ratelimit"
)

// IPHashRetention is how long client_ip_hash is kept (spec §3.1).
const IPHashRetention = 90 * 24 * time.Hour

// Run blocks, running housekeeping every interval (and once at start)
// until ctx is cancelled. Purging is idempotent, so running it on every
// replica is safe.
func Run(ctx context.Context, pool *pgxpool.Pool, lh *logharbour.Logger, interval time.Duration, limiters ...*ratelimit.Limiter) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		purgeIPHashes(ctx, pool, lh)
		for _, l := range limiters {
			l.Sweep()
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func purgeIPHashes(ctx context.Context, pool *pgxpool.Pool, lh *logharbour.Logger) {
	n, err := sqlc.New(pool).PurgeScanIPHashes(ctx, time.Now().Add(-IPHashRetention))
	if err != nil {
		if ctx.Err() == nil {
			lh.WithModule("janitor").Err().Error(err).Log("client_ip_hash purge failed")
		}
		return
	}
	if n > 0 {
		lh.WithModule("janitor").LogActivity("purged expired client_ip_hash values", map[string]any{"rows": n})
	}
}
