package ordersvc

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/remiges-tech/alya/service"
	"github.com/remiges-tech/alya/wscutils"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
)

// Handler serves GET /api/v1/orders for the ION console (admin only).
type Handler struct {
	svc *Service
	lh  *logharbour.Logger
}

func NewHandler(svc *Service, lh *logharbour.Logger) *Handler {
	return &Handler{svc: svc, lh: lh}
}

// OrderListSuccess is GET /api/v1/orders' success envelope (swag docs only).
type OrderListSuccess struct {
	Status   string       `json:"status" binding:"required" enums:"success" example:"success"`
	Data     ListResponse `json:"data" binding:"required"`
	Messages []any        `json:"messages" binding:"required"`
}

// HandleList lists the QR orders every buyer app reported.
//
//	@Summary		List reported orders
//	@ID			listOrders
//	@Description	The orders buyer apps placed from a QR scan, as each app reported them with qr/report_order, newest first. Optional filters: app_id (the buyer app's network subscriber ID), packet_id, status.
//	@Tags			orders
//	@Produce		json
//	@Security		BearerAuth
//	@Param			app_id		query		string	false	"Buyer app (network subscriber ID)"
//	@Param			packet_id	query		string	false	"Packet id"
//	@Param			status		query		string	false	"Filter by status"	Enums(PLACED, CONFIRMED, COMPLETED, CANCELLED, FAILED)
//	@Param			page		query		int		false	"1-based page"		default(1)
//	@Param			limit		query		int		false	"Page size (max 100)"	default(20)
//	@Success		200			{object}	OrderListSuccess
//	@Failure		400			{object}	server.WscErrorResponse	"Bad status/page/limit (invalid_request)"
//	@Failure		401			{object}	server.WscErrorResponse	"UNAUTHORIZED"
//	@Failure		403			{object}	server.WscErrorResponse	"FORBIDDEN"
//	@Router			/api/v1/orders [get]
func (h *Handler) HandleList(c *gin.Context, _ *service.Service) {
	f := Filter{AppID: c.Query("app_id"), PacketID: c.Query("packet_id"), Status: c.Query("status")}
	switch f.Status {
	case "", StatusPlaced, StatusConfirmed, StatusCompleted, StatusCancelled, StatusFailed:
	default:
		apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, wscutils.ERRCODE_INVALID_REQUEST, "status", f.Status)
		return
	}
	var ok bool
	if f.Page, ok = queryInt(c, "page", 1, 1, 1_000_000); !ok {
		return
	}
	if f.Limit, ok = queryInt(c, "limit", defaultPageSize, 1, maxPageSize); !ok {
		return
	}
	resp, err := h.svc.List(c.Request.Context(), f)
	if err != nil {
		h.lh.WithModule("ordersvc").Err().Error(err).Log("order list failed")
		apierr.Internal(c)
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(resp))
}

func queryInt(c *gin.Context, name string, def, lo, hi int) (int, bool) {
	raw := c.Query(name)
	if raw == "" {
		return def, true
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < lo || v > hi {
		apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, wscutils.ERRCODE_INVALID_REQUEST, name, raw)
		return 0, false
	}
	return v, true
}
