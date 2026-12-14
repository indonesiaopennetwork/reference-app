package qrsvc

import (
	"encoding/json"
	"testing"
)

// browseFixture: the OLEH-OLEH catalog (one product tagged City=Bali, one
// untagged) and another merchant whose product name mentions OLEH-OLEH, as a
// discover for "OLEH-OLEH" returns them.
const browseFixture = `{"message":{"catalogs":[
 {"bppId":"pn.bpp","provider":{"id":"provider-oleh-oleh","descriptor":{"name":"OLEH-OLEH"}},
  "resources":[
   {"id":"pie-susu-legong","descriptor":{"name":"Pie Susu Legong","shortDesc":"Pie susu oleh-oleh khas Bali"},
    "resourceAttributes":{"additionalAttributes":[{"name":"Artisan","value":"Legong"},{"name":"City","value":" Bali "}]}},
   {"id":"bolu-meranti","descriptor":{"name":"Medan Bolu Meranti 600g"},"resourceAttributes":{"crc":"TRC-food-bev"}}],
  "offers":[
   {"id":"o1","resourceIds":["pie-susu-legong"],"considerations":[{"considerationAttributes":{"currency":"IDR","totalAmount":38850}}]},
   {"id":"o2","resourceIds":["bolu-meranti"],"considerations":[{"considerationAttributes":{"currency":"IDR","totalAmount":133200}}]}]},
 {"bppId":"pn.bpp","provider":{"id":"provider-other","descriptor":{"name":"Toko Lain"}},
  "resources":[{"id":"hamper","descriptor":{"name":"Hamper OLEH-OLEH Nusantara"}}],
  "offers":[{"id":"o3","resourceIds":["hamper"],"considerations":[{"considerationAttributes":{"currency":"IDR","totalAmount":50000}}]}]}
]}}`

func TestCollectProductsBrowseMode(t *testing.T) {
	var resp discoverResponse
	if err := json.Unmarshal([]byte(browseFixture), &resp); err != nil {
		t.Fatal(err)
	}

	// Browse: no words, merchant name only -> that merchant's whole catalog.
	got := collectProducts(resp, "", true, MerchantFilter{ProviderName: "oleh-oleh"}, nil, nil, false, 0)
	if len(got) != 2 {
		t.Fatalf("browse returned %d products, want 2 (only OLEH-OLEH's): %+v", len(got), got)
	}
	byID := map[string]ProductResult{}
	for _, p := range got {
		if p.ProviderID != "provider-oleh-oleh" {
			t.Errorf("browse returned %s from %s", p.ResourceID, p.ProviderID)
		}
		byID[p.ResourceID] = p
	}
	if c := byID["pie-susu-legong"].City; c != "Bali" {
		t.Errorf("tagged product city = %q, want Bali", c)
	}
	if c := byID["bolu-meranti"].City; c != "" {
		t.Errorf("untagged product city = %q, want empty", c)
	}

	// Ordinary search still filters by the words.
	got = collectProducts(resp, "pie", false, MerchantFilter{}, nil, nil, false, 0)
	if len(got) != 1 || got[0].ResourceID != "pie-susu-legong" {
		t.Errorf("search for pie returned %+v", got)
	}
}

func TestCityTag(t *testing.T) {
	for _, tc := range []struct{ attrs, want string }{
		{`{"additionalAttributes":[{"name":"City","value":"Bali"}]}`, "Bali"},
		{`{"additionalAttributes":[{"name":"kota","value":"Medan"}]}`, "Medan"},
		{`{"additionalAttributes":[{"name":"Province","value":"Bali"}]}`, ""},
		{`{"additionalAttributes":[{"name":"City","value":12}]}`, ""},
		{`{"crc":"TRC"}`, ""},
		{``, ""},
	} {
		if got := cityTag([]byte(tc.attrs)); got != tc.want {
			t.Errorf("cityTag(%s) = %q, want %q", tc.attrs, got, tc.want)
		}
	}
}
