package initsvc

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/ion/winroom/bpp/internal/config"
)

// InitHandler handles POST /beckn/init inbound from the BAP.
// Beckn protocol requires an immediate ACK response; the actual on_init
// callback is made asynchronously so the BAP's connection is not blocked.
// Unlike select, init also persists the contract state to the database.
type InitHandler struct {
	svc *InitService
	lh  *logharbour.Logger
}

func NewInitHandler(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *InitHandler {
	return &InitHandler{
		svc: NewInitService(pool, cfg, lh),
		lh:  lh,
	}
}

// Handle is the Gin handler for POST /beckn/init.
//
//	@Summary		Beckn init
//	@ID			becknInit
//	@Description	Returns a synchronous ACK, then works asynchronously: adds the seller's payout terms and settlement account to the contract, creates the DRAFT contract for this transaction (or updates the existing one) with its participants, commitments, considerations and performances, and sends on_init echoing the contract with its assigned id. When a performance has no performanceMode, or a DELIVERY one has no END stop with location.address, a valid location.address.postalCode, location.ionAddressAttributes.provinsiCode and location.geo, no DRAFT contract is created and on_init carries error SCH_REQUIRED_FIELD_MISSING (or SCH_INVALID_FORMAT for a bad postal code or geo) with details.path pointing at that field; deliveryDetails is ignored. When the delivery address (the END stop's postal code) is outside the seller's coverage (providers.delivery_coverage, else DELIVERY_COVERAGE), no DRAFT contract is created and on_init carries error BIZ_FULFILLMENT_UNAVAILABLE with details.path pointing at that postal code (plus the contract as received in message, unless ASYNC_ERROR_INCLUDE_MESSAGE=false).
//	@Tags			beckn webhooks
//	@Accept			json
//	@Produce		json
//	@Param			body	body	server.BecknWebhookRequest	true	"Beckn message forwarded by onix-bpp"
//	@Success		200	{object}	server.BecknAckResponse	"Synchronous ACK; context echoes the inbound context fields"
//	@Failure		400	{object}	server.BecknAckResponse	"NACK: body not decodable into the request type (context then all empty strings), or context.bapUri empty (context echoed). No reason field"
//	@Security
//	@Router			/api/webhook/init [post]
func (h *InitHandler) Handle(c *gin.Context) {
	var req InitRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		h.lh.WithModule("init_handler").Err().Error(err).Log("invalid init request body")
		c.JSON(http.StatusBadRequest, buildNACK(BecknContext{}, "invalid request body"))
		return
	}

	if req.Context.BapURI == "" {
		c.JSON(http.StatusBadRequest, buildNACK(req.Context, "bapUri is required in context"))
		return
	}

	// Return ACK immediately — Beckn spec requires a synchronous ACK within TTL.
	c.JSON(http.StatusOK, BecknACK{
		Context: contextForACK(req.Context),
		Message: ACKMessage{ACK: ACKStatus{Status: "ACK"}},
	})

	// Process the init and call on_init asynchronously.
	// context.Background() is used deliberately — c.Request.Context() is cancelled
	// by Gin as soon as the ACK response above is flushed, which would abort
	// every downstream DB write and the on_init HTTP call.
	go func() {
		h.svc.ProcessInit(context.Background(), &req)
	}()
}

// contextForACK returns a minimal context suitable for the synchronous ACK.
func contextForACK(in BecknContext) BecknContext {
	return BecknContext{
		Version:       in.Version,
		Action:        in.Action,
		Timestamp:     in.Timestamp,
		MessageID:     in.MessageID,
		TransactionID: in.TransactionID,
		BapID:         in.BapID,
		BapURI:        in.BapURI,
		BppID:         in.BppID,
		BppURI:        in.BppURI,
		TTL:           in.TTL,
		NetworkID:     in.NetworkID,
	}
}

func buildNACK(ctx BecknContext, reason string) BecknACK {
	_ = reason
	return BecknACK{
		Context: contextForACK(ctx),
		Message: ACKMessage{ACK: ACKStatus{Status: "NACK"}},
	}
}
