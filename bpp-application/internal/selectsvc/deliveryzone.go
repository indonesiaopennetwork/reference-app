package selectsvc

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
)

// Delivery is priced by postal zone: the offer's delivery fee is the base,
// and a surcharge is added by how far apart the merchant's and the buyer's
// postal codes are. An Indonesian postal code (kode pos) narrows down digit
// by digit: the 1st is the region, the first 2 the province area, the first
// 3 the city / regency, and all 5 the kelurahan area. The more leading
// digits two codes share, the nearer they are.
//
// The BAP's demo merchant (bap-application qrsvc/deliveryzone.go) prices
// with the same table, so keep the two in step.
var deliveryZones = []struct {
	sharedDigits int
	surcharge    float64
}{
	{5, 0},     // same area
	{3, 5000},  // same city / regency
	{2, 15000}, // same province area
	{1, 30000}, // same region
	{0, 50000}, // elsewhere in Indonesia
}

var postalCodeRe = regexp.MustCompile(`^\d{5}$`)

// validPostalCode: five digits, and not the 00000 placeholder buyer apps
// send before they know the address.
func validPostalCode(s string) bool { return postalCodeRe.MatchString(s) && s != "00000" }

// zoneSurcharge is the surcharge for delivering from origin to dest; ok is
// false when either postal code is unknown (then the base fee alone).
func zoneSurcharge(origin, dest string) (float64, bool) {
	if !validPostalCode(origin) || !validPostalCode(dest) {
		return 0, false
	}
	shared := 0
	for shared < 5 && origin[shared] == dest[shared] {
		shared++
	}
	for _, z := range deliveryZones {
		if shared >= z.sharedDigits {
			return z.surcharge, true
		}
	}
	return 0, false
}

// deliveryPostalCode is the buyer's postal code from the order's delivery
// performance (deliveryDetails.address, or the END stop's address); "" when
// none was sent.
func deliveryPostalCode(performance []Performance) string {
	type address struct {
		PostalCode string `json:"postalCode"`
	}
	for _, p := range performance {
		var attrs struct {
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
		if json.Unmarshal(p.PerformanceAttributes, &attrs) != nil {
			continue
		}
		for _, st := range attrs.Stops {
			if st.Type == "END" && st.Location != nil && validPostalCode(strings.TrimSpace(st.Location.Address.PostalCode)) {
				return strings.TrimSpace(st.Location.Address.PostalCode)
			}
		}
		if attrs.DeliveryDetails != nil && validPostalCode(strings.TrimSpace(attrs.DeliveryDetails.Address.PostalCode)) {
			return strings.TrimSpace(attrs.DeliveryDetails.Address.PostalCode)
		}
	}
	return ""
}

// originPostalCode is where the merchant ships from: the postal code of its
// published location (availableAt), else this seller's configured origin.
func (s *SelectService) originPostalCode(ctx context.Context, bppID string, commitments []Commitment) string {
	for _, c := range commitments {
		if c.Offer == nil || c.Offer.Provider == nil || c.Offer.Provider.ID == "" {
			continue
		}
		var pc *string
		err := s.pool.QueryRow(ctx, `
			SELECT address_postal_code FROM provider_locations
			 WHERE provider_id = $1 AND bpp_id = $2 AND address_postal_code ~ '^[0-9]{5}$'
			 LIMIT 1`, c.Offer.Provider.ID, bppID).Scan(&pc)
		if err == nil && pc != nil {
			return *pc
		}
		break
	}
	return s.cfg.DeliveryOriginPostalCode
}
