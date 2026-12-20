package reconcilesvc

import (
	"context"
	"encoding/json"
	"errors"
	"io"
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

// Handle (POST /api/webhook/reconcile): NACK. In ION Release 2 the BAP
// sends /reconcile and never receives it; a BPP's proposals and answers
// arrive as /on_reconcile.
//
//	@Summary		Not used in ION Release 2
//	@ID				webhookReconcile
//	@Description	Always NACKs: in Release 2 a BAP only sends /reconcile. A BPP's PROPOSE, RESPOND and FINAL arrive at /api/webhook/on_reconcile.
//	@Tags			beckn webhooks, reconciliation
//	@Accept			json
//	@Produce		json
//	@Param			request body Request true "A /reconcile"
//	@Failure		400 {object} server.ReconcileNackResponse "NACK."
//	@Security
//	@Router			/api/webhook/reconcile [post]
func (h *Handler) Handle(c *gin.Context) {
	var env struct {
		Context json.RawMessage `json:"context"`
	}
	_ = c.ShouldBindJSON(&env)
	c.JSON(http.StatusBadRequest, gin.H{"context": env.Context, "message": gin.H{"ack": gin.H{"status": "NACK"}},
		"error": gin.H{"code": "BAD_REQUEST", "message": "a BAP does not receive /reconcile in ION Release 2; send /on_reconcile"}})
}

// HandleOnReconcile (POST /api/webhook/on_reconcile): a BPP's /on_reconcile
// -- its PROPOSE, its RESPOND to this BAP's proposal, its FINAL, or an error
// report. The message and its effect are saved before the ACK; a message
// that breaks the Release 2 rules is NACKed. This BAP's answer (RESPOND,
// FINAL or a new PROPOSE) is sent after the ACK.
//
//	@Summary		Receive a BPP's /on_reconcile (ION Release 2)
//	@ID				webhookOnReconcile
//	@Description	Checks the message against the Release 2 rules (sender, phase, initiatedBy, inReplyToMessageId, orderDate, accord) and the earlier messages of the exchange, saves it and its effect, then ACKs. PROPOSE: checks each settlement against this BAP's own copy (contracts not yet past their settlement window are answered accord false, SETTLEMENT_WINDOW_NOT_REACHED) and answers /reconcile RESPOND. RESPOND to this BAP's proposal: all agreed -> /reconcile FINAL and the settlements are AGREED; some agreed -> a new PROPOSE of those; none -> recorded only. FINAL: must carry exactly the settlements this BAP answered accord true, with the same figures; they become AGREED. An error report is recorded against the message it names and is not an answer. An exact retransmission is ACKed again without being applied twice; the same messageId with changed content is NACKed. No auth (signature verified by the adapter).
//	@Tags			beckn webhooks, reconciliation
//	@Accept			json
//	@Produce		json
//	@Param			request body Request true "ION /on_reconcile; only the fields shown are read."
//	@Success		200 {object} server.ReconcileAckResponse "ACK echoing the request's context; sent after the message is saved."
//	@Failure		400 {object} server.ReconcileNackResponse "NACK: not a JSON object, or the message breaks the reconciliation rules (error.message says why)."
//	@Failure		500 {object} server.ReconcileNackResponse "NACK: the message could not be saved."
//	@Security
//	@Router			/api/webhook/on_reconcile [post]
func (h *Handler) HandleOnReconcile(c *gin.Context) {
	raw, err := io.ReadAll(c.Request.Body)
	var env struct {
		Context json.RawMessage `json:"context"`
	}
	if err != nil || json.Unmarshal(raw, &env) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"message": gin.H{"ack": gin.H{"status": "NACK"}}})
		return
	}
	next, err := h.svc.Receive(c.Request.Context(), raw, c.GetHeader("Authorization"))
	if err != nil {
		h.lh.WithModule("reconcile_svc").Warn().Error(err).Log("on_reconcile not accepted")
		code := http.StatusInternalServerError
		if errors.Is(err, ErrRejected) {
			code = http.StatusBadRequest
		}
		c.JSON(code, gin.H{"context": env.Context, "message": gin.H{"ack": gin.H{"status": "NACK"}},
			"error": gin.H{"code": "BAD_REQUEST", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"context": env.Context, "message": gin.H{"ack": gin.H{"status": "ACK"}}})
	if next != nil {
		go next(context.Background())
	}
}

// HandleSend (POST /api/v1/reconciliation/send {bpp_id}): propose this BAP's
// figures to a BPP -- one /reconcile PROPOSE per order date, each its own
// exchange. A proposal that could not be delivered is still recorded
// (FAILED) and returned with the error.
//
//	@Summary		Propose reconciliation to a BPP (ION Release 2)
//	@ID				sendReconcile
//	@Description	Sends this BAP's figures to the given BPP as /reconcile with phase PROPOSE, one message (and exchange) per order date, via onix-bap: the selected contract_ids (those due or disputed), or by default the disputed or pending settlements of the latest exchange this BAP started (again in that exchange, referencing the BPP's response), else every contract with that BPP that is due now. Any RESPOND or FINAL this BAP could not deliver earlier is first sent again, unchanged. Each exchange is recorded as OUTBOUND (SENDING -> SENT, or FAILED if delivery fails); the BPP's RESPOND arrives later on /api/webhook/on_reconcile, and this BAP then sends FINAL by itself. Open: no login required.
//	@Tags			reconciliation
//	@Accept			json
//	@Produce		json
//	@Param			request body SendRequest true "The seller and, optionally, the contracts to send."
//	@Success		200 {object} SendResponse "Proposals sent (adapter ACKed)."
//	@Failure		400 {object} clientsvc.ErrorResponse "Request body missing, not JSON, or missing bpp_id."
//	@Failure		409 {object} clientsvc.ErrorResponse "No contract with this BPP is due (or none of the selected ones is due/disputed)."
//	@Failure		500 {object} clientsvc.ErrorResponse "Database error, or the batch could not be built (the error text says which)."
//	@Failure		502 {object} SendFailedResponse "A proposal was recorded but could not be delivered; it is returned with status FAILED and its contracts are restored to their earlier reconciliation state."
//	@Security
//	@Router			/api/v1/reconciliation/send [post]
func (h *Handler) HandleSend(c *gin.Context) {
	var req struct {
		BppID string `json:"bpp_id" binding:"required"`
		// ContractIDs: the contracts to send (see choose); empty sends the
		// default batch.
		ContractIDs []string `json:"contract_ids"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	batches, err := h.svc.Send(c.Request.Context(), req.BppID, req.ContractIDs)
	var first *BatchView
	if len(batches) > 0 {
		first = batches[0]
	}
	switch {
	case errors.Is(err, ErrNothingDue):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
	case err != nil && first == nil:
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
	case err != nil:
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error(), "batch": first, "batches": batches})
	default:
		c.JSON(http.StatusOK, gin.H{"batch": first, "batches": batches})
	}
}
