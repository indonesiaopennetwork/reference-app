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
// performance attributes (IONTradePerformance): the END stop's address.
// deliveryDetails (inherited from Beckn RetailPerformance) is not read: ION
// carries the destination only in the END stop, and a second copy could
// disagree with it. ok is false when no END stop has a valid postal code.
func FindDestination(performanceAttributes []json.RawMessage) (Destination, bool) {
	for i, raw := range performanceAttributes {
		var attrs performance
		if len(raw) == 0 || json.Unmarshal(raw, &attrs) != nil {
			continue
		}
		if attrs.PerformanceMode == "SELF_PICKUP" {
			return Destination{Pickup: true}, false
		}
		if j, st := attrs.endStop(); st != nil && st.Location != nil && st.Location.Address != nil {
			if pc := strings.TrimSpace(st.Location.Address.PostalCode); ValidPostalCode(pc) {
				return Destination{PostalCode: pc, Path: fmt.Sprintf("%s.stops[%d].location.address.postalCode", perfPath(i), j)}, true
			}
		}
	}
	return Destination{}, false
}

// performance is the part of IONTradePerformance the delivery checks read.
type performance struct {
	PerformanceMode string `json:"performanceMode"`
	Stops           []stop `json:"stops"`
}

type stop struct {
	Type     string `json:"type"`
	Location *struct {
		Address *struct {
			PostalCode string `json:"postalCode"`
		} `json:"address"`
		ION *struct {
			ProvinsiCode string `json:"provinsiCode"`
		} `json:"ionAddressAttributes"`
		Geo *struct {
			Type        string    `json:"type"`
			Coordinates []float64 `json:"coordinates"`
		} `json:"geo"`
	} `json:"location"`
}

// endStop is the performance's END stop and its index; nil when it has none.
func (p performance) endStop() (int, *stop) {
	for j := range p.Stops {
		if p.Stops[j].Type == "END" {
			return j, &p.Stops[j]
		}
	}
	return -1, nil
}

func perfPath(i int) string {
	return fmt.Sprintf("$.message.contract.performance[%d].performanceAttributes", i)
}

// Problem is a field an init's performance lacks (SCH_REQUIRED_FIELD_MISSING)
// or carries in the wrong shape (SCH_INVALID_FORMAT).
type Problem struct {
	Code    string
	Message string
	// JSONPath of the field in the init request, for an error's details.path.
	Path string
}

// CheckDestination applies the storefront pattern's init rules
// (ion-specs flows/trade/patterns/storefront/v1/pattern.yaml, init):
// every performance names its performanceMode, and a DELIVERY one has an
// END stop whose location carries the address with a valid postalCode,
// ionAddressAttributes.provinsiCode and geo. It returns the first field
// that breaks a rule, nil when none does. deliveryDetails is neither
// required nor refused: the schema allows it, and it is ignored.
func CheckDestination(performanceAttributes []json.RawMessage) *Problem {
	missing := func(path, what string) *Problem {
		return &Problem{Code: "SCH_REQUIRED_FIELD_MISSING", Message: what, Path: path}
	}
	for i, raw := range performanceAttributes {
		base := perfPath(i)
		var attrs performance
		if len(raw) == 0 || json.Unmarshal(raw, &attrs) != nil {
			return missing(base+".performanceMode", "performanceAttributes with performanceMode is required at init.")
		}
		mode := strings.TrimSpace(attrs.PerformanceMode)
		if mode == "" {
			return missing(base+".performanceMode", "performanceMode is required at init.")
		}
		if mode != "DELIVERY" {
			continue
		}
		j, st := attrs.endStop()
		if st == nil {
			return missing(base+".stops", "A DELIVERY performance needs an END stop with the delivery address.")
		}
		at := fmt.Sprintf("%s.stops[%d].location", base, j)
		if st.Location == nil {
			return missing(at, "The END stop of a DELIVERY performance needs a location.")
		}
		loc := st.Location
		if loc.Address == nil {
			return missing(at+".address", "The END stop of a DELIVERY performance needs location.address.")
		}
		switch pc := strings.TrimSpace(loc.Address.PostalCode); {
		case pc == "":
			return missing(at+".address.postalCode", "The delivery address needs a postalCode.")
		case !ValidPostalCode(pc):
			return &Problem{Code: "SCH_INVALID_FORMAT", Path: at + ".address.postalCode",
				Message: fmt.Sprintf("Postal code %q is not a 5-digit Indonesian postal code.", pc)}
		}
		if loc.ION == nil || strings.TrimSpace(loc.ION.ProvinsiCode) == "" {
			return missing(at+".ionAddressAttributes.provinsiCode", "The delivery address needs ionAddressAttributes.provinsiCode.")
		}
		if loc.Geo == nil {
			return missing(at+".geo", "The delivery address needs location.geo (a GeoJSON Point).")
		}
		if c := loc.Geo.Coordinates; len(c) != 2 || c[0] < -180 || c[0] > 180 || c[1] < -90 || c[1] > 90 {
			return &Problem{Code: "SCH_INVALID_FORMAT", Path: at + ".geo.coordinates",
				Message: "location.geo.coordinates must be [longitude, latitude]."}
		}
	}
	return nil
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
