package packetsvc

import (
	"errors"
	"testing"

	"github.com/remiges-tech/alya/wscutils"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
)

func validInput() PacketInput {
	return PacketInput{
		Title:      "Kos Melati Lt. 1",
		FormatType: "KOS_KOSAN",
		Items: []PacketItemInput{
			{MatchType: "GTIN", MatchValue: "8998866200301", DisplayName: "Indomie Goreng"},
			{MatchType: "TEXT_QUERY", MatchValue: "chitato", DisplayName: "Chitato"},
		},
	}
}

func TestNormalize_AppliesDefaults(t *testing.T) {
	n, err := normalize(validInput())
	if err != nil {
		t.Fatal(err)
	}
	if n.formatType != "KOS_KOSAN" || n.radiusMeters != 3000 || !n.allowNodeAsDelivery {
		t.Fatalf("defaults not applied: %+v", n)
	}
	if len(n.items) != 2 || n.items[1].MatchValue != "chitato" {
		t.Fatalf("items = %+v", n.items)
	}
}

func TestNormalize_Rejections(t *testing.T) {
	cases := map[string]struct {
		mutate func(*PacketInput)
		code   string
	}{
		"bad GTIN check digit": {func(in *PacketInput) { in.Items[0].MatchValue = "8998866200302" }, errInvalidGTIN},
		"duplicate item": {func(in *PacketInput) {
			in.Items = append(in.Items, PacketItemInput{MatchType: "GTIN", MatchValue: " 8998866200301 ", DisplayName: "dup"})
		}, errDuplicateItem},
		"three decimal amount": {func(in *PacketInput) { in.MinBasketValue = 10.005 }, errInvalidAmount},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			in := validInput()
			tc.mutate(&in)
			_, err := normalize(in)
			var ie *InputError
			if !errors.As(err, &ie) || ie.Code != tc.code {
				t.Fatalf("err = %v, want InputError %s", err, tc.code)
			}
		})
	}
}

func TestValidGTIN(t *testing.T) {
	for _, ok := range []string{"8998866200301", "96385074", "036000291452", "10012345678902"} {
		if !validGTIN(ok) {
			t.Errorf("validGTIN(%q) = false, want true", ok)
		}
	}
	for _, bad := range []string{"8998866200300", "12345", "abcdefgh", "899886620030a"} {
		if validGTIN(bad) {
			t.Errorf("validGTIN(%q) = true, want false", bad)
		}
	}
}

func TestStructValidation(t *testing.T) {
	apierr.Init()
	if errs := wscutils.WscValidate(CreatePacketRequest{PacketInput: validInput()}, apierr.ValidationVals); len(errs) != 0 {
		t.Fatalf("valid input rejected: %+v", errs)
	}

	in := validInput()
	in.RadiusMeters = 50
	in.FormatType = "MALL"
	in.Items = nil
	errs := wscutils.WscValidate(CreatePacketRequest{PacketInput: in}, apierr.ValidationVals)
	fields := map[string]bool{}
	for _, e := range errs {
		fields[e.Field] = true
	}
	for _, f := range []string{"RadiusMeters", "FormatType", "Items"} {
		if !fields[f] {
			t.Errorf("expected a validation error on %s, got %+v", f, errs)
		}
	}
}

func TestCoverageChanged(t *testing.T) {
	n, _ := normalize(validInput())
	items := []sqlc.PacketItem{
		{MatchType: "GTIN", MatchValue: "8998866200301"},
		{MatchType: "TEXT_QUERY", MatchValue: "chitato"},
	}
	if coverageChanged(sqlc.Packet{}, items, n) {
		t.Fatal("identical packet reported as coverage change")
	}

	// The radius applies around each buyer at scan time; packets have no location.
	retitled := validInput()
	retitled.Title = "New title"
	retitled.FormatType = "CAFE_TO_HOME"
	retitled.MinBasketValue = 50000
	retitled.RadiusMeters = 5000
	n2, _ := normalize(retitled)
	if coverageChanged(sqlc.Packet{}, items, n2) {
		t.Fatal("title, label, radius or minimum-order edits must not count as coverage change")
	}

	swapped := validInput()
	swapped.Items[1] = PacketItemInput{MatchType: "TEXT_QUERY", MatchValue: "aqua 600ml", DisplayName: "Aqua"}
	n4, _ := normalize(swapped)
	if !coverageChanged(sqlc.Packet{}, items, n4) {
		t.Fatal("a different item must count as coverage change")
	}
}

func TestCheckTransition(t *testing.T) {
	p := sqlc.Packet{Status: StatusActive, Version: 3}
	if err := checkTransition(p, 3, StatusActive); err != nil {
		t.Fatal(err)
	}
	if err := checkTransition(p, 2, StatusActive); !errors.Is(err, ErrVersionConflict) {
		t.Fatalf("stale version: %v", err)
	}
	if err := checkTransition(p, 3, StatusDraft, StatusPaused); !errors.Is(err, ErrInvalidTransition) {
		t.Fatalf("bad transition: %v", err)
	}
	if err := checkTransition(sqlc.Packet{Status: StatusRetired, Version: 1}, 1, StatusActive); !errors.Is(err, ErrRetired) {
		t.Fatalf("retired: %v", err)
	}
}

func TestCheckDeletable(t *testing.T) {
	for _, status := range []string{StatusDraft, StatusPaused, StatusRetired} {
		if err := checkDeletable(sqlc.Packet{Status: status, Version: 4}, 4); err != nil {
			t.Fatalf("%s packet should be deletable: %v", status, err)
		}
	}
	if err := checkDeletable(sqlc.Packet{Status: StatusActive, Version: 4}, 4); !errors.Is(err, ErrPacketActive) {
		t.Fatalf("active packet: %v", err)
	}
	if err := checkDeletable(sqlc.Packet{Status: StatusDraft, Version: 4}, 3); !errors.Is(err, ErrVersionConflict) {
		t.Fatalf("stale version: %v", err)
	}
	// A stale version is reported before the status, as for status changes.
	if err := checkDeletable(sqlc.Packet{Status: StatusActive, Version: 4}, 3); !errors.Is(err, ErrVersionConflict) {
		t.Fatalf("stale version on an active packet: %v", err)
	}
}

func TestNormalize_FormatTypeIsOptional(t *testing.T) {
	in := validInput()
	in.FormatType = ""
	if errs := wscutils.WscValidate(in, apierr.ValidationVals); len(errs) > 0 {
		t.Fatalf("a packet without a format must validate: %+v", errs)
	}
	n, err := normalize(in)
	if err != nil {
		t.Fatal(err)
	}
	if n.formatType != "GENERAL" {
		t.Fatalf("format = %q, want GENERAL", n.formatType)
	}
	in.FormatType = "NOT_A_FORMAT"
	if errs := wscutils.WscValidate(in, apierr.ValidationVals); len(errs) == 0 {
		t.Fatal("an unknown format must still be rejected")
	}
}

// A merchant packet holds only that merchant's products, stores their
// details, and changing the merchant counts as a coverage change.
func TestNormalize_MerchantPacket(t *testing.T) {
	img, price := " https://img/keripik.jpg ", 49950.0
	in := PacketInput{
		Title:    "Paket Keripik",
		Merchant: &Merchant{BppID: " pn.bpp ", ProviderID: "smart-app", Name: "Smart App"},
		Items: []PacketItemInput{{
			MatchType: "ION_SKU", MatchValue: "res-keripik", ImageURL: &img, Price: &price,
			DisplayName: "Keripik Singkong Balado (Spicy Cassava Chips)",
		}},
	}
	n, err := normalize(in)
	if err != nil {
		t.Fatal(err)
	}
	if n.merchant == nil || n.merchant.BppID != "pn.bpp" || n.merchant.ProviderID != "smart-app" {
		t.Fatalf("merchant = %+v", n.merchant)
	}
	it := n.items[0]
	if it.ImageUrl == nil || *it.ImageUrl != "https://img/keripik.jpg" || it.DisplayName != "Keripik Singkong Balado (Spicy Cassava Chips)" {
		t.Fatalf("item = %+v", it)
	}
	if f, _ := it.Price.Float64Value(); !f.Valid || f.Float64 != 49950 {
		t.Fatalf("price = %+v", f)
	}

	// Name and barcode rules are not a merchant's product.
	bad := in
	bad.Items = []PacketItemInput{{MatchType: "TEXT_QUERY", MatchValue: "keripik", DisplayName: "Keripik"}}
	var ie *InputError
	if _, err := normalize(bad); !errors.As(err, &ie) || ie.Code != errNotMerchantProduct {
		t.Fatalf("err = %v, want %s", err, errNotMerchantProduct)
	}

	bpp, prov := "pn.bpp", "smart-app"
	stored := sqlc.Packet{MerchantBppID: &bpp, MerchantProviderID: &prov}
	items := []sqlc.PacketItem{{MatchType: "ION_SKU", MatchValue: "res-keripik"}}
	if coverageChanged(stored, items, n) {
		t.Fatal("same merchant and items is no coverage change")
	}
	other := "toko-lain"
	if !coverageChanged(sqlc.Packet{MerchantBppID: &bpp, MerchantProviderID: &other}, items, n) {
		t.Fatal("a different merchant is a coverage change")
	}
}

func TestNormalize_SellerCatalogItems(t *testing.T) {
	catA, catB := "cat-a", " cat-b "
	in := PacketInput{
		Title:    "Paket",
		Merchant: &Merchant{BppID: "bpp.example", ProviderID: "p1", Name: "Toko"},
		Items: []PacketItemInput{
			{MatchType: "ION_SKU", MatchValue: "res-1", DisplayName: "A", CatalogID: &catA},
			{MatchType: "ION_SKU", MatchValue: "res-1", DisplayName: "B", CatalogID: &catB},
		},
	}
	// Two catalogs may reuse a resource id: both items are kept.
	n, err := normalize(in)
	if err != nil {
		t.Fatal(err)
	}
	if *n.items[0].CatalogID != "cat-a" || *n.items[1].CatalogID != "cat-b" {
		t.Fatalf("catalog ids = %v, %v", *n.items[0].CatalogID, *n.items[1].CatalogID)
	}
	// The same product of the same catalog twice is a duplicate.
	dup := in
	dup.Items = []PacketItemInput{in.Items[0], in.Items[0]}
	var ie *InputError
	if _, err := normalize(dup); !errors.As(err, &ie) || ie.Code != errDuplicateItem {
		t.Fatalf("err = %v, want %s", err, errDuplicateItem)
	}
	// Moving a product to another catalog is a change of products.
	stored := sqlc.Packet{MerchantBppID: &in.Merchant.BppID, MerchantProviderID: &in.Merchant.ProviderID}
	items := []sqlc.PacketItem{
		{MatchType: "ION_SKU", MatchValue: "res-1", CatalogID: &catA},
		{MatchType: "ION_SKU", MatchValue: "res-1", CatalogID: &catA},
	}
	if !coverageChanged(stored, items, n) {
		t.Fatal("a product from another catalog is a change")
	}
}
