package netapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/alya/wscutils"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/botfilter"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/ordersvc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/packetsvc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/qrimage"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/ratelimit"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/scansvc"
)

// maxBodyBytes caps a network message (a 50-item packet fits easily).
const maxBodyBytes = 64 << 10

// Gin context keys set by identify.
const (
	keyApp     = "netapi.app"
	keySide    = "netapi.side"
	keyMessage = "netapi.message"
)

// Handler serves the network API.
type Handler struct {
	cfg     *config.Config
	lh      *logharbour.Logger
	apps    func(c *gin.Context, id string) (bool, error)
	packets *packetsvc.Service
	scans   *scansvc.Service
	orders  *ordersvc.Service
	// scanLimiter caps scans per packet, as for POST /api/v1/scans.
	scanLimiter *ratelimit.Limiter
}

// NewHandler builds the network API handler.
func NewHandler(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger, packets *packetsvc.Service,
	scans *scansvc.Service, orders *ordersvc.Service, scanLimiter *ratelimit.Limiter) *Handler {
	q := sqlc.New(pool)
	return &Handler{
		cfg: cfg, lh: lh, packets: packets, scans: scans, orders: orders, scanLimiter: scanLimiter,
		apps: func(c *gin.Context, id string) (bool, error) { return q.EnsureNetworkApp(c.Request.Context(), id) },
	}
}

// Register mounts every action on r as POST /{action}.
func (h *Handler) Register(r gin.IRoutes) {
	handlers := map[string]gin.HandlerFunc{
		ActionCreatePacket:  h.createPacket,
		ActionUpdatePacket:  h.updatePacket,
		ActionPublishPacket: h.transition(h.packets.Publish),
		ActionPausePacket:   h.transition(h.packets.Pause),
		ActionRetirePacket:  h.transition(h.packets.Retire),
		ActionDeletePacket:  h.deletePacket,
		ActionGetPacket:     h.getPacket,
		ActionListPackets:   h.listPackets,
		ActionGetQRImage:    h.getQRImage,
		ActionReportScan:    h.reportScan,
		ActionReportOrder:   h.reportOrder,
	}
	for _, action := range Actions {
		r.POST("/"+action, h.identify(action), handlers[action])
	}
}

// identify reads the network message, checks its context and who signed
// it, works out the app's side (a seller app names context.bppId, a buyer
// app context.bapId), checks that side may send the action, makes sure the
// app may use qr-service, and leaves the app, its side and the message for
// the action handler.
func (h *Handler) identify(action string) gin.HandlerFunc {
	return func(c *gin.Context) {
		body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, maxBodyBytes))
		if err != nil {
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgInvalidJSON, wscutils.ErrcodeInvalidJson)
			return
		}
		var req Request
		dec := json.NewDecoder(bytes.NewReader(body))
		if err := dec.Decode(&req); err != nil {
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgInvalidJSON, wscutils.ErrcodeInvalidJson)
			return
		}
		side, app, idField := SideBuyer, req.Context.BapID, "context.bapId"
		if req.Context.BppID != "" {
			side, app, idField = SideSeller, req.Context.BppID, "context.bppId"
		}
		switch {
		case req.Context.Version != ProtocolVersion:
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgNetworkRequest, apierr.ErrInvalidContext, "context.version must be "+ProtocolVersion)
			return
		case req.Context.Action != action:
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgNetworkRequest, apierr.ErrInvalidContext, "context.action must be "+action)
			return
		case req.Context.BapID != "" && req.Context.BppID != "":
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgNetworkRequest, apierr.ErrInvalidContext, "send context.bppId (seller apps) or context.bapId (buyer apps), not both")
			return
		case app == "":
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgNetworkRequest, apierr.ErrInvalidContext, requiredID(action))
			return
		case len(app) > maxSubscriberIDLen:
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgNetworkRequest, apierr.ErrInvalidContext, idField+" is too long")
			return
		case !isObject(req.Message):
			apierr.Abort(c, http.StatusBadRequest, apierr.MsgNetworkRequest, apierr.ErrInvalidMessage, "message must be a JSON object")
			return
		}
		if side == SideBuyer && sellerOnly[action] {
			apierr.Abort(c, http.StatusForbidden, apierr.MsgForbidden, apierr.ErrActionNotAllowed, "seller apps only")
			return
		}
		if side == SideSeller && buyerOnly[action] {
			apierr.Abort(c, http.StatusForbidden, apierr.MsgForbidden, apierr.ErrActionNotAllowed, "buyer apps only")
			return
		}
		// The adapter verified the signature and that its signer is the app
		// the context names; check the signer once more so a message that
		// somehow bypassed it can't act as another app.
		signer := signerOf(c.GetHeader("Authorization"))
		if signer == "" {
			c.Header("WWW-Authenticate", `Signature realm="qr-service"`)
			apierr.Abort(c, http.StatusUnauthorized, apierr.MsgUnauthorized, apierr.ErrUnauthorized, "send network messages through qr-service's ONIX adapter")
			return
		}
		if signer != app {
			apierr.Abort(c, http.StatusUnauthorized, apierr.MsgUnauthorized, apierr.ErrSignerMismatch, "signed by "+signer+", but "+idField+" is "+app)
			return
		}
		// The default app (the ION console) acts only through admin tokens.
		if app == h.cfg.TenantID {
			apierr.Abort(c, http.StatusForbidden, apierr.MsgForbidden, apierr.ErrForbidden)
			return
		}
		active, err := h.apps(c, app)
		if err != nil {
			h.lh.WithModule("netapi").Err().Error(err).Log("app lookup failed")
			apierr.Internal(c)
			c.Abort()
			return
		}
		if !active {
			apierr.Abort(c, http.StatusForbidden, apierr.MsgAppBlocked, apierr.ErrAppBlocked, app)
			return
		}
		c.Set(keyApp, app)
		c.Set(keySide, side)
		c.Set(keyMessage, []byte(req.Message))
		h.lh.WithModule("netapi").Debug0().LogActivity("network message", map[string]any{
			"action": action, "app": app, "side": side, "transaction_id": req.Context.TransactionID, "message_id": req.Context.MessageID,
		})
		c.Next()
	}
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

// packetRef names a packet.
type packetRef struct {
	PacketID string `json:"packet_id" validate:"required,min=12,max=16,alphanum,lowercase"`
}

// versionedPacketRef names a packet at the version the app last read
// (optimistic locking, as on the REST API).
type versionedPacketRef struct {
	PacketID string `json:"packet_id" validate:"required,min=12,max=16,alphanum,lowercase"`
	Version  int32  `json:"version" validate:"required,min=1"`
}

// updatePacketMessage is qr/update_packet: the whole packet, items included.
type updatePacketMessage struct {
	PacketID string `json:"packet_id" validate:"required,min=12,max=16,alphanum,lowercase"`
	Version  int32  `json:"version" validate:"required,min=1"`
	packetInput
}

// listPacketsMessage is qr/list_packets.
type listPacketsMessage struct {
	Status string `json:"status" validate:"omitempty,oneof=DRAFT ACTIVE PAUSED RETIRED"`
	Page   int    `json:"page" validate:"omitempty,min=1,max=1000000"`
	Limit  int    `json:"limit" validate:"omitempty,min=1,max=100"`
}

// qrImageMessage is qr/get_qr_image.
type qrImageMessage struct {
	PacketID string `json:"packet_id" validate:"required,min=12,max=16,alphanum,lowercase"`
	Format   string `json:"format" validate:"omitempty,oneof=png svg"`
	Size     int    `json:"size" validate:"omitempty,min=128,max=2048"`
}

// QRImageResponse answers qr/get_qr_image.
type QRImageResponse struct {
	PacketID    string `json:"packet_id"`
	DeepLinkURL string `json:"deep_link_url"`
	Format      string `json:"format"`
	ContentType string `json:"content_type"`
	// The image file, base64 (standard encoding).
	ImageBase64 string `json:"image_base64"`
}

// reportScanMessage is qr/report_scan: a scan that opened the buyer app.
type reportScanMessage struct {
	PacketID   string `json:"packet_id" validate:"required,min=12,max=16,alphanum,lowercase"`
	ScanSource string `json:"scan_source" validate:"required,oneof=UNIVERSAL_LINK DIRECT_RESOLVE"`
	// The app's idempotency key for this physical scan (e.g. a UUID).
	ClientScanKey string `json:"client_scan_key" validate:"required,min=8,max=128,printascii"`
	// The scanning phone's User-Agent and IP, when the app knows them: bot
	// and link-preview fetches aren't recorded, and the IP is stored only
	// as a salted hash (purged after 30 days), as for every scan.
	UserAgent string `json:"user_agent" validate:"max=1000"`
	ClientIP  string `json:"client_ip" validate:"omitempty,ip"`
}

// deleteResponse answers qr/delete_packet.
type deleteResponse = packetsvc.DeleteResponse

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

// createPacket saves a seller app's packet for one of its merchants as
// DRAFT. The packet belongs to the app that signed.
func (h *Handler) createPacket(c *gin.Context) {
	var m packetInput
	if !decode(c, &m) {
		return
	}
	app := c.GetString(keyApp)
	in, ok := h.sellerInput(c, m, app)
	if !ok {
		return
	}
	resp, err := h.packets.CreateForSeller(c.Request.Context(), app, in)
	if err != nil {
		packetsvc.WriteError(c, h.lh, networkInputError(err))
		return
	}
	c.JSON(http.StatusCreated, wscutils.NewSuccessResponse(writeFromService(resp)))
}

// updatePacket replaces a seller app's packet. It keeps its status: an
// ACTIVE packet stays ACTIVE.
func (h *Handler) updatePacket(c *gin.Context) {
	var m updatePacketMessage
	if !decode(c, &m) {
		return
	}
	app := c.GetString(keyApp)
	in, ok := h.sellerInput(c, m.packetInput, app)
	if !ok {
		return
	}
	resp, err := h.packets.UpdateForSeller(c.Request.Context(), app, m.PacketID, m.Version, in)
	if err != nil {
		packetsvc.WriteError(c, h.lh, networkInputError(err))
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(writeFromService(resp)))
}

// sellerInput converts a seller app's packet, refusing a merchant of
// another app (403 MERCHANT_MISMATCH).
func (h *Handler) sellerInput(c *gin.Context, m packetInput, app string) (packetsvc.PacketInput, bool) {
	in, err := m.toService(app)
	if errors.Is(err, errMerchantMismatch) {
		apierr.SendField(c, http.StatusForbidden, apierr.MsgForbidden, apierr.ErrMerchantMismatch, "merchant.bpp_id", m.Merchant.BppID)
		return packetsvc.PacketInput{}, false
	}
	return in, err == nil
}

type transitionFunc func(ctx context.Context, owner, subject, id string, version int32) (packetsvc.PacketWriteResponse, error)

// transition serves publish, pause and retire.
func (h *Handler) transition(fn transitionFunc) gin.HandlerFunc {
	return func(c *gin.Context) {
		var m versionedPacketRef
		if !decode(c, &m) {
			return
		}
		app := c.GetString(keyApp)
		resp, err := fn(c.Request.Context(), app, app, m.PacketID, m.Version)
		if err != nil {
			packetsvc.WriteError(c, h.lh, err)
			return
		}
		wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(writeFromService(resp)))
	}
}

func (h *Handler) deletePacket(c *gin.Context) {
	var m versionedPacketRef
	if !decode(c, &m) {
		return
	}
	app := c.GetString(keyApp)
	if err := h.packets.Delete(c.Request.Context(), app, app, m.PacketID, m.Version); err != nil {
		packetsvc.WriteError(c, h.lh, err)
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(deleteResponse{ID: m.PacketID, Deleted: true}))
}

// getPacket reads a packet with its items. A buyer app reads any packet
// (any buyer app may open any QR); a seller app only its own.
func (h *Handler) getPacket(c *gin.Context) {
	var m packetRef
	if !decode(c, &m) {
		return
	}
	ctx := c.Request.Context()
	if c.GetString(keySide) == SideSeller {
		if _, err := h.packets.Owned(ctx, m.PacketID, c.GetString(keyApp)); err != nil {
			packetsvc.WriteError(c, h.lh, err)
			return
		}
	}
	resp, err := h.packets.Get(ctx, m.PacketID)
	if err != nil {
		packetsvc.WriteError(c, h.lh, err)
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(fromService(resp)))
}

// listPackets lists the calling app's own packets.
func (h *Handler) listPackets(c *gin.Context) {
	var m listPacketsMessage
	if !decode(c, &m) {
		return
	}
	var status *string
	if m.Status != "" {
		status = &m.Status
	}
	page, limit := m.Page, m.Limit
	if page == 0 {
		page = 1
	}
	if limit == 0 {
		limit = 20
	}
	resp, err := h.packets.List(c.Request.Context(), c.GetString(keyApp), status, page, limit)
	if err != nil {
		packetsvc.WriteError(c, h.lh, err)
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(listFromService(resp)))
}

// getQRImage renders one of the calling app's own packets' QR code.
func (h *Handler) getQRImage(c *gin.Context) {
	var m qrImageMessage
	if !decode(c, &m) {
		return
	}
	if _, err := h.packets.Owned(c.Request.Context(), m.PacketID, c.GetString(keyApp)); err != nil {
		packetsvc.WriteError(c, h.lh, err)
		return
	}
	link := h.cfg.DeepLinkURL(m.PacketID)
	resp := QRImageResponse{PacketID: m.PacketID, DeepLinkURL: link, Format: "png", ContentType: "image/png"}
	var img []byte
	var err error
	if m.Format == "svg" {
		resp.Format, resp.ContentType = "svg", "image/svg+xml"
		img, err = qrimage.SVG(link)
	} else {
		size := m.Size
		if size == 0 {
			size = qrimage.DefaultPNGSize
		}
		img, err = qrimage.PNG(link, size)
	}
	if err != nil {
		h.lh.WithModule("netapi").Err().Error(err).Log("QR image render failed")
		apierr.Internal(c)
		return
	}
	resp.ImageBase64 = base64.StdEncoding.EncodeToString(img)
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(resp))
}

// reportScan records a scan that opened the buyer app (scan_source
// UNIVERSAL_LINK) or that the app resolved itself (DIRECT_RESOLVE). With app
// links the phone opens the app straight from the QR, so qr-service never
// sees the scan unless the app reports it.
func (h *Handler) reportScan(c *gin.Context) {
	var m reportScanMessage
	if !decode(c, &m) {
		return
	}
	if botfilter.IsBot(m.UserAgent) && m.UserAgent != "" {
		wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(scansvc.ScanResponse{}))
		return
	}
	if ok, retryAfter := h.scanLimiter.Allow("packet:" + m.PacketID); !ok {
		c.Header("Retry-After", strconv.Itoa(int(math.Ceil(retryAfter.Seconds()))))
		apierr.Send(c, http.StatusTooManyRequests, apierr.MsgRateLimited, apierr.ErrRateLimited)
		return
	}
	ctx := c.Request.Context()
	packet, err := h.scans.LookupPacket(ctx, m.PacketID)
	if errors.Is(err, scansvc.ErrPacketNotFound) {
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrPacketNotFound)
		return
	}
	if err != nil {
		h.lh.WithModule("netapi").Err().Error(err).Log("packet lookup failed")
		apierr.Internal(c)
		return
	}
	if !packet.Scannable() {
		apierr.Send(c, http.StatusConflict, apierr.MsgPacketNotActive, apierr.ErrPacketNotActive, packet.Status)
		return
	}
	clientIP := ""
	if net.ParseIP(m.ClientIP) != nil {
		clientIP = m.ClientIP
	}
	scanID, created, err := h.scans.Record(ctx, scansvc.Record{
		PacketID:       m.PacketID,
		ClientScanKey:  c.GetString(keyApp) + ":" + m.ClientScanKey,
		ScanSource:     m.ScanSource,
		RedirectTarget: scansvc.TargetNone,
		UserAgent:      m.UserAgent,
		ClientIP:       clientIP,
	})
	if errors.Is(err, scansvc.ErrKeyConflict) {
		apierr.SendField(c, http.StatusConflict, apierr.MsgScanKeyConflict, apierr.ErrScanKeyConflict, "client_scan_key")
		return
	}
	if err != nil {
		h.lh.WithModule("netapi").Err().Error(err).Log("scan insert failed")
		apierr.Internal(c)
		return
	}
	status := http.StatusCreated
	if !created {
		status = http.StatusOK
	}
	c.JSON(status, wscutils.NewSuccessResponse(scansvc.ScanResponse{ScanID: &scanID, Recorded: true, Duplicate: !created}))
}

// reportOrder stores the app's report of an order placed from a QR scan.
func (h *Handler) reportOrder(c *gin.Context) {
	var m ordersvc.ReportInput
	if !decode(c, &m) {
		return
	}
	resp, err := h.orders.Report(c.Request.Context(), c.GetString(keyApp), m)
	var inputErr *ordersvc.InputError
	switch {
	case err == nil:
	case errors.As(err, &inputErr):
		apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, wscutils.ERRCODE_INVALID_REQUEST, inputErr.Field, inputErr.Value)
		return
	case errors.Is(err, ordersvc.ErrPacketNotFound):
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrPacketNotFound)
		return
	default:
		h.lh.WithModule("netapi").Err().Error(err).Log("order report failed")
		apierr.Internal(c)
		return
	}
	status := http.StatusOK
	if resp.Created {
		status = http.StatusCreated
	}
	c.JSON(status, wscutils.NewSuccessResponse(resp))
}

// requiredID names the context id an action needs.
func requiredID(action string) string {
	switch {
	case sellerOnly[action]:
		return "context.bppId is required"
	case buyerOnly[action]:
		return "context.bapId is required"
	}
	return "context.bppId (seller apps) or context.bapId (buyer apps) is required"
}

// decode reads the message identify left into m and runs struct-tag
// validation, writing the 400 itself on failure.
func decode[T any](c *gin.Context, m *T) bool {
	raw, _ := c.Get(keyMessage)
	if err := json.Unmarshal(raw.([]byte), m); err != nil {
		apierr.Send(c, http.StatusBadRequest, apierr.MsgInvalidJSON, wscutils.ErrcodeInvalidJson)
		return false
	}
	if errs := wscutils.WscValidate(*m, apierr.ValidationVals); len(errs) > 0 {
		wscutils.SendErrorResponse(c, wscutils.NewResponse(wscutils.ErrorStatus, nil, errs))
		return false
	}
	return true
}
