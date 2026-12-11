package clientsvc

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Delivery address in IONTradePerformance
// (https://schema.ion.id/release1/schema/extension/trade/TradePerformance/v1/attributes.yaml).
//
// The buyer's address goes into each performance's performanceAttributes
// twice:
//
//   - deliveryDetails {address, contact}, inherited from RetailPerformance
//     2.1, which requires it. Its address is the closed Beckn Address 2.0
//     (Schema.org PostalAddress names), so it can't carry anything else.
//   - stops[] with one END stop, whose location holds the GeoJSON geo, the
//     same Beckn address, and ionAddressAttributes: ION's IONAddress
//     (common/Address/v1) with the Indonesian details (province and
//     kabupaten codes, kecamatan, kelurahan, RT/RW, landmark, ...).
//
// Sellers that only know RetailPerformance read deliveryDetails; ION-aware
// sellers read the END stop.

const (
	ionAddressContext = "https://schema.ion.id/release1/schema/common/Address/v1/context.jsonld"
	ionAddressType    = "ion:IONAddress"
	deliveryStopID    = "stop-delivery"
)

// ErrInvalidBilling means the buyer's billing/delivery details don't fit the
// ION address schema; the init handler answers 400.
var ErrInvalidBilling = errors.New("invalid billing details")

// provinsiCodes is IONAddress.provinsiCode's enum: BPS province codes.
var provinsiCodes = map[string]bool{
	"BPS-11": true, "BPS-12": true, "BPS-13": true, "BPS-14": true, "BPS-15": true,
	"BPS-16": true, "BPS-17": true, "BPS-18": true, "BPS-19": true, "BPS-21": true,
	"BPS-31": true, "BPS-32": true, "BPS-33": true, "BPS-34": true, "BPS-35": true,
	"BPS-36": true, "BPS-51": true, "BPS-52": true, "BPS-53": true, "BPS-61": true,
	"BPS-62": true, "BPS-63": true, "BPS-64": true, "BPS-65": true, "BPS-71": true,
	"BPS-72": true, "BPS-73": true, "BPS-74": true, "BPS-75": true, "BPS-76": true,
	"BPS-81": true, "BPS-82": true, "BPS-91": true, "BPS-92": true, "BPS-94": true,
}

// addressTypes is IONAddress.addressType's enum.
var addressTypes = map[string]bool{
	"HOME": true, "OFFICE": true, "APARTMENT": true, "BOARDING_HOUSE": true,
	"WAREHOUSE": true, "PO_BOX": true, "PICKUP_POINT": true, "OTHER": true,
}

var (
	reKodepos   = regexp.MustCompile(`^[0-9]{5}$`)
	reKabupaten = regexp.MustCompile(`^[0-9]{4}$`)
	reRTRW      = regexp.MustCompile(`^[0-9]{1,3}$`)
	reBPS2      = regexp.MustCompile(`^[0-9]{2}$`)
)

// normalize trims every text field, defaults the country to ID, upper-cases
// the codes, and accepts a bare two-digit province code ("31" → "BPS-31").
func (b *billingInfo) normalize() {
	for _, f := range []*string{
		&b.Name, &b.Email, &b.Phone, &b.StreetAddress, &b.ExtendedAddress,
		&b.AddressLocality, &b.AddressRegion, &b.PostalCode, &b.AddressCountry,
		&b.ProvinsiCode, &b.KabupatenCode, &b.Kecamatan, &b.Kelurahan, &b.RT, &b.RW,
		&b.AddressType, &b.Landmark, &b.BlockUnit, &b.ReceiverInstructions,
	} {
		*f = strings.TrimSpace(*f)
	}
	b.AddressCountry = strings.ToUpper(b.AddressCountry)
	if b.AddressCountry == "" {
		b.AddressCountry = "ID"
	}
	b.ProvinsiCode = strings.ToUpper(b.ProvinsiCode)
	if reBPS2.MatchString(b.ProvinsiCode) {
		b.ProvinsiCode = "BPS-" + b.ProvinsiCode
	}
	b.AddressType = strings.ToUpper(b.AddressType)
}

// validate checks the fields against IONAddress's shape. Fields are
// optional here; ION network policy, not the shared schema, decides which
// are mandatory.
func (b *billingInfo) validate() error {
	var errs []string
	if b.AddressCountry == "ID" && b.PostalCode != "" && !reKodepos.MatchString(b.PostalCode) {
		errs = append(errs, "postalCode must be a 5-digit kodepos")
	}
	if b.ProvinsiCode != "" && !provinsiCodes[b.ProvinsiCode] {
		errs = append(errs, fmt.Sprintf("provinsiCode %q is not a BPS province code (e.g. BPS-31)", b.ProvinsiCode))
	}
	if b.KabupatenCode != "" {
		if !reKabupaten.MatchString(b.KabupatenCode) {
			errs = append(errs, "kabupatenCode must be a 4-digit BPS code")
		} else if provinsiCodes[b.ProvinsiCode] && b.KabupatenCode[:2] != b.ProvinsiCode[4:] {
			errs = append(errs, fmt.Sprintf("kabupatenCode %s is not in province %s", b.KabupatenCode, b.ProvinsiCode))
		}
	}
	if b.RT != "" && !reRTRW.MatchString(b.RT) {
		errs = append(errs, "rt must be 1-3 digits")
	}
	if b.RW != "" && !reRTRW.MatchString(b.RW) {
		errs = append(errs, "rw must be 1-3 digits")
	}
	if b.AddressType != "" && !addressTypes[b.AddressType] {
		errs = append(errs, fmt.Sprintf("addressType %q is not one of HOME, OFFICE, APARTMENT, BOARDING_HOUSE, WAREHOUSE, PO_BOX, PICKUP_POINT, OTHER", b.AddressType))
	}
	if utf8.RuneCountInString(b.ReceiverInstructions) > 500 {
		errs = append(errs, "receiverInstructions must be at most 500 characters")
	}
	if (b.Latitude == nil) != (b.Longitude == nil) {
		errs = append(errs, "latitude and longitude must be sent together")
	}
	if b.Latitude != nil && (*b.Latitude < -90 || *b.Latitude > 90) {
		errs = append(errs, "latitude must be between -90 and 90")
	}
	if b.Longitude != nil && (*b.Longitude < -180 || *b.Longitude > 180) {
		errs = append(errs, "longitude must be between -180 and 180")
	}
	if b.GPSAccuracyMeters != nil && *b.GPSAccuracyMeters < 0 {
		errs = append(errs, "gpsAccuracyMeters must not be negative")
	}
	if len(errs) > 0 {
		return fmt.Errorf("%w: %s", ErrInvalidBilling, strings.Join(errs, "; "))
	}
	return nil
}

// becknAddress is the closed Beckn Address 2.0 object; empty fields are left out.
func (b billingInfo) becknAddress() map[string]interface{} {
	a := map[string]interface{}{}
	putStr(a, "streetAddress", b.StreetAddress)
	putStr(a, "extendedAddress", b.ExtendedAddress)
	putStr(a, "addressLocality", b.AddressLocality)
	putStr(a, "addressRegion", b.AddressRegion)
	putStr(a, "postalCode", b.PostalCode)
	putStr(a, "addressCountry", b.AddressCountry)
	return a
}

// ionAddressAttributes is the IONAddress pack with the Indonesian details
// the Beckn address can't hold, or nil when the buyer gave none.
func (b billingInfo) ionAddressAttributes() map[string]interface{} {
	a := map[string]interface{}{}
	putStr(a, "provinsiCode", b.ProvinsiCode)
	putStr(a, "kabupatenCode", b.KabupatenCode)
	putStr(a, "kecamatan", b.Kecamatan)
	putStr(a, "kelurahan", b.Kelurahan)
	putStr(a, "rt", b.RT)
	putStr(a, "rw", b.RW)
	putStr(a, "addressType", b.AddressType)
	putStr(a, "landmark", b.Landmark)
	putStr(a, "blockUnit", b.BlockUnit)
	putStr(a, "receiverInstructions", b.ReceiverInstructions)
	if b.GPSAccuracyMeters != nil && b.Latitude != nil {
		a["gpsAccuracyMeters"] = *b.GPSAccuracyMeters
	}
	if len(a) == 0 {
		return nil
	}
	a[ldContext] = ionAddressContext
	a["@type"] = ionAddressType
	return a
}

// deliveryStop is the END stop of IONTradePerformance.stops.
func (b billingInfo) deliveryStop() map[string]interface{} {
	location := map[string]interface{}{"address": b.becknAddress()}
	if b.Latitude != nil && b.Longitude != nil {
		// GeoJSON positions are [longitude, latitude].
		location["geo"] = map[string]interface{}{
			"type":        "Point",
			"coordinates": []float64{*b.Longitude, *b.Latitude},
		}
	}
	if ion := b.ionAddressAttributes(); ion != nil {
		location["ionAddressAttributes"] = ion
	}
	stop := map[string]interface{}{
		"id":       deliveryStopID,
		"type":     "END",
		"location": location,
		"contact":  b.contact(),
	}
	putStr(stop, "instructions", b.ReceiverInstructions)
	return stop
}

func (b billingInfo) contact() map[string]interface{} {
	return map[string]interface{}{"name": b.Name, "phone": b.Phone}
}

// patchPerformanceDelivery replaces the placeholder delivery address and
// contact in every performance with the buyer's: deliveryDetails, and the
// END stop of stops (other stops, such as a seller's START, are kept).
func patchPerformanceDelivery(contract map[string]interface{}, b billingInfo) {
	performances, _ := contract["performance"].([]interface{})
	for _, raw := range performances {
		p, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		attrs, ok := p["performanceAttributes"].(map[string]interface{})
		if !ok {
			attrs = map[string]interface{}{}
			p["performanceAttributes"] = attrs
		}
		attrs["deliveryDetails"] = map[string]interface{}{
			"address": b.becknAddress(),
			"contact": b.contact(),
		}

		existing, _ := attrs["stops"].([]interface{})
		stops := make([]interface{}, 0, len(existing)+1)
		for _, s := range existing {
			if m, ok := s.(map[string]interface{}); ok && m["type"] == "END" {
				continue
			}
			stops = append(stops, s)
		}
		attrs["stops"] = append(stops, b.deliveryStop())
	}
}

func putStr(m map[string]interface{}, key, v string) {
	if v != "" {
		m[key] = v
	}
}
