// Package deliveryarea decides whether a seller delivers to a buyer's
// address, by Indonesian postal code (kode pos). A postal code narrows down
// digit by digit: the 1st is the region, the first 2 the province area, the
// first 3 the city / regency, and all 5 the kelurahan area -- the more
// leading digits two codes share, the nearer they are. selectsvc prices
// delivery by the same count; initsvc uses Deliverable to refuse an init
// whose address is outside the seller's coverage.
package deliveryarea

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Coverage is how far from its own postal code a seller delivers.
type Coverage string

const (
	CoverageArea     Coverage = "AREA"     // same 5-digit postal code
	CoverageCity     Coverage = "CITY"     // same first 3 digits (city / regency)
	CoverageProvince Coverage = "PROVINCE" // same first 2 digits (province area)
	CoverageRegion   Coverage = "REGION"   // same first digit
	CoverageNational Coverage = "NATIONAL" // anywhere in Indonesia (default)
)

// minSharedDigits is the leading digits the buyer's postal code must share
// with the seller's, per coverage.
var minSharedDigits = map[Coverage]int{
	CoverageArea: 5, CoverageCity: 3, CoverageProvince: 2, CoverageRegion: 1, CoverageNational: 0,
}

// ParseCoverage reads a coverage value (case-insensitive); ok is false for
// anything else, including "".
func ParseCoverage(s string) (Coverage, bool) {
	c := Coverage(strings.ToUpper(strings.TrimSpace(s)))
	_, ok := minSharedDigits[c]
	return c, ok
}

var postalCodeRe = regexp.MustCompile(`^\d{5}$`)

// ValidPostalCode: five digits, and not the 00000 placeholder buyer apps
// send before they know the address.
func ValidPostalCode(s string) bool { return postalCodeRe.MatchString(s) && s != "00000" }

// SharedDigits is how many leading digits two valid postal codes share.
func SharedDigits(a, b string) int {
	n := 0
	for n < 5 && n < len(a) && n < len(b) && a[n] == b[n] {
		n++
	}
	return n
}

// Deliverable reports whether a seller at origin with this coverage
// delivers to dest. An unknown (invalid or placeholder) postal code on
// either side counts as deliverable: there is nothing to judge by.
func Deliverable(origin, dest string, c Coverage) bool {
	if !ValidPostalCode(origin) || !ValidPostalCode(dest) {
		return true
	}
	return SharedDigits(origin, dest) >= minSharedDigits[c]
}

// Destination is where an order is delivered to, as found in its
// performances.
type Destination struct {
	PostalCode string
	// JSONPath of PostalCode in the init request, for an error's details.path.
	Path string
	// The order is collected by the buyer, not delivered.
	Pickup bool
}

// FindDestination returns the buyer's postal code from the order's delivery
// performance attributes (IONTradePerformance): the END stop's address,
// else deliveryDetails.address. ok is false when none has a valid one.
func FindDestination(performanceAttributes []json.RawMessage) (Destination, bool) {
	type address struct {
		PostalCode string `json:"postalCode"`
	}
	for i, raw := range performanceAttributes {
		var attrs struct {
			PerformanceMode string `json:"performanceMode"`
			DeliveryDetails *struct {
				Address address `json:"address"`
			} `json:"deliveryDetails"`
			Stops []struct {
				Type     string `json:"type"`
				Location *struct {
					Address address `json:"address"`
				} `json:"location"`
			} `json:"stops"`
		}
		if len(raw) == 0 || json.Unmarshal(raw, &attrs) != nil {
			continue
		}
		if attrs.PerformanceMode == "SELF_PICKUP" {
			return Destination{Pickup: true}, false
		}
		base := fmt.Sprintf("$.message.contract.performance[%d].performanceAttributes", i)
		for j, st := range attrs.Stops {
			if st.Type == "END" && st.Location != nil {
				if pc := strings.TrimSpace(st.Location.Address.PostalCode); ValidPostalCode(pc) {
					return Destination{PostalCode: pc, Path: fmt.Sprintf("%s.stops[%d].location.address.postalCode", base, j)}, true
				}
			}
		}
		if attrs.DeliveryDetails != nil {
			if pc := strings.TrimSpace(attrs.DeliveryDetails.Address.PostalCode); ValidPostalCode(pc) {
				return Destination{PostalCode: pc, Path: base + ".deliveryDetails.address.postalCode"}, true
			}
		}
	}
	return Destination{}, false
}

// OriginPostalCode is where the merchant ships from: the postal code of its
// published location (availableAt), else fallback (the seller's configured
// origin, DELIVERY_ORIGIN_POSTAL_CODE).
func OriginPostalCode(ctx context.Context, pool *pgxpool.Pool, providerID, bppID, fallback string) string {
	if providerID != "" {
		var pc *string
		err := pool.QueryRow(ctx, `
			SELECT address_postal_code FROM provider_locations
			 WHERE provider_id = $1 AND bpp_id = $2 AND address_postal_code ~ '^[0-9]{5}$'
			 LIMIT 1`, providerID, bppID).Scan(&pc)
		if err == nil && pc != nil {
			return *pc
		}
	}
	return fallback
}

// ProviderCoverage is the seller's delivery coverage: providers.delivery_coverage,
// else fallback (DELIVERY_COVERAGE), else NATIONAL.
func ProviderCoverage(ctx context.Context, pool *pgxpool.Pool, providerID, bppID string, fallback Coverage) Coverage {
	if providerID != "" {
		var v *string
		err := pool.QueryRow(ctx,
			`SELECT delivery_coverage FROM providers WHERE id = $1 AND bpp_id = $2`, providerID, bppID).Scan(&v)
		if err == nil && v != nil {
			if c, ok := ParseCoverage(*v); ok {
				return c
			}
		}
	}
	if _, ok := minSharedDigits[fallback]; ok {
		return fallback
	}
	return CoverageNational
}
