package qrimage

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/packetsvc"
)

// PNG size bounds (pixels); 512 prints cleanly up to ~10 cm.
const (
	DefaultPNGSize = 512
	MinPNGSize     = 128
	MaxPNGSize     = 2048
)

// Handler serves GET /api/v1/packets/:id/qr.png and qr.svg (admin only):
// the QR code of any app's packet. Seller apps get theirs with
// qr/get_qr_image.
// These are raw gin handlers: the body is the image, not an alya envelope
// (errors still use the envelope).
type Handler struct {
	pool *pgxpool.Pool
	cfg  *config.Config
	lh   *logharbour.Logger
}

func NewHandler(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *Handler {
	return &Handler{pool: pool, cfg: cfg, lh: lh}
}

// HandlePNG renders the packet's QR code as PNG.
//
//	@Summary		Packet QR code (PNG)
//	@ID			packetQRPNG
//	@Description	PNG of the packet's deep link ({PUBLIC_BASE_URL}/p/{id}), error-correction level H. Available in any status, so codes can be printed before activation.
//	@Tags			qr images
//	@Produce		png
//	@Security		BearerAuth
//	@Param			id			path	string	true	"Packet id"
//	@Param			size		query	int		false	"Pixels (128-2048)"	default(512)
//	@Param			download	query	bool	false	"Send as an attachment"
//	@Success		200	{file}		binary
//	@Failure		400	{object}	server.WscErrorResponse	"Bad size (invalid_request)"
//	@Failure		401	{object}	server.WscErrorResponse	"UNAUTHORIZED"
//	@Failure		403	{object}	server.WscErrorResponse	"FORBIDDEN"
//	@Failure		404	{object}	server.WscErrorResponse	"PACKET_NOT_FOUND"
//	@Router			/api/v1/packets/{id}/qr.png [get]
func (h *Handler) HandlePNG(c *gin.Context) {
	size := DefaultPNGSize
	if raw := c.Query("size"); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v < MinPNGSize || v > MaxPNGSize {
			apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, "invalid_request", "size", raw)
			return
		}
		size = v
	}
	id, ok := h.packetID(c)
	if !ok {
		return
	}
	img, err := PNG(h.cfg.DeepLinkURL(id), size)
	if err != nil {
		h.fail(c, err)
		return
	}
	h.send(c, id, "png", "image/png", img)
}

// HandleSVG renders the packet's QR code as SVG.
//
//	@Summary		Packet QR code (SVG)
//	@ID			packetQRSVG
//	@Description	Scalable SVG of the packet's deep link, for print layouts.
//	@Tags			qr images
//	@Produce		image/svg+xml
//	@Security		BearerAuth
//	@Param			id			path	string	true	"Packet id"
//	@Param			download	query	bool	false	"Send as an attachment"
//	@Success		200	{file}		binary
//	@Failure		401	{object}	server.WscErrorResponse	"UNAUTHORIZED"
//	@Failure		403	{object}	server.WscErrorResponse	"FORBIDDEN"
//	@Failure		404	{object}	server.WscErrorResponse	"PACKET_NOT_FOUND"
//	@Router			/api/v1/packets/{id}/qr.svg [get]
func (h *Handler) HandleSVG(c *gin.Context) {
	id, ok := h.packetID(c)
	if !ok {
		return
	}
	img, err := SVG(h.cfg.DeepLinkURL(id))
	if err != nil {
		h.fail(c, err)
		return
	}
	h.send(c, id, "svg", "image/svg+xml", img)
}

// packetID validates :id and checks the packet exists. The console shows
// the QR code of any app's packet.
func (h *Handler) packetID(c *gin.Context) (string, bool) {
	id := c.Param("id")
	if !packetsvc.ValidPacketID(id) {
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrPacketNotFound)
		return "", false
	}
	_, err := sqlc.New(h.pool).GetPacketByID(c.Request.Context(), id)
	if errors.Is(err, pgx.ErrNoRows) {
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrPacketNotFound)
		return "", false
	}
	if err != nil {
		h.fail(c, err)
		return "", false
	}
	return id, true
}

func (h *Handler) send(c *gin.Context, id, ext, contentType string, body []byte) {
	disposition := "inline"
	if v, _ := strconv.ParseBool(c.Query("download")); v {
		disposition = "attachment"
	}
	c.Header("Content-Disposition", disposition+`; filename="packet-`+id+`.`+ext+`"`)
	// Revalidate on every load instead of caching for a fixed time: the image
	// encodes PUBLIC_BASE_URL, and a stale copy after it changes (e.g. the PC's
	// LAN IP moved) is a QR that points nowhere. Unchanged images get a 304.
	sum := sha256.Sum256(body)
	etag := `"` + hex.EncodeToString(sum[:16]) + `"`
	c.Header("Cache-Control", "private, no-cache")
	c.Header("ETag", etag)
	c.Header("X-Content-Type-Options", "nosniff")
	if c.GetHeader("If-None-Match") == etag {
		c.Status(http.StatusNotModified)
		return
	}
	c.Data(http.StatusOK, contentType, body)
}

func (h *Handler) fail(c *gin.Context, err error) {
	h.lh.WithModule("qrimage").Err().Error(err).Log("QR image request failed")
	apierr.Internal(c)
}
