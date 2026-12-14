package qrsvc

import "strings"

// On the network the seller prices delivery (bpp-application
// selectsvc/deliveryzone.go): its offer's delivery fee plus a surcharge by
// how far apart its postal code and the buyer's are. The demo merchant this
// BAP plays prices the same way, from demoOriginPostalCode; keep the table
// in step with the BPP's.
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

// demoOriginPostalCode is where the demo merchant ships from (Depok).
const demoOriginPostalCode = "16424"

// zoneSurcharge is the surcharge for delivering from origin to dest; ok is
// false when either isn't a postal code.
func zoneSurcharge(origin, dest string) (float64, bool) {
	if !postalCodeRe.MatchString(origin) || !postalCodeRe.MatchString(dest) {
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

// demoDeliveryFee is the demo merchant's delivery charge for a fulfilment:
// none for a pickup, its base fee plus the zone surcharge for a delivery.
func demoDeliveryFee(base *float64, mode, postalCode string) *float64 {
	if mode == FulfillSelfPickup || base == nil {
		return nil
	}
	fee := *base
	if extra, ok := zoneSurcharge(demoOriginPostalCode, strings.TrimSpace(postalCode)); ok {
		fee += extra
	}
	return &fee
}

// quotedFulfillment is how an order was quoted, kept on it so checkout can
// insist on the same: "MODE|postal code" or "MODE|pickup point id".
func quotedFulfillment(mode, postalCode, pickupPointID string) string {
	if mode == FulfillSelfPickup {
		return mode + "|" + strings.TrimSpace(pickupPointID)
	}
	return mode + "|" + strings.TrimSpace(postalCode)
}
