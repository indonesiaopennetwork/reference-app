package catalog

import (
	"encoding/json"
	"testing"
)

// Every offer sent to ONIX or the CDS carries offerAttributes.price worked
// out from its consideration (Release 2, ION-R2-TRD-0004), and the caller's
// catalog is left as it was.
func TestPublishedOffersCarryTheCataloguePrice(t *testing.T) {
	cat := Catalog{ID: "cat-1", Offers: []Offer{
		{ID: "o-1", OfferAttributes: json.RawMessage(`{"@type":"ion:IONTradeOffer"}`),
			Considerations: []Consideration{{ID: "c-1", ConsiderationAttributes: json.RawMessage(
				`{"currency":"IDR","totalAmount":49950,"breakup":[{"type":"BASE_PRICE","amount":45000},{"type":"TAX","amount":4950}]}`)}}},
		{ID: "o-2", OfferAttributes: json.RawMessage(`{"@type":"ion:IONTradeOffer"}`)},
	}}
	want := `{"components":[{"currency":"IDR","type":"UNIT","value":49950}],"currency":"IDR","value":49950}`
	for name, offers := range map[string][]Offer{
		"onix": ToOnixCatalog(cat, "bpp-1", "http://bpp").Offers,
		"cds":  ToCDSCatalog(cat).Offers,
	} {
		var attrs struct {
			Price json.RawMessage `json:"price"`
		}
		_ = json.Unmarshal(offers[0].OfferAttributes, &attrs)
		if string(attrs.Price) != want {
			t.Errorf("%s: price %s, want %s", name, attrs.Price, want)
		}
		if string(offers[1].OfferAttributes) != `{"@type":"ion:IONTradeOffer"}` {
			t.Errorf("%s: an offer without a consideration got %s", name, offers[1].OfferAttributes)
		}
	}
	if string(cat.Offers[0].OfferAttributes) != `{"@type":"ion:IONTradeOffer"}` {
		t.Errorf("the caller's offer was changed: %s", cat.Offers[0].OfferAttributes)
	}
}

// A Trade offer whose price can't be worked out stops the publish: Release 2
// would reject the catalog (ION-R2-TRD-0004) and select couldn't quote it.
// Offers that aren't IONTradeOffers are outside the rule.
func TestCheckPricesNamesTheOffersWithoutAPrice(t *testing.T) {
	trade := json.RawMessage(`{"@type":"ion:IONTradeOffer"}`)
	priced := []Consideration{{ID: "c", ConsiderationAttributes: json.RawMessage(`{"currency":"IDR","totalAmount":12000}`)}}
	noTotal := []Consideration{{ID: "c", ConsiderationAttributes: json.RawMessage(`{"breakup":[{"type":"BASE_PRICE","amount":7000}]}`)}}
	cat := Catalog{ID: "cat-1", Offers: []Offer{
		{ID: "priced", OfferAttributes: trade, Considerations: priced},
		{ID: "no-consideration", OfferAttributes: trade},
		{ID: "no-total", OfferAttributes: trade, Considerations: noTotal},
		{ID: "not-trade", OfferAttributes: json.RawMessage(`{"@type":"OtherOffer"}`)},
	}}
	err := CheckPrices(cat)
	e, ok := err.(*UnpricedOffersError)
	if !ok || len(e.OfferIDs) != 2 || e.OfferIDs[0] != "no-consideration" || e.OfferIDs[1] != "no-total" {
		t.Fatalf("CheckPrices = %v, want the two unpriced Trade offers", err)
	}
	if err := CheckPrices(Catalog{Offers: cat.Offers[:1]}, Catalog{Offers: cat.Offers[3:]}); err != nil {
		t.Errorf("priced and non-Trade offers: %v, want nil", err)
	}
}
