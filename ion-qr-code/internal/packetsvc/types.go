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
	RadiusMeters int32 `json:"radius_meters" validate:"omitempty,min=100,max=25000"`
	// The minimum product subtotal (IDR, before delivery) a buyer's order
	// must reach; at most 2 decimals.
	MinBasketValue float64           `json:"min_basket_value" validate:"min=0,max=9999999999.99"`
	Items          []PacketItemInput `json:"items" validate:"required,min=1,max=50,dive"`
}

// PacketItemInput is one item a buyer can choose from. The buyer picks
// quantities at checkout; the chosen merchant must stock every item.
type PacketItemInput struct {
	MatchType   string `json:"match_type" validate:"required,oneof=GTIN ION_SKU TEXT_QUERY"`
	MatchValue  string `json:"match_value" validate:"required,max=200"`
	DisplayName string `json:"display_name" validate:"required,max=200"`
	SortOrder   int32  `json:"sort_order" validate:"min=0,max=10000"`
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
	// Omitted in list responses.
	Items []PacketItemResponse `json:"items,omitempty"`
}

// PacketItemResponse is one stored packet item.
type PacketItemResponse struct {
	ID          uuid.UUID `json:"id"`
	MatchType   string    `json:"match_type"`
	MatchValue  string    `json:"match_value"`
	DisplayName string    `json:"display_name"`
	SortOrder   int32     `json:"sort_order"`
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
