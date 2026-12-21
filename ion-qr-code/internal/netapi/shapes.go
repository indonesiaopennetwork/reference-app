package netapi

import (
	"errors"
	"strings"
	"time"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/packetsvc"
)

// The network API's packet shapes (spec/ion-qr.yaml). A seller app names
// each product by its place in its own published catalog: catalog_id +
// resource_id, with the product's name and picture. Prices are never
// stored: buyer apps get them live with a Beckn discover. Internally an item
// is stored as match_type ION_SKU, match_value = resource_id, as the
// console's merchant packets are.

// packetInput is what a seller app sends to create or replace a packet.
type packetInput struct {
	Title               string       `json:"title" validate:"required,max=120"`
	FormatType          string       `json:"format_type" validate:"omitempty,oneof=GENERAL KOS_KOSAN CAFE_TO_HOME APARTMENT_LOBBY WARUNG_B2B CATALOG_WALL"`
	AllowNodeAsDelivery *bool        `json:"allow_node_as_delivery"`
	RadiusMeters        int32        `json:"radius_meters" validate:"omitempty,min=100,max=1000000"`
	MinBasketValue      float64      `json:"min_basket_value" validate:"min=0,max=9999999999.99"`
	Merchant            *merchantIn  `json:"merchant" validate:"required"`
	Items               []packetItem `json:"items" validate:"required,min=1,max=50,dive"`
}

// merchantIn is the packet's merchant: one provider of the seller app.
// bpp_id may be left out: it is always the app that signed.
type merchantIn struct {
	BppID      string `json:"bpp_id" validate:"max=200"`
	ProviderID string `json:"provider_id" validate:"required,max=200"`
	Name       string `json:"name" validate:"required,max=200"`
}

// packetItem is one product, by its place in the seller's catalog.
type packetItem struct {
	CatalogID  string `json:"catalog_id" validate:"required,max=200"`
	ResourceID string `json:"resource_id" validate:"required,max=200"`
	Name       string `json:"name" validate:"required,max=200"`
	ImageURL   string `json:"image_url,omitempty" validate:"omitempty,max=2000,url"`
}

// errMerchantMismatch: merchant.bpp_id names an app other than the signer.
var errMerchantMismatch = errors.New("merchant.bpp_id is not the signing app")

// toService turns a seller app's packet into the packet service's input,
// owned by app.
func (in packetInput) toService(app string) (packetsvc.PacketInput, error) {
	bppID := strings.TrimSpace(in.Merchant.BppID)
	if bppID != "" && bppID != app {
		return packetsvc.PacketInput{}, errMerchantMismatch
	}
	out := packetsvc.PacketInput{
		Title:               in.Title,
		FormatType:          in.FormatType,
		AllowNodeAsDelivery: in.AllowNodeAsDelivery,
		RadiusMeters:        in.RadiusMeters,
		MinBasketValue:      in.MinBasketValue,
		Merchant:            &packetsvc.Merchant{BppID: app, ProviderID: in.Merchant.ProviderID, Name: in.Merchant.Name},
		Items:               make([]packetsvc.PacketItemInput, 0, len(in.Items)),
	}
	for i, it := range in.Items {
		item := packetsvc.PacketItemInput{
			MatchType:   "ION_SKU",
			MatchValue:  it.ResourceID,
			DisplayName: it.Name,
			SortOrder:   int32(i),
		}
		catalogID := it.CatalogID
		item.CatalogID = &catalogID
		if u := strings.TrimSpace(it.ImageURL); u != "" {
			item.ImageURL = &u
		}
		out.Items = append(out.Items, item)
	}
	return out, nil
}

// packet is a packet as the network API returns it.
type packet struct {
	ID                  string    `json:"id"`
	Title               string    `json:"title"`
	FormatType          string    `json:"format_type"`
	AllowNodeAsDelivery bool      `json:"allow_node_as_delivery"`
	RadiusMeters        int32     `json:"radius_meters"`
	MinBasketValue      float64   `json:"min_basket_value"`
	Status              string    `json:"status"`
	Version             int32     `json:"version"`
	CreatedAt           time.Time `json:"created_at"`
	UpdatedAt           time.Time `json:"updated_at"`
	DeepLinkURL         string    `json:"deep_link_url"`
	// Null only for packets saved before packets became merchant-specific.
	Merchant *merchantOut `json:"merchant"`
	// Left out of qr/list_packets.
	Items []packetItemOut `json:"items,omitempty"`
}

type merchantOut struct {
	BppID      string `json:"bpp_id"`
	ProviderID string `json:"provider_id"`
	Name       string `json:"name"`
}

// packetItemOut is a stored item. catalog_id is missing on items the ION
// console saved (it doesn't know the catalog).
type packetItemOut struct {
	CatalogID  *string `json:"catalog_id,omitempty"`
	ResourceID string  `json:"resource_id"`
	Name       string  `json:"name"`
	ImageURL   *string `json:"image_url,omitempty"`
}

// packetWrite answers every change.
type packetWrite struct {
	Packet   packet   `json:"packet"`
	Warnings []string `json:"warnings"`
}

// packetList answers qr/list_packets.
type packetList struct {
	Packets []packet `json:"packets"`
	Total   int64    `json:"total"`
	Page    int      `json:"page"`
	Limit   int      `json:"limit"`
}

func fromService(p packetsvc.PacketResponse) packet {
	out := packet{
		ID: p.ID, Title: p.Title, FormatType: p.FormatType, AllowNodeAsDelivery: p.AllowNodeAsDelivery,
		RadiusMeters: p.RadiusMeters, MinBasketValue: p.MinBasketValue, Status: p.Status, Version: p.Version,
		CreatedAt: p.CreatedAt, UpdatedAt: p.UpdatedAt, DeepLinkURL: p.DeepLinkURL,
	}
	if m := p.Merchant; m != nil {
		out.Merchant = &merchantOut{BppID: m.BppID, ProviderID: m.ProviderID, Name: m.Name}
	}
	if p.Items != nil {
		out.Items = make([]packetItemOut, 0, len(p.Items))
		for _, it := range p.Items {
			// Only a merchant's own products (ION_SKU) have a resource id;
			// GTIN and text items of old console packets have none.
			if it.MatchType != "ION_SKU" {
				continue
			}
			out.Items = append(out.Items, packetItemOut{
				CatalogID: it.CatalogID, ResourceID: it.MatchValue, Name: it.DisplayName, ImageURL: it.ImageURL,
			})
		}
	}
	return out
}

func writeFromService(w packetsvc.PacketWriteResponse) packetWrite {
	warnings := w.Warnings
	if warnings == nil {
		warnings = []string{}
	}
	return packetWrite{Packet: fromService(w.Packet), Warnings: warnings}
}

func listFromService(l packetsvc.PacketListResponse) packetList {
	out := packetList{Packets: make([]packet, 0, len(l.Packets)), Total: l.Total, Page: l.Page, Limit: l.Limit}
	for _, p := range l.Packets {
		out.Packets = append(out.Packets, fromService(p))
	}
	return out
}

// networkInputError renames the packet service's item fields to the
// network API's: match_value is the item's resource_id.
func networkInputError(err error) error {
	var inputErr *packetsvc.InputError
	if errors.As(err, &inputErr) && strings.HasSuffix(inputErr.Field, ".match_value") {
		e := *inputErr
		e.Field = strings.TrimSuffix(e.Field, ".match_value") + ".resource_id"
		return &e
	}
	return err
}
