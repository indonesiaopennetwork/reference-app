package qrsvc

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/ion/winroom/bpp/internal/auth"
	"github.com/ion/winroom/bpp/internal/config"
)

// Handler serves the dashboard's QR packet API (/api/v1/qr/...). Every
// route sits behind auth.RequireSeller and works on the seller's own
// provider only.
type Handler struct {
	pool   *pgxpool.Pool
	cfg    *config.Config
	lh     *logharbour.Logger
	client *client
}

func NewHandler(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *Handler {
	h := &Handler{pool: pool, cfg: cfg, lh: lh, client: newClient(cfg.BppCallerURL, cfg.BppID, cfg.BppURI)}
	if pool != nil {
		h.client.record = h.recordMessage
	}
	return h
}

// Register mounts the routes on g (already behind auth.RequireSeller).
func (h *Handler) Register(g *gin.RouterGroup) {
	qr := g.Group("/qr")
	qr.GET("/products", h.HandleProducts)
	qr.GET("/packets", h.HandleList)
	qr.POST("/packets", h.HandleCreate)
	qr.GET("/packets/:id", h.HandleGet)
	qr.PUT("/packets/:id", h.HandleUpdate)
	qr.POST("/packets/:id/publish", h.transition(actionPublish))
	qr.POST("/packets/:id/pause", h.transition(actionPause))
	qr.POST("/packets/:id/retire", h.transition(actionRetire))
	qr.DELETE("/packets/:id", h.HandleDelete)
	qr.GET("/packets/:id/image", h.HandleImage)
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

// Packet is a packet as the dashboard sees it: the QR service's packet, with
// each item's catalog id as this BPP stores it (without the "<bppId>/"
// prefix catalogs carry on the network).
type Packet struct {
	ID                  string    `json:"id"`
	Title               string    `json:"title"`
	FormatType          string    `json:"format_type"`
	AllowNodeAsDelivery bool      `json:"allow_node_as_delivery"`
	RadiusMeters        int       `json:"radius_meters"`
	MinBasketValue      float64   `json:"min_basket_value"`
	Status              string    `json:"status"`
	Version             int       `json:"version"`
	CreatedAt           time.Time `json:"created_at"`
	UpdatedAt           time.Time `json:"updated_at"`
	DeepLinkURL         string    `json:"deep_link_url"`
	Merchant            *Merchant `json:"merchant"`
	Items               []Item    `json:"items,omitempty"`
}

type Merchant struct {
	BppID      string `json:"bpp_id,omitempty"`
	ProviderID string `json:"provider_id"`
	Name       string `json:"name"`
}

type Item struct {
	CatalogID  string `json:"catalog_id"`
	ResourceID string `json:"resource_id"`
	Name       string `json:"name"`
	ImageURL   string `json:"image_url,omitempty"`
}

// PacketForm is what the dashboard sends to create or change a packet: the
// settings and the chosen products, by catalog and resource id. Names and
// pictures are read from this BPP's own catalog.
type PacketForm struct {
	Title               string     `json:"title" binding:"required,max=120"`
	FormatType          string     `json:"format_type"`
	AllowNodeAsDelivery *bool      `json:"allow_node_as_delivery"`
	RadiusMeters        int        `json:"radius_meters"`
	MinBasketValue      float64    `json:"min_basket_value"`
	Items               []ItemPick `json:"items" binding:"required,min=1,max=50,dive"`
	// The version last read; update only.
	Version int `json:"version"`
}

type ItemPick struct {
	CatalogID  string `json:"catalog_id" binding:"required"`
	ResourceID string `json:"resource_id" binding:"required"`
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

// Product is one of the seller's products that can go in a packet.
type Product struct {
	CatalogID   string `json:"catalog_id"`
	CatalogName string `json:"catalog_name"`
	// Whether the catalog was published to the network: buyers find only
	// published products.
	Published  bool   `json:"published"`
	ResourceID string `json:"resource_id"`
	Name       string `json:"name"`
	ImageURL   string `json:"image_url,omitempty"`
}

const productsSQL = `
	SELECT r.catalog_id, COALESCE(c.descriptor_name, r.catalog_id),
	       c.network_published_at IS NOT NULL AND c.is_active,
	       r.id, COALESCE(r.descriptor_name, r.id),
	       COALESCE(NULLIF(r.descriptor_thumbnail_image, ''), r.descriptor_media_files->0->>'uri', '')
	FROM resources r
	JOIN catalogs c ON c.id = r.catalog_id AND c.bpp_id = r.bpp_id
	WHERE r.bpp_id = $1 AND c.provider_id = $2
	  AND r.deleted_at IS NULL AND c.deleted_at IS NULL`

// HandleProducts lists the seller's products (GET /qr/products?search=).
func (h *Handler) HandleProducts(c *gin.Context) {
	search := strings.TrimSpace(c.Query("search"))
	rows, err := h.pool.Query(c.Request.Context(), productsSQL+`
		  AND ($3 = '' OR r.descriptor_name ILIKE '%' || $3 || '%' OR r.id ILIKE '%' || $3 || '%')
		ORDER BY c.descriptor_name, r.descriptor_name
		LIMIT 500`, h.cfg.BppID, auth.ProviderIDFromContext(c), search)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer rows.Close()
	items := []Product{}
	for rows.Next() {
		var p Product
		if err := rows.Scan(&p.CatalogID, &p.CatalogName, &p.Published, &p.ResourceID, &p.Name, &p.ImageURL); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		p.ImageURL = webURL(p.ImageURL)
		items = append(items, p)
	}
	if err := rows.Err(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// pickedProducts reads the chosen products from the seller's catalogs, in
// the order chosen. A product that isn't the seller's is an error.
func (h *Handler) pickedProducts(ctx context.Context, provider string, picks []ItemPick) ([]Product, error) {
	catalogs := make([]string, len(picks))
	resources := make([]string, len(picks))
	for i, p := range picks {
		catalogs[i], resources[i] = p.CatalogID, p.ResourceID
	}
	rows, err := h.pool.Query(ctx, productsSQL+`
		  AND (r.catalog_id, r.id) IN (SELECT * FROM unnest($3::text[], $4::text[]))`,
		h.cfg.BppID, provider, catalogs, resources)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	found := map[ItemPick]Product{}
	for rows.Next() {
		var p Product
		if err := rows.Scan(&p.CatalogID, &p.CatalogName, &p.Published, &p.ResourceID, &p.Name, &p.ImageURL); err != nil {
			return nil, err
		}
		found[ItemPick{p.CatalogID, p.ResourceID}] = p
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make([]Product, 0, len(picks))
	for _, pick := range picks {
		p, ok := found[pick]
		if !ok {
			return nil, &callError{Status: http.StatusBadRequest, Code: "PRODUCT_NOT_FOUND",
				Message: "not one of your products: " + pick.CatalogID + " / " + pick.ResourceID}
		}
		out = append(out, p)
	}
	return out, nil
}

// providerName is the seller's provider name (its id when it has none).
func (h *Handler) providerName(ctx context.Context, provider string) string {
	var name string
	err := h.pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(descriptor_name, ''), id) FROM providers WHERE id = $1 AND bpp_id = $2`,
		provider, h.cfg.BppID).Scan(&name)
	if err != nil || name == "" {
		return provider
	}
	return name
}

// webURL keeps an absolute http(s) link and drops anything else (the QR
// service accepts only links).
func webURL(s string) string {
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	return u.String()
}

// ---------------------------------------------------------------------------
// Packets
// ---------------------------------------------------------------------------

// HandleList lists the seller's packets, newest first (GET /qr/packets).
// The QR service lists the whole BPP's packets; only this seller's are kept.
func (h *Handler) HandleList(c *gin.Context) {
	provider := auth.ProviderIDFromContext(c)
	out := []Packet{}
	const limit, maxPages = 100, 20
	for page := 1; page <= maxPages; page++ {
		var list struct {
			Packets []Packet `json:"packets"`
			Total   int      `json:"total"`
		}
		if !h.call(c, actionList, map[string]any{"page": page, "limit": limit}, &list) {
			return
		}
		for _, p := range list.Packets {
			if p.Merchant != nil && p.Merchant.ProviderID == provider {
				out = append(out, p)
			}
		}
		if page*limit >= list.Total {
			break
		}
	}
	c.JSON(http.StatusOK, gin.H{"items": out})
}

// HandleGet reads one of the seller's packets (GET /qr/packets/:id).
func (h *Handler) HandleGet(c *gin.Context) {
	p, ok := h.ownPacket(c)
	if !ok {
		return
	}
	c.JSON(http.StatusOK, p)
}

// HandleCreate creates a packet as DRAFT (POST /qr/packets).
func (h *Handler) HandleCreate(c *gin.Context) {
	var f PacketForm
	if err := c.ShouldBindJSON(&f); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "code": "INVALID_REQUEST"})
		return
	}
	msg, ok := h.packetMessage(c, f)
	if !ok {
		return
	}
	var w struct {
		Packet Packet `json:"packet"`
	}
	if !h.call(c, actionCreate, msg, &w) {
		return
	}
	c.JSON(http.StatusCreated, h.local(w.Packet))
}

// HandleUpdate replaces one of the seller's packets (PUT /qr/packets/:id).
// An ACTIVE packet stays ACTIVE.
func (h *Handler) HandleUpdate(c *gin.Context) {
	var f PacketForm
	if err := c.ShouldBindJSON(&f); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "code": "INVALID_REQUEST"})
		return
	}
	if _, ok := h.ownPacket(c); !ok {
		return
	}
	msg, ok := h.packetMessage(c, f)
	if !ok {
		return
	}
	msg["packet_id"], msg["version"] = c.Param("id"), f.Version
	var w struct {
		Packet Packet `json:"packet"`
	}
	if !h.call(c, actionUpdate, msg, &w) {
		return
	}
	c.JSON(http.StatusOK, h.local(w.Packet))
}

// versionBody is the body of publish, pause and retire.
type versionBody struct {
	Version int `json:"version" binding:"required,min=1"`
}

// transition serves publish, pause and retire (POST /qr/packets/:id/...).
func (h *Handler) transition(action string) gin.HandlerFunc {
	return func(c *gin.Context) {
		var b versionBody
		if err := c.ShouldBindJSON(&b); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "code": "INVALID_REQUEST"})
			return
		}
		if _, ok := h.ownPacket(c); !ok {
			return
		}
		var w struct {
			Packet Packet `json:"packet"`
		}
		if !h.call(c, action, map[string]any{"packet_id": c.Param("id"), "version": b.Version}, &w) {
			return
		}
		c.JSON(http.StatusOK, h.local(w.Packet))
	}
}

// HandleDelete deletes a packet that isn't ACTIVE (DELETE
// /qr/packets/:id?version=N).
func (h *Handler) HandleDelete(c *gin.Context) {
	version, err := strconv.Atoi(c.Query("version"))
	if err != nil || version < 1 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "version is required", "code": "INVALID_REQUEST"})
		return
	}
	if _, ok := h.ownPacket(c); !ok {
		return
	}
	if !h.call(c, actionDelete, map[string]any{"packet_id": c.Param("id"), "version": version}, nil) {
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": c.Param("id"), "deleted": true})
}

// HandleImage returns a packet's QR code (GET
// /qr/packets/:id/image?format=png|svg&size=): {packet_id, deep_link_url,
// format, content_type, image_base64}.
func (h *Handler) HandleImage(c *gin.Context) {
	if _, ok := h.ownPacket(c); !ok {
		return
	}
	msg := map[string]any{"packet_id": c.Param("id")}
	if f := c.Query("format"); f == "svg" || f == "png" {
		msg["format"] = f
	}
	if s, err := strconv.Atoi(c.Query("size")); err == nil && s >= 128 && s <= 2048 {
		msg["size"] = s
	}
	var img json.RawMessage
	if !h.call(c, actionImage, msg, &img) {
		return
	}
	c.Data(http.StatusOK, "application/json", img)
}

// ownPacket reads the :id packet and checks it is the seller's. Another
// seller's packet is reported as not found.
func (h *Handler) ownPacket(c *gin.Context) (Packet, bool) {
	var p Packet
	if !h.call(c, actionGet, map[string]any{"packet_id": strings.ToLower(strings.TrimSpace(c.Param("id")))}, &p) {
		return Packet{}, false
	}
	if p.Merchant == nil || p.Merchant.ProviderID != auth.ProviderIDFromContext(c) {
		c.JSON(http.StatusNotFound, gin.H{"error": "packet not found", "code": "PACKET_NOT_FOUND"})
		return Packet{}, false
	}
	return h.local(p), true
}

// packetMessage builds the network packet from the form: the seller's
// provider as the merchant and the chosen products, read from the BPP's own
// catalog. Catalog ids go out as published on the network ("<bppId>/<id>").
func (h *Handler) packetMessage(c *gin.Context, f PacketForm) (map[string]any, bool) {
	ctx := c.Request.Context()
	provider := auth.ProviderIDFromContext(c)
	products, err := h.pickedProducts(ctx, provider, f.Items)
	if err != nil {
		h.writeError(c, err)
		return nil, false
	}
	items := make([]map[string]any, 0, len(products))
	for _, p := range products {
		item := map[string]any{"catalog_id": h.cfg.BppID + "/" + p.CatalogID, "resource_id": p.ResourceID, "name": p.Name}
		if u := webURL(p.ImageURL); u != "" {
			item["image_url"] = u
		}
		items = append(items, item)
	}
	msg := map[string]any{
		"title":            strings.TrimSpace(f.Title),
		"merchant":         map[string]any{"provider_id": provider, "name": h.providerName(ctx, provider)},
		"items":            items,
		"min_basket_value": f.MinBasketValue,
	}
	if f.FormatType != "" {
		msg["format_type"] = f.FormatType
	}
	if f.AllowNodeAsDelivery != nil {
		msg["allow_node_as_delivery"] = *f.AllowNodeAsDelivery
	}
	if f.RadiusMeters != 0 {
		msg["radius_meters"] = f.RadiusMeters
	}
	return msg, true
}

// local strips the "<bppId>/" network prefix from the items' catalog ids.
func (h *Handler) local(p Packet) Packet {
	prefix := h.cfg.BppID + "/"
	for i := range p.Items {
		p.Items[i].CatalogID = strings.TrimPrefix(p.Items[i].CatalogID, prefix)
	}
	return p
}

// call sends one qr/* message, writing the error answer itself on failure.
func (h *Handler) call(c *gin.Context, action string, message, out any) bool {
	ctx := withProvider(c.Request.Context(), auth.ProviderIDFromContext(c))
	if err := h.client.call(ctx, action, message, out); err != nil {
		h.writeError(c, err)
		return false
	}
	return true
}

func (h *Handler) writeError(c *gin.Context, err error) {
	var ce *callError
	if errors.As(err, &ce) {
		if ce.Status >= 500 {
			h.lh.WithModule("qrsvc").Warn().Error(err).Log("QR service call failed")
		}
		c.JSON(ce.Status, gin.H{"error": ce.Message, "code": ce.Code})
		return
	}
	h.lh.WithModule("qrsvc").Err().Error(err).Log("QR packet request failed")
	c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
}
