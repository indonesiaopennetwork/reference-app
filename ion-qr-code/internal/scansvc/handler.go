package scansvc

import (
	"errors"
	"math"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/remiges-tech/alya/service"
	"github.com/remiges-tech/alya/wscutils"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/botfilter"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/ratelimit"
)

// maxBodyBytes is the spec's 2 KB cap on POST /api/v1/scans bodies.
const maxBodyBytes = 2 << 10

// Handler serves POST /api/v1/scans.
type Handler struct {
	svc           *Service
	lh            *logharbour.Logger
	ipLimiter     *ratelimit.Limiter // 30 req/min/IP
	packetLimiter *ratelimit.Limiter // 500 req/min/packet
}

func NewHandler(svc *Service, lh *logharbour.Logger, ipLimiter, packetLimiter *ratelimit.Limiter) *Handler {
	return &Handler{svc: svc, lh: lh, ipLimiter: ipLimiter, packetLimiter: packetLimiter}
}

// HandleCreate records an app/web scan.
//
//	@Summary		Record scan
//	@ID			createScan
//	@Description	Public. Records a scan of an ACTIVE packet, idempotent on data.client_scan_key: a repeat returns the original scan_id with duplicate=true (200) instead of 201. Bot/preview User-Agents are acknowledged but not stored (recorded=false, scan_id null). Limits: body 2 KB, 30 req/min per IP, 500 req/min per packet. scan_source REDIRECT is reserved for GET /p/{id}.
//	@Tags			scans
//	@Accept			json
//	@Produce		json
//	@Param			body	body		CreateScanEnvelope	true	"alya request envelope"
//	@Success		201		{object}	ScanSuccess					"Recorded"
//	@Success		200		{object}	ScanSuccess					"Duplicate client_scan_key, or ignored bot"
//	@Failure		400		{object}	server.WscErrorResponse		"invalid_json (also bodies over 2 KB), invalid_request/missing"
//	@Failure		404		{object}	server.WscErrorResponse		"PACKET_NOT_FOUND"
//	@Failure		409		{object}	server.WscErrorResponse		"PACKET_NOT_ACTIVE, or SCAN_KEY_CONFLICT (key used for another packet)"
//	@Failure		429		{object}	server.WscErrorResponse		"RATE_LIMITED (Retry-After header set)"
//	@Security
//	@Router			/api/v1/scans [post]
func (h *Handler) HandleCreate(c *gin.Context, _ *service.Service) {
	if !allow(c, h.ipLimiter, "ip:"+c.ClientIP()) {
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBodyBytes)
	var req CreateScanRequest
	if err := wscutils.BindJSON(c, &req); err != nil {
		return // BindJSON already replied 400 invalid_json
	}
	if errs := wscutils.WscValidate(req, apierr.ValidationVals); len(errs) > 0 {
		wscutils.SendErrorResponse(c, wscutils.NewResponse(wscutils.ErrorStatus, nil, errs))
		return
	}

	userAgent := c.Request.UserAgent()
	if botfilter.IsBot(userAgent) {
		wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(ScanResponse{}))
		return
	}

	if !allow(c, h.packetLimiter, "packet:"+req.PacketID) {
		return
	}

	ctx := c.Request.Context()
	packet, err := h.svc.LookupPacket(ctx, req.PacketID)
	if errors.Is(err, ErrPacketNotFound) {
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrPacketNotFound)
		return
	}
	if err != nil {
		h.lh.WithModule("scansvc").Err().Error(err).Log("packet lookup failed")
		apierr.Internal(c)
		return
	}
	if !packet.Scannable() {
		apierr.Send(c, http.StatusConflict, apierr.MsgPacketNotActive, apierr.ErrPacketNotActive, packet.Status)
		return
	}

	scanID, created, err := h.svc.Record(ctx, Record{
		PacketID:       req.PacketID,
		ClientScanKey:  req.ClientScanKey,
		ScanSource:     req.ScanSource,
		RedirectTarget: TargetNone,
		UserAgent:      userAgent,
		ClientIP:       c.ClientIP(),
	})
	if errors.Is(err, ErrKeyConflict) {
		apierr.SendField(c, http.StatusConflict, apierr.MsgScanKeyConflict, apierr.ErrScanKeyConflict, "client_scan_key")
		return
	}
	if err != nil {
		h.lh.WithModule("scansvc").Err().Error(err).Log("scan insert failed")
		apierr.Internal(c)
		return
	}

	status := http.StatusCreated
	if !created {
		status = http.StatusOK
	}
	c.JSON(status, wscutils.NewSuccessResponse(ScanResponse{ScanID: &scanID, Recorded: true, Duplicate: !created}))
}

// allow applies limiter to key, replying 429 with Retry-After when exceeded.
func allow(c *gin.Context, limiter *ratelimit.Limiter, key string) bool {
	ok, retryAfter := limiter.Allow(key)
	if ok {
		return true
	}
	c.Header("Retry-After", strconv.Itoa(int(math.Ceil(retryAfter.Seconds()))))
	apierr.Abort(c, http.StatusTooManyRequests, apierr.MsgRateLimited, apierr.ErrRateLimited)
	return false
}

// CORS lets the configured web origins call POST /api/v1/scans from a
// browser (bap-frontend is usually served from another origin than
// qr-service). Preflight requests are answered here with 204.
func CORS(allowedOrigins []string) gin.HandlerFunc {
	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" && slices.Contains(allowedOrigins, origin) {
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Vary", "Origin")
			c.Header("Access-Control-Allow-Methods", "POST, OPTIONS")
			c.Header("Access-Control-Allow-Headers", "Content-Type")
			c.Header("Access-Control-Max-Age", strconv.Itoa(int((10 * time.Minute).Seconds())))
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}
