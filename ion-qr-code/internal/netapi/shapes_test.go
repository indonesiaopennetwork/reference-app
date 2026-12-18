package netapi

import (
	"errors"
	"testing"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/packetsvc"
)

func sellerPacket() packetInput {
	return packetInput{
		Title:    "Kos Melati",
		Merchant: &merchantIn{ProviderID: "toko-budi-01", Name: "Toko Budi"},
		Items: []packetItem{
			{CatalogID: "cat-a", ResourceID: "res-1", Name: "Keripik", ImageURL: " https://img.example/1.jpg "},
			{CatalogID: "cat-b", ResourceID: "res-1", Name: "Keripik (B)"},
		},
	}
}

func TestToService(t *testing.T) {
	in, err := sellerPacket().toService("bpp.example")
	if err != nil {
		t.Fatal(err)
	}
	if m := in.Merchant; m == nil || m.BppID != "bpp.example" || m.ProviderID != "toko-budi-01" || m.Name != "Toko Budi" {
		t.Fatalf("merchant = %+v", in.Merchant)
	}
	if len(in.Items) != 2 {
		t.Fatalf("items = %d", len(in.Items))
	}
	a, b := in.Items[0], in.Items[1]
	if a.MatchType != "ION_SKU" || a.MatchValue != "res-1" || a.DisplayName != "Keripik" || a.SortOrder != 0 ||
		*a.CatalogID != "cat-a" || a.ImageURL == nil || *a.ImageURL != "https://img.example/1.jpg" || a.Price != nil {
		t.Fatalf("item 0 = %+v", a)
	}
	if b.SortOrder != 1 || *b.CatalogID != "cat-b" || b.ImageURL != nil {
		t.Fatalf("item 1 = %+v", b)
	}

	// merchant.bpp_id may be sent, but only as the signing app.
	p := sellerPacket()
	p.Merchant.BppID = "bpp.example"
	if _, err := p.toService("bpp.example"); err != nil {
		t.Fatalf("own bpp_id: %v", err)
	}
	p.Merchant.BppID = "bpp.other"
	if _, err := p.toService("bpp.example"); !errors.Is(err, errMerchantMismatch) {
		t.Fatalf("other bpp_id: err = %v, want errMerchantMismatch", err)
	}
}

func TestFromService(t *testing.T) {
	cat, img := "cat-a", "https://img.example/1.jpg"
	price := 5000.0
	out := fromService(packetsvc.PacketResponse{
		ID: "abcdefabcdef", TenantID: "bpp.example", CreatedBy: "bpp.example", Status: "ACTIVE", Version: 2,
		Merchant: &packetsvc.Merchant{BppID: "bpp.example", ProviderID: "p1", Name: "Toko"},
		Items: []packetsvc.PacketItemResponse{
			{MatchType: "ION_SKU", MatchValue: "res-1", DisplayName: "Keripik", CatalogID: &cat, ImageURL: &img, Price: &price},
			{MatchType: "GTIN", MatchValue: "8991002101012", DisplayName: "Old item"},
		},
	})
	if out.Merchant == nil || out.Merchant.BppID != "bpp.example" || out.Status != "ACTIVE" || out.Version != 2 {
		t.Fatalf("packet = %+v", out)
	}
	if len(out.Items) != 1 {
		t.Fatalf("items = %+v, want only the ION_SKU one", out.Items)
	}
	if it := out.Items[0]; *it.CatalogID != "cat-a" || it.ResourceID != "res-1" || it.Name != "Keripik" || *it.ImageURL != img {
		t.Fatalf("item = %+v", it)
	}

	// A list row has no items, and the answer leaves them out.
	if row := fromService(packetsvc.PacketResponse{ID: "abcdefabcdef"}); row.Items != nil {
		t.Fatalf("list row items = %+v, want nil", row.Items)
	}
}

func TestNetworkInputError(t *testing.T) {
	err := networkInputError(&packetsvc.InputError{Code: "DUPLICATE_ITEM", Field: "items[1].match_value"})
	var inputErr *packetsvc.InputError
	if !errors.As(err, &inputErr) || inputErr.Field != "items[1].resource_id" {
		t.Fatalf("err = %v", err)
	}
	other := errors.New("db down")
	if networkInputError(other) != other {
		t.Fatal("other errors must pass through")
	}
}
