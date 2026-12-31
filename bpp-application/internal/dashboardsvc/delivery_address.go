package dashboardsvc

import "encoding/json"

// The buyer's delivery address, read from the stored contract's delivery
// performance (IONTradePerformance,
// https://schema.ion.id/release2/schema/extension/trade/TradePerformance/v1/attributes.yaml).
// It is the END stop of performanceAttributes.stops (Beckn address +
// GeoJSON geo + IONAddress Indonesian details): init refuses a DELIVERY
// order without one (initsvc.checkDestination). performanceAttributes.
// deliveryDetails (inherited from RetailPerformance) is read only as a
// fallback, to show contracts stored before that rule, when buyer apps
// sent the address there too.

// DeliveryAddress is the buyer's delivery address on an order.
type DeliveryAddress struct {
	// Where it was read from: stops (the END stop) or deliveryDetails.
	Source  string          `json:"source" enums:"stops,deliveryDetails"`
	Contact DeliveryContact `json:"contact"`
	// Beckn Address 2.0 (Schema.org PostalAddress).
	Address DeliveryPostalAddress `json:"address"`
	// IONAddress (common/Address/v1) Indonesian details; absent when the buyer app sent none.
	ION *DeliveryIONAddress `json:"ion,omitempty"`
	// Delivery pin from the stop's GeoJSON Point; absent when not sent.
	Geo          *DeliveryGeo `json:"geo,omitempty"`
	Instructions string       `json:"instructions,omitempty"`
}

type DeliveryContact struct {
	Name  string `json:"name,omitempty"`
	Phone string `json:"phone,omitempty"`
}

type DeliveryPostalAddress struct {
	StreetAddress   string `json:"streetAddress,omitempty"`
	ExtendedAddress string `json:"extendedAddress,omitempty"`
	AddressLocality string `json:"addressLocality,omitempty"`
	AddressRegion   string `json:"addressRegion,omitempty"`
	PostalCode      string `json:"postalCode,omitempty"`
	AddressCountry  string `json:"addressCountry,omitempty"`
}

type DeliveryIONAddress struct {
	ProvinsiCode         string   `json:"provinsiCode,omitempty"`
	KabupatenCode        string   `json:"kabupatenCode,omitempty"`
	Kecamatan            string   `json:"kecamatan,omitempty"`
	Kelurahan            string   `json:"kelurahan,omitempty"`
	RT                   string   `json:"rt,omitempty"`
	RW                   string   `json:"rw,omitempty"`
	AddressType          string   `json:"addressType,omitempty"`
	Landmark             string   `json:"landmark,omitempty"`
	BlockUnit            string   `json:"blockUnit,omitempty"`
	ReceiverInstructions string   `json:"receiverInstructions,omitempty"`
	GPSAccuracyMeters    *float64 `json:"gpsAccuracyMeters,omitempty"`
}

// UnmarshalJSON reads release 2's IONAddress names (kabupatenKotaCode,
// desaKelurahan, a bare two-digit provinsiCode) as well as release 1's
// (kabupatenCode, kelurahan, "BPS-31"), so older orders still show; the
// dashboard API keeps the names above and the province as "BPS-31".
func (d *DeliveryIONAddress) UnmarshalJSON(b []byte) error {
	type plain DeliveryIONAddress
	var v struct {
		plain
		KabupatenKotaCode string `json:"kabupatenKotaCode"`
		DesaKelurahan     string `json:"desaKelurahan"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	*d = DeliveryIONAddress(v.plain)
	if v.KabupatenKotaCode != "" {
		d.KabupatenCode = v.KabupatenKotaCode
	}
	if v.DesaKelurahan != "" {
		d.Kelurahan = v.DesaKelurahan
	}
	if len(d.ProvinsiCode) == 2 {
		d.ProvinsiCode = "BPS-" + d.ProvinsiCode
	}
	return nil
}

type DeliveryGeo struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

// wire shapes of the parts of the contract read here.
type deliveryContractWire struct {
	Performance []struct {
		PerformanceAttributes struct {
			Type               string `json:"type"`
			PerformancePurpose string `json:"performancePurpose"`
			DeliveryDetails    *struct {
				Address DeliveryPostalAddress `json:"address"`
				Contact DeliveryContact       `json:"contact"`
			} `json:"deliveryDetails"`
			Stops []struct {
				Type     string `json:"type"`
				Location struct {
					Geo *struct {
						Type        string    `json:"type"`
						Coordinates []float64 `json:"coordinates"`
					} `json:"geo"`
					Address              DeliveryPostalAddress `json:"address"`
					IONAddressAttributes *DeliveryIONAddress   `json:"ionAddressAttributes"`
				} `json:"location"`
				Contact      DeliveryContact `json:"contact"`
				Instructions string          `json:"instructions"`
			} `json:"stops"`
		} `json:"performanceAttributes"`
	} `json:"performance"`
}

// deliveryAddressFromContract returns the buyer's delivery address from the
// first performance that is not a return leg (performancePurpose or type RETURN) of a stored contract, or nil when it has none.
func deliveryAddressFromContract(contract json.RawMessage) *DeliveryAddress {
	if len(contract) == 0 {
		return nil
	}
	var c deliveryContractWire
	if err := json.Unmarshal(contract, &c); err != nil {
		return nil
	}
	for _, p := range c.Performance {
		attrs := p.PerformanceAttributes
		if attrs.Type == "RETURN" || attrs.PerformancePurpose == "RETURN" {
			continue
		}
		for _, s := range attrs.Stops {
			if s.Type != "END" {
				continue
			}
			d := &DeliveryAddress{
				Source:       "stops",
				Contact:      s.Contact,
				Address:      s.Location.Address,
				ION:          s.Location.IONAddressAttributes,
				Instructions: s.Instructions,
			}
			if g := s.Location.Geo; g != nil && g.Type == "Point" && len(g.Coordinates) >= 2 {
				// GeoJSON positions are [longitude, latitude].
				d.Geo = &DeliveryGeo{Longitude: g.Coordinates[0], Latitude: g.Coordinates[1]}
			}
			if d.Instructions == "" && d.ION != nil {
				d.Instructions = d.ION.ReceiverInstructions
			}
			// An older or partial stop may lack a contact; deliveryDetails has one.
			if d.Contact == (DeliveryContact{}) && attrs.DeliveryDetails != nil {
				d.Contact = attrs.DeliveryDetails.Contact
			}
			return d
		}
		if dd := attrs.DeliveryDetails; dd != nil {
			return &DeliveryAddress{Source: "deliveryDetails", Contact: dd.Contact, Address: dd.Address}
		}
	}
	return nil
}
