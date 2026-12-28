package packetsvc

import (
	"time"

	"github.com/google/uuid"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/coverage"
)

// Packet statuses (packet.status CHECK constraint).
const (
	StatusDraft   = "DRAFT"
	StatusActive  = "ACTIVE"
	StatusPaused  = "PAUSED"
	StatusRetired = "RETIRED"
)

// Defaults applied when the request omits a field (mirroring the column defaults).
const (
	defaultFormatType   = "GENERAL"
	defaultRadiusMeters = 3000

	defaultPageSize = 20
	maxPageSize     = 100
)

// ---------------------------------------------------------------------------
// Requests (the "data" of the alya request envelope)
// ---------------------------------------------------------------------------

// PacketInput is the editable part of a packet, shared by create and update.
// Updates replace the whole packet, items included. A packet has no
// location: the same QR can be scanned anywhere, and the buyer app looks for
// merchants around the scanning phone.
type PacketInput struct {
	Title string `json:"title" validate:"required,max=120"`
	// Optional label for the kind of spot (poster, lists); changes no
	// behaviour. Default GENERAL.
	FormatType string `json:"format_type" validate:"omitempty,oneof=GENERAL KOS_KOSAN CAFE_TO_HOME APARTMENT_LOBBY WARUNG_B2B CATALOG_WALL"`
	// Whether delivery to the buyer's location is offered (self pickup
	// always is). Default true.
	AllowNodeAsDelivery *bool `json:"allow_node_as_delivery"`
	// How far from the scanning buyer a merchant may be. Default 3000.
	RadiusMeters int32 `json:"radius_meters" validate:"omitempty,min=100,max=1000000"`
	// The minimum product subtotal (IDR, before delivery) a buyer's order
	// must reach; at most 2 decimals.
	MinBasketValue float64 `json:"min_basket_value" validate:"min=0,max=9999999999.99"`
	// The merchant whose products the packet holds. When set, every item is
	// that merchant's own product (ION_SKU, match_value = its Beckn resource
	// id) and buyers can only order from that merchant. Omitted only by
	// packets saved before packets became merchant-specific.
	Merchant *Merchant         `json:"merchant" validate:"omitempty"`
	Items    []PacketItemInput `json:"items" validate:"required,min=1,max=50,dive"`
}

// Merchant is one seller on the network: a provider of a BPP.
type Merchant struct {
	BppID      string `json:"bpp_id" validate:"required,max=200"`
	ProviderID string `json:"provider_id" validate:"required,max=200"`
	Name       string `json:"name" validate:"max=200"`
}

// PacketItemInput is one item a buyer can choose from. The buyer picks
// quantities at checkout; the chosen merchant must stock every item.
type PacketItemInput struct {
	MatchType   string `json:"match_type" validate:"required,oneof=GTIN ION_SKU TEXT_QUERY"`
	MatchValue  string `json:"match_value" validate:"required,max=200"`
	DisplayName string `json:"display_name" validate:"required,max=200"`
	SortOrder   int32  `json:"sort_order" validate:"min=0,max=10000"`
	// The product's picture and its price (IDR) when it was picked; shown in
	// the console. The price a buyer pays comes from the merchant at scan time.
	ImageURL *string  `json:"image_url" validate:"omitempty,max=2000"`
	Price    *float64 `json:"price" validate:"omitempty,min=0,max=999999999999.99"`
	// The seller's published catalog that holds the product (seller
	// packets, ION_SKU items). With the merchant's bpp_id and match_value
	// (the resource id) it names exactly one product on the network.
	CatalogID *string `json:"catalog_id" validate:"omitempty,max=200"`
}

// CreatePacketRequest is POST /api/v1/packets.
type CreatePacketRequest struct {
	PacketInput
}

// UpdatePacketRequest is PUT /api/v1/packets/:id.
type UpdatePacketRequest struct {
	PacketInput
	// The version the caller last read (optimistic locking).
	Version int32 `json:"version" validate:"required,min=1"`
}

// VersionRequest is the body of the status actions (validate/pause/retire).
type VersionRequest struct {
	Version int32 `json:"version" validate:"required,min=1"`
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

// PacketResponse is a packet as returned by every packet API.
type PacketResponse struct {
	ID                  string    `json:"id"`
	TenantID            string    `json:"tenant_id"`
	Title               string    `json:"title"`
	FormatType          string    `json:"format_type"`
	AllowNodeAsDelivery bool      `json:"allow_node_as_delivery"`
	RadiusMeters        int32     `json:"radius_meters"`
	MinBasketValue      float64   `json:"min_basket_value"`
	Status              string    `json:"status"`
	Version             int32     `json:"version"`
	CreatedBy           string    `json:"created_by"`
	CreatedAt           time.Time `json:"created_at"`
	UpdatedAt           time.Time `json:"updated_at"`
	// The URL the packet's QR code encodes ({PUBLIC_BASE_URL}/p/{id}).
	DeepLinkURL string `json:"deep_link_url"`
	// The packet's merchant; null for packets saved before packets became
	// merchant-specific.
	Merchant *Merchant `json:"merchant"`
	// Omitted in list responses.
	Items []PacketItemResponse `json:"items,omitempty"`
	// Set by the admin API: false when another app (a seller app) made the
	// packet. The console can then pause, resume, retire or delete it, but
	// only that app edits it.
	Editable *bool `json:"editable,omitempty"`
}

// PacketItemResponse is one stored packet item.
type PacketItemResponse struct {
	ID          uuid.UUID `json:"id"`
	MatchType   string    `json:"match_type"`
	MatchValue  string    `json:"match_value"`
	DisplayName string    `json:"display_name"`
	SortOrder   int32     `json:"sort_order"`
	ImageURL    *string   `json:"image_url"`
	Price       *float64  `json:"price"`
	// Set on seller packets' items; null otherwise.
	CatalogID *string `json:"catalog_id"`
}

// PacketWriteResponse answers create/update/status actions.
type PacketWriteResponse struct {
	Packet PacketResponse `json:"packet"`
	// Merchants on the network that stock every item; null when not checked
	// (no buyer app configured or reachable, or the items didn't change).
	Coverage *coverage.Result `json:"coverage"`
	// Human-readable notes, e.g. why a packet was saved as DRAFT.
	Warnings []string `json:"warnings"`
}

// PacketListResponse answers GET /api/v1/packets.
type PacketListResponse struct {
	Packets []PacketResponse `json:"packets"`
	// Total matching rows across all pages.
	Total int64 `json:"total"`
	Page  int   `json:"page"`
	Limit int   `json:"limit"`
}

// DeleteResponse answers DELETE /api/v1/packets/:id.
type DeleteResponse struct {
	ID      string `json:"id"`
	Deleted bool   `json:"deleted"`
}
