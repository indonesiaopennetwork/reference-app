package catalog

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/ion/winroom/bpp/internal/offerterms"
)

// ionVariantCatalog is the catalog of ION's Release 2 example
// (examples/release2/flows/trade/patterns/storefront/v1/catalog_publish_VARIANTS.json):
// the Aurora X1 phone family, four SKUs (black/blue × 256 GB 8 GB / 512 GB
// 12 GB), each with an offer that carries only offerAttributes.price.
func ionVariantCatalog(t *testing.T) Catalog {
	t.Helper()
	raw, err := os.ReadFile("testdata/ion-r2-catalog-publish-variants.json")
	if err != nil {
		t.Fatal(err)
	}
	var msg struct {
		Message struct {
			Catalogs []Catalog `json:"catalogs"`
		} `json:"message"`
	}
	if err := json.Unmarshal(raw, &msg); err != nil {
		t.Fatal(err)
	}
	if len(msg.Message.Catalogs) != 1 || len(msg.Message.Catalogs[0].Resources) != 4 {
		t.Fatalf("example catalog: want 1 catalog of 4 resources, got %+v", msg.Message.Catalogs)
	}
	return msg.Message.Catalogs[0]
}

// editAttrs changes resource i's attributes in place.
func editAttrs(t *testing.T, cat *Catalog, i int, edit func(a map[string]any)) {
	t.Helper()
	var a map[string]any
	if err := json.Unmarshal(cat.Resources[i].ResourceAttributes, &a); err != nil {
		t.Fatal(err)
	}
	edit(a)
	out, err := json.Marshal(a)
	if err != nil {
		t.Fatal(err)
	}
	cat.Resources[i].ResourceAttributes = out
}

func TestIONVariantFamilyPasses(t *testing.T) {
	cat := ionVariantCatalog(t)
	if err := CheckVariants(cat); err != nil {
		t.Fatalf("ION's example family refused: %v", err)
	}
}

func TestBadVariantFamiliesAreRefused(t *testing.T) {
	cases := []struct {
		name string
		edit func(t *testing.T, cat *Catalog)
		want string
	}{
		{"no default", func(t *testing.T, cat *Catalog) {
			editAttrs(t, cat, 0, func(a map[string]any) { a["isDefaultVariant"] = false })
		}, "no default SKU"},
		{"two defaults", func(t *testing.T, cat *Catalog) {
			editAttrs(t, cat, 1, func(a map[string]any) { a["isDefaultVariant"] = true })
		}, "2 default SKUs"},
		{"different groups", func(t *testing.T, cat *Catalog) {
			editAttrs(t, cat, 2, func(a map[string]any) {
				g := a["variantGroups"].([]any)
				g[0], g[1] = g[1], g[0]
				vals := a["variantValues"].([]any)
				vals[0], vals[1] = vals[1], vals[0]
			})
		}, "different variantGroups"},
		{"duplicate combination", func(t *testing.T, cat *Catalog) {
			// SKU 1 (black 512/12) re-coded as SKU 0's combination.
			editAttrs(t, cat, 1, func(a map[string]any) {
				vals := a["variantValues"].([]any)
				vals[1].(map[string]any)["code"] = "256gb"
				vals[2].(map[string]any)["code"] = "8gb"
				a["electronics"].(map[string]any)["storage"].(map[string]any)["unitQuantity"] = 256.0
				a["electronics"].(map[string]any)["ram"].(map[string]any)["unitQuantity"] = 8.0
				vals[1].(map[string]any)["value"] = map[string]any{"id": "256 GB", "en": "256 GB"}
				vals[2].(map[string]any)["value"] = map[string]any{"id": "8 GB", "en": "8 GB"}
			})
		}, "same combination"},
		{"wrong RAM value", func(t *testing.T, cat *Catalog) {
			editAttrs(t, cat, 1, func(a map[string]any) {
				a["electronics"].(map[string]any)["ram"].(map[string]any)["unitQuantity"] = 8.0
			})
		}, `(ram) says "12 GB" / "12 GB", but the product's ram is "8 GB"`},
		{"wrong colour value", func(t *testing.T, cat *Catalog) {
			editAttrs(t, cat, 0, func(a map[string]any) {
				a["physical"].(map[string]any)["appearance"].(map[string]any)["color"] = "Red"
			})
		}, "the product's color is \"Red\""},
		{"options out of group order", func(t *testing.T, cat *Catalog) {
			for i := range cat.Resources {
				editAttrs(t, cat, i, func(a map[string]any) {
					vals := a["variantValues"].([]any)
					vals[1], vals[2] = vals[2], vals[1]
				})
			}
		}, "in group order"},
		{"repeated group id", func(t *testing.T, cat *Catalog) {
			for i := range cat.Resources {
				editAttrs(t, cat, i, func(a map[string]any) {
					g := a["variantGroups"].([]any)
					g[2].(map[string]any)["id"] = "storage"
				})
			}
		}, `group id "storage" twice`},
		{"missing variant fields", func(t *testing.T, cat *Catalog) {
			editAttrs(t, cat, 3, func(a map[string]any) { delete(a, "variantGroups"); delete(a, "isDefaultVariant") })
		}, "variantGroups is required"},
		{"bad code", func(t *testing.T, cat *Catalog) {
			editAttrs(t, cat, 0, func(a map[string]any) {
				a["variantValues"].([]any)[0].(map[string]any)["code"] = "Phantom Black"
			})
		}, `code "Phantom Black"`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cat := ionVariantCatalog(t)
			tc.edit(t, &cat)
			err := CheckVariants(cat)
			var vf *VariantFamilyError
			if !errors.As(err, &vf) {
				t.Fatalf("want a *VariantFamilyError, got %v", err)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error %q does not mention %q", err, tc.want)
			}
		})
	}
}

func TestPlainProductsAreNotVariantChecked(t *testing.T) {
	cat := Catalog{ID: "c", Resources: []Resource{
		{ID: "plain", ResourceAttributes: json.RawMessage(`{"@type":"ion:IONTradeResource","availability":{"status":"IN_STOCK"}}`)},
		{ID: "no-attrs"},
		{ID: "other-type", ResourceAttributes: json.RawMessage(`{"@type":"beckn:RetailResource","resourceStructure":"VARIANT"}`)},
	}}
	if err := CheckVariants(cat); err != nil {
		t.Fatalf("plain products refused: %v", err)
	}
}

func TestWithResourceStructure(t *testing.T) {
	structure := func(raw string) any {
		var a map[string]any
		_ = json.Unmarshal(WithResourceStructure(json.RawMessage(raw)), &a)
		return a["resourceStructure"]
	}
	if got := structure(`{"@type":"ion:IONTradeResource"}`); got != "PLAIN" {
		t.Errorf("plain resource: got %v, want PLAIN", got)
	}
	if got := structure(`{"@type":"ion:IONTradeResource","variantFamilyId":"F1"}`); got != "VARIANT" {
		t.Errorf("family resource: got %v, want VARIANT", got)
	}
	if got := structure(`{"@type":"ion:IONTradeResource","resourceStructure":"BUNDLE"}`); got != "BUNDLE" {
		t.Errorf("stated structure changed to %v", got)
	}
	if got := structure(`{"@type":"beckn:RetailResource"}`); got != nil {
		t.Errorf("non-Trade resource given %v", got)
	}
	if out := WithResourceStructure(nil); out != nil {
		t.Errorf("empty attributes became %s", out)
	}
	// A family member without resourceStructure is still variant-checked.
	cat := Catalog{ID: "c", Resources: []Resource{{ID: "r", ResourceAttributes: json.RawMessage(`{"@type":"ion:IONTradeResource","variantFamilyId":"F1"}`)}}}
	if err := CheckVariants(cat); err == nil || !strings.Contains(err.Error(), "variantGroups is required") {
		t.Errorf("family member without structure not checked: %v", err)
	}
}

// ION's example offers carry only offerAttributes.price: they get a
// consideration from it, pass the price check, and publish the same price.
func TestOffersWithOnlyAPriceGetAConsideration(t *testing.T) {
	cat := ionVariantCatalog(t)
	if err := CheckPrices(cat); err == nil {
		t.Fatal("offers without a consideration passed CheckPrices before FillConsiderations")
	}
	cats := []Catalog{cat}
	FillConsiderations(cats)
	cat = cats[0]
	if err := CheckPrices(cat); err != nil {
		t.Fatalf("after FillConsiderations: %v", err)
	}
	for _, o := range cat.Offers {
		if len(o.Considerations) != 1 || o.Considerations[0].ID != o.ID+"-price" {
			t.Fatalf("offer %s considerations: %+v", o.ID, o.Considerations)
		}
		var given, published struct {
			Price map[string]any `json:"price"`
		}
		_ = json.Unmarshal(o.OfferAttributes, &given)
		var ca map[string]any
		_ = json.Unmarshal(o.Considerations[0].ConsiderationAttributes, &ca)
		if title := ca["breakup"].([]any)[0].(map[string]any)["title"]; title == "" {
			t.Errorf("offer %s price line has no title", o.ID)
		}
		if ca["totalAmount"] != given.Price["value"] || ca["currency"] != "IDR" {
			t.Errorf("offer %s consideration %v, price %v", o.ID, ca, given.Price)
		}
		_ = json.Unmarshal(offersWithPrice([]Offer{o})[0].OfferAttributes, &published)
		if published.Price["value"] != given.Price["value"] {
			t.Errorf("offer %s published price %v, given %v", o.ID, published.Price, given.Price)
		}
	}
	// The 12 GB phone (black 512/12) is 10,999,000.
	for _, o := range cat.Offers {
		if o.ID == "OFFER-AURORA-BLACK-512-12" {
			var ca map[string]any
			_ = json.Unmarshal(o.Considerations[0].ConsiderationAttributes, &ca)
			if ca["totalAmount"] != 10999000.0 {
				t.Errorf("12 GB phone total %v", ca["totalAmount"])
			}
		}
	}
}

func TestConsiderationFromPriceRoundTrips(t *testing.T) {
	attrs := json.RawMessage(`{"@type":"ion:IONTradeOffer","price":{"currency":"IDR","value":90000,"components":[{"type":"UNIT","currency":"IDR","value":100000},{"type":"DISCOUNT","currency":"IDR","value":-10000}]}}`)
	ca, ok := offerterms.ConsiderationFromPrice(attrs, "Shirt")
	if !ok {
		t.Fatal("no consideration")
	}
	var cons map[string]any
	_ = json.Unmarshal(ca, &cons)
	price, ok := offerterms.Price(cons)
	if !ok {
		t.Fatal("no price back")
	}
	got, _ := json.Marshal(price)
	want := `{"components":[{"currency":"IDR","type":"UNIT","value":100000},{"currency":"IDR","type":"DISCOUNT","value":-10000}],"currency":"IDR","value":90000}`
	if string(got) != want {
		t.Errorf("price back:\n got %s\nwant %s", got, want)
	}
	if _, ok := offerterms.ConsiderationFromPrice(json.RawMessage(`{"@type":"ion:IONTradeOffer"}`), "x"); ok {
		t.Error("consideration made without a price")
	}
}
