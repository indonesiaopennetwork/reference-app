package oncancelsvc

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/ion/winroom/bap/internal/config"
)

type Handler struct {
	svc *Service
	lh  *logharbour.Logger
}

func NewHandler(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *Handler {
	return &Handler{svc: NewService(pool, cfg, lh), lh: lh}
}

// Handle answers POST /api/webhook/on_cancel with an immediate ACK and processes the callback asynchronously.
//
//	@Summary		Receive on_cancel
//	@ID				webhookOnCancel
//	@Description	The BPP's answer to cancel. Asynchronously sets the transaction status to CANCELLED (unconditionally), stores the on_cancel snapshot and logs the message. The adapter has already verified the Beckn signature; no auth.
//	@Tags			beckn webhooks
//	@Accept			json
//	@Produce		json
//	@Param			request body server.BecknContractRequest true "Beckn on_cancel request"
//	@Success		200 {object} server.BecknAckResponse "Synchronous ACK; the message is processed asynchronously afterwards. The context is echoed with action set to on_cancel."
//	@Failure		400 {object} server.BecknAckResponse "NACK: the body is not valid JSON or does not match the expected types. Context fields are empty strings except action."
//	@Security
//	@Router			/api/webhook/on_cancel [post]
func (h *Handler) Handle(c *gin.Context) {
	// The body is kept as received: a preview's digest is over these bytes.
	var req OnCancelRequest
	raw, err := c.GetRawData()
	if err == nil {
		err = json.Unmarshal(raw, &req)
	}
	if err != nil {
		h.lh.WithModule("on_cancel_handler").Err().Error(err).Log("invalid on_cancel body")
		c.JSON(http.StatusBadRequest, buildNACK(BecknContext{}, err.Error()))
		return
	}
	c.JSON(http.StatusOK, BecknACK{
		Context: ackCtx(req.Context),
		Message: ACKMessage{ACK: ACKStatus{Status: "ACK"}},
	})
	go func() { h.svc.Process(context.Background(), &req, raw) }()
}

func ackCtx(in BecknContext) BecknContext {
	out := in
	out.Action = "on_cancel"
	return out
}

func buildNACK(ctx BecknContext, _ string) BecknACK {
	return BecknACK{Context: ackCtx(ctx), Message: ACKMessage{ACK: ACKStatus{Status: "NACK"}}}
}
