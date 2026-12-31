package promotion

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// Querier is what UsedBy needs of a pgx pool or transaction.
type Querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// BuyerID is the id of the contract's buyer participant
// (participantAttributes.role "buyer"), or "".
func BuyerID(contract map[string]any) string {
	for _, p := range slice(contract["participants"]) {
		pm := asMap(p)
		if str(asMap(pm["participantAttributes"])["role"]) == "buyer" {
			return str(pm["id"])
		}
	}
	return ""
}

// UsedBy counts the buyer's confirmed orders (ACTIVE or COMPLETE contracts of
// this BPP) that used a promotion offer, for usageLimitPerUser. nil when the
// buyer is unknown, which skips the limit.
func UsedBy(ctx context.Context, db Querier, bppID, buyerID string) UsedFunc {
	if db == nil || buyerID == "" {
		return nil
	}
	return func(offerID string) int {
		var n int
		err := db.QueryRow(ctx, `
			SELECT count(DISTINCT c.id)
			  FROM contracts c
			  JOIN contract_participants p ON p.contract_id = c.id
			  JOIN commitment_offers o ON o.contract_id = c.id
			 WHERE c.bpp_id = $1 AND p.id = $2 AND o.offer_id = $3
			   AND c.status IN ('ACTIVE', 'COMPLETE') AND c.deleted_at IS NULL`,
			bppID, buyerID, offerID).Scan(&n)
		if err != nil {
			return 0
		}
		return n
	}
}
