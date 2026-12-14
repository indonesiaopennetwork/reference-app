package qrsvc

import "regexp"

// postalCodeRe is an Indonesian postal code (kode pos): five digits.
var postalCodeRe = regexp.MustCompile(`^\d{5}$`)

// PickupPoint is a collection centre where a QR order can be picked up
// instead of delivered. The merchant sends the order there; the buyer
// collects it (e.g. at the airport before flying home with their oleh-oleh).
type PickupPoint struct {
	ID         string  `json:"id" example:"BALI_DPS"`
	Name       string  `json:"name" example:"Bali Airport Collection Center"`
	Address    string  `json:"address"`
	City       string  `json:"city" example:"Badung, Bali"`
	PostalCode string  `json:"postal_code" example:"80361"`
	Hours      string  `json:"hours" example:"Daily 06:00–22:00"`
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
}

// pickupPoints are the collection centres offered for now (fixed for the
// demo; they would come from configuration or the network later).
var pickupPoints = []PickupPoint{
	{
		ID: "BALI_DPS", Name: "Bali Airport Collection Center",
		Address: "I Gusti Ngurah Rai International Airport, Departure Hall, Jl. Airport Ngurah Rai, Tuban, Kuta",
		City:    "Badung, Bali", PostalCode: "80361", Hours: "Daily 06:00–22:00",
		Lat: -8.7467, Lon: 115.1668,
	},
	{
		ID: "JAKARTA_CGK", Name: "Jakarta Airport Collection Center",
		Address: "Soekarno–Hatta International Airport, Terminal 3 Departures, Pajang, Benda",
		City:    "Tangerang, Banten", PostalCode: "15126", Hours: "Daily 05:00–23:00",
		Lat: -6.1256, Lon: 106.6559,
	},
}

// pickupPointByID finds a collection centre (nil when unknown).
func pickupPointByID(id string) *PickupPoint {
	for i := range pickupPoints {
		if pickupPoints[i].ID == id {
			return &pickupPoints[i]
		}
	}
	return nil
}
