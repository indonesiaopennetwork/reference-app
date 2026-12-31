package clientsvc

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Delivery address in IONTradePerformance
// (https://schema.ion.id/release2/schema/extension/trade/TradePerformance/v1/attributes.yaml).
//
// The buyer's address goes into the END stop of each delivery performance's
// performanceAttributes.stops, whose location holds the GeoJSON geo, the
// Beckn address, and ionAddressAttributes: ION's IONAddress
// (common/Address/v1) with the Indonesian details (province and kabupaten
// codes, kecamatan, kelurahan, RT/RW, landmark, ...). The storefront
// pattern requires it at init for performanceMode DELIVERY, with
// address.postalCode, ionAddressAttributes.provinsiCode and geo.
//
// deliveryDetails (inherited from Beckn RetailPerformance 2.1) is not sent:
// it is optional, no ION rule asks for it, and a second copy of the address
// could drift from the END stop, so sellers might deliver to different
// places depending on which one they read.

const (
	ionAddressContext = "https://schema.ion.id/release2/schema/common/Address/v1/context.jsonld"
	ionAddressType    = "ion:IONAddress"
	deliveryStopID    = "stop-delivery"
)

// ErrInvalidBilling means the buyer's billing/delivery details don't fit the
// ION address schema; the init handler answers 400.
var ErrInvalidBilling = errors.New("invalid billing details")

// provinsiCodes are the BPS province codes. Release 2's IONAddress
// (common/Address/v1, 0.7.0) takes the bare two digits (pattern ^[0-9]{2}$)
// with administrativeCodeSystem BPS; release 1 took "BPS-31".
var provinsiCodes = map[string]bool{
	"11": true, "12": true, "13": true, "14": true, "15": true, "16": true, "17": true, "18": true, "19": true, "21": true,
	"31": true, "32": true, "33": true, "34": true, "35": true, "36": true, "51": true, "52": true, "53": true, "61": true,
	"62": true, "63": true, "64": true, "65": true, "71": true, "72": true, "73": true, "74": true, "75": true, "76": true,
	"81": true, "82": true, "91": true, "92": true, "94": true,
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
)

// normalize trims every text field, defaults the country to ID, upper-cases
// the codes, and accepts the release 1 province form ("BPS-31" → "31").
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
	b.ProvinsiCode = strings.TrimPrefix(strings.ToUpper(b.ProvinsiCode), "BPS-")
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
		errs = append(errs, fmt.Sprintf("provinsiCode %q is not a BPS province code (e.g. 31)", b.ProvinsiCode))
	}
	if b.KabupatenCode != "" {
		if !reKabupaten.MatchString(b.KabupatenCode) {
			errs = append(errs, "kabupatenCode must be a 4-digit BPS code")
		} else if provinsiCodes[b.ProvinsiCode] && b.KabupatenCode[:2] != b.ProvinsiCode {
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
// the Beckn address can't hold, or nil when the buyer gave none. Release 2
// names: kabupatenKotaCode and desaKelurahan (release 1: kabupatenCode,
// kelurahan); the codes are BPS codes, said by administrativeCodeSystem.
func (b billingInfo) ionAddressAttributes() map[string]interface{} {
	a := map[string]interface{}{}
	if b.ProvinsiCode != "" || b.KabupatenCode != "" {
		a["administrativeCodeSystem"] = "BPS"
	}
	putStr(a, "provinsiCode", b.ProvinsiCode)
	putStr(a, "kabupatenKotaCode", b.KabupatenCode)
	putStr(a, "kecamatan", b.Kecamatan)
	putStr(a, "desaKelurahan", b.Kelurahan)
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

// initPerformanceMode is the mode a performance is sent with at init: the
// one it already names (a QR checkout chose it at select), else its only
// supported mode, else DELIVERY.
func initPerformanceMode(attrs map[string]interface{}) string {
	if m, _ := attrs["performanceMode"].(string); m != "" {
		return m
	}
	var supported []string
	switch v := attrs["supportedPerformanceModes"].(type) {
	case []interface{}:
		for _, m := range v {
			if s, ok := m.(string); ok {
				supported = append(supported, s)
			}
		}
	case []string:
		supported = v
	}
	if len(supported) == 1 && supported[0] != "" {
		return supported[0]
	}
	return "DELIVERY"
}

// performanceAttrs is each performance's performanceAttributes, created
// when missing.
func performanceAttrs(contract map[string]interface{}) []map[string]interface{} {
	var out []map[string]interface{}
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
		out = append(out, attrs)
	}
	return out
}

// contractDelivers reports whether any performance will be sent at init
// with performanceMode DELIVERY (and so needs the buyer's address).
func contractDelivers(contract map[string]interface{}) bool {
	for _, attrs := range performanceAttrs(contract) {
		if initPerformanceMode(attrs) == "DELIVERY" {
			return true
		}
	}
	return false
}

// validateDelivery checks the fields the storefront pattern requires in a
// DELIVERY performance's END stop at init: postalCode,
// ionAddressAttributes.provinsiCode and geo (the delivery pin).
func (b *billingInfo) validateDelivery() error {
	var missing []string
	if b.PostalCode == "" {
		missing = append(missing, "postalCode")
	}
	if b.ProvinsiCode == "" {
		missing = append(missing, "provinsiCode")
	}
	if b.Latitude == nil || b.Longitude == nil {
		missing = append(missing, "latitude and longitude (the delivery pin)")
	}
	if len(missing) > 0 {
		return fmt.Errorf("%w: a delivery needs %s", ErrInvalidBilling, strings.Join(missing, ", "))
	}
	return nil
}

// patchPerformanceDelivery sets each performance's performanceMode
// (initPerformanceMode) and, for DELIVERY, replaces its END stop with the
// buyer's address and contact (other stops, such as a seller's START, are
// kept). A pickup gets no END stop. deliveryDetails is removed: the
// address travels only in the END stop.
func patchPerformanceDelivery(contract map[string]interface{}, b billingInfo) {
	for _, attrs := range performanceAttrs(contract) {
		mode := initPerformanceMode(attrs)
		attrs["performanceMode"] = mode
		delete(attrs, "deliveryDetails")

		existing, _ := attrs["stops"].([]interface{})
		stops := make([]interface{}, 0, len(existing)+1)
		for _, s := range existing {
			if m, ok := s.(map[string]interface{}); ok && m["type"] == "END" {
				continue
			}
			stops = append(stops, s)
		}
		if mode == "DELIVERY" {
			stops = append(stops, b.deliveryStop())
		}
		if len(stops) > 0 {
			attrs["stops"] = stops
		} else {
			delete(attrs, "stops")
		}
	}
}

// dropDeliveryDetails removes deliveryDetails from every performance, so a
// copy a seller echoed back is not sent on (confirm reuses its on_init).
func dropDeliveryDetails(contract map[string]interface{}) {
	for _, attrs := range performanceAttrs(contract) {
		delete(attrs, "deliveryDetails")
	}
}

func putStr(m map[string]interface{}, key, v string) {
	if v != "" {
		m[key] = v
	}
}
