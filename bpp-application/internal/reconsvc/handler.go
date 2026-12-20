package reconsvc

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sort"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/ion/winroom/bpp/internal/auth"
	"github.com/ion/winroom/bpp/internal/config"
)

type Handler struct {
	svc *Service
	lh  *logharbour.Logger
}

func NewHandler(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *Handler {
	return &Handler{svc: NewService(pool, cfg, lh), lh: lh}
}

// bapGroup is one BAP's contracts in the overview, with the summary a
// /reconcile would carry for the ones due now.
type bapGroup struct {
	BapID    string        `json:"bap_id"`
	Due      []DueContract `json:"due"`
	Upcoming []DueContract `json:"upcoming"`
	Summary  *Summary      `json:"summary"` // of the next batch; nil when none
	// ResendID is the disputed batch the next /reconcile sends again in full.
	ResendID string `json:"resend_id,omitempty"`
}

// HandleOverview (GET /api/v1/reconciliation): per BAP, the contracts due now
// and still to fall due, the summary a /reconcile would send, the payout
// terms in force, and recent batches.
//
//	@Summary		Reconciliation overview per BAP
//	@ID			getReconciliationOverview
//	@Description	For each BAP: the seller's contracts whose settlement is not yet agreed, split into due (due now or disputed) and upcoming; the summary the next /reconcile would carry; and the disputed batch that would be sent again. Also returns the BPP's default payout terms and the 50 most recent reconciliation batches (sent or received). Read-only.
//	@Tags			reconciliation
//	@Produce		json
//	@Security		BearerAuth
//	@Success		200	{object}	ReconciliationOverviewResponse	"Overview"
//	@Failure		401	{object}	auth.ErrorResponse	"Bearer token missing (missing bearer token), or invalid or expired (invalid or expired token)"
//	@Failure		403	{object}	auth.NoProviderResponse	"Valid token, but no seller profile (users row) for it; call POST /api/v1/auth/bootstrap"
//	@Failure		500	{object}	auth.ErrorResponse	"Database or internal error (raw error text)"
//	@Router			/api/v1/reconciliation [get]
func (h *Handler) HandleOverview(c *gin.Context) {
	ctx := c.Request.Context()
	providerID := auth.ProviderIDFromContext(c)
	now := time.Now().UTC()
	contracts, err := h.svc.Contracts(ctx, providerID, now)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	groups := map[string]*bapGroup{}
	for _, d := range contracts {
		g := groups[d.BapID]
		if g == nil {
			g = &bapGroup{BapID: d.BapID, Due: []DueContract{}, Upcoming: []DueContract{}}
			groups[d.BapID] = g
		}
		if selectable(d) {
			g.Due = append(g.Due, d)
		} else {
			g.Upcoming = append(g.Upcoming, d)
		}
	}
	list := make([]*bapGroup, 0, len(groups))
	for _, g := range groups {
		resendID, batch := nextBatch(g.Due, h.svc.cfg.BppID)
		next := map[uuid.UUID]bool{}
		for _, d := range batch {
			next[d.ContractID] = true
		}
		for i := range g.Due {
			g.Due[i].InNextBatch = next[g.Due[i].ContractID]
			g.Due[i].Selectable = selectable(g.Due[i])
		}
		g.ResendID = resendID
		if len(batch) > 0 {
			contracts := make([]any, 0, len(batch))
			for _, d := range batch {
				contracts = append(contracts, snapshot(d.contract, d.Figures, d.Figures.bag()))
			}
			sm := summaryOf(g.BapID, h.svc.cfg.BppID, now.Format("2006-01-02"), contracts)
			g.Summary = &sm
		}
		list = append(list, g)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].BapID < list[j].BapID })

	batches, err := h.svc.Batches(ctx, providerID, 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"now":     now,
		"terms":   gin.H{"settlement_basis": h.svc.cfg.SettlementBasis, "settlement_window": h.svc.cfg.SettlementWindow},
		"baps":    list,
		"batches": batches,
	})
}

// HandleSend (POST /api/v1/reconciliation/send {bap_id}): propose this
// seller's figures to a BAP -- one /on_reconcile PROPOSE per order date, each
// its own exchange. A proposal that could not be delivered is still recorded
// (FAILED) and returned with the error.
//
//	@Summary		Propose reconciliation to a BAP (ION Release 2)
//	@ID			sendReconciliation
//	@Description	Sends this seller's figures to one BAP as /on_reconcile with phase PROPOSE, one message (and exchange) per order date, through the onix-bpp caller. With contract_ids it proposes the listed contracts that are due or disputed; without them, the disputed or pending settlements of the latest exchange this BPP started (again in that exchange, referencing the BAP's response), or else everything due. Any RESPOND or FINAL this BPP could not deliver earlier is first sent again, unchanged.
//	@Description	Each exchange is recorded in reconciliations (SENDING) and its settlements marked PENDING before sending; if the send fails the exchange is FAILED and the settlements go back to their earlier state. The BAP's RESPOND arrives later at /api/webhook/reconcile; this BPP then sends FINAL by itself.
//	@Tags			reconciliation
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			body	body	ReconciliationSendRequest	true	"BAP and optional contracts"
//	@Success		200	{object}	ReconciliationSendResponse	"Sent"
//	@Failure		400	{object}	auth.ErrorResponse	"Invalid JSON or a missing required field (gin binding error text)"
//	@Failure		401	{object}	auth.ErrorResponse	"Bearer token missing (missing bearer token), or invalid or expired (invalid or expired token)"
//	@Failure		403	{object}	auth.NoProviderResponse	"Valid token, but no seller profile (users row) for it; call POST /api/v1/auth/bootstrap"
//	@Failure		409	{object}	auth.ErrorResponse	"None of the seller's contracts with the BAP is due, or none of the selected ones is (no contracts are due for reconciliation with this BAP)"
//	@Failure		500	{object}	auth.ErrorResponse	"Database or internal error (raw error text)"
//	@Failure		502	{object}	ReconciliationSendErrorResponse	"Not delivered; the exchange is still recorded as FAILED and returned"
//	@Router			/api/v1/reconciliation/send [post]
func (h *Handler) HandleSend(c *gin.Context) {
	var req struct {
		BapID string `json:"bap_id" binding:"required"`
		// ContractIDs: the contracts to send (see choose); empty sends the
		// default batch.
		ContractIDs []string `json:"contract_ids"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	batches, err := h.svc.Send(c.Request.Context(), auth.ProviderIDFromContext(c), req.BapID, req.ContractIDs)
	var first *Batch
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

// HandleReconcile (POST /api/webhook/reconcile): a BAP's /reconcile -- its
// PROPOSE, its RESPOND to this BPP's proposal, or its FINAL. The message and
// its effect are saved before the ACK; a message that breaks the Release 2
// rules is NACKed. This BPP's answer (RESPOND, FINAL or a new PROPOSE) is
// sent after the ACK.
//
//	@Summary		A BAP's /reconcile (ION Release 2)
//	@ID			becknReconcile
//	@Description	Checks the message against the Release 2 rules (sender, phase, initiatedBy, inReplyToMessageId, orderDate, accord) and the earlier messages of the exchange, saves it and its effect, then ACKs. PROPOSE: checks each settlement against this BPP's figures and answers /on_reconcile RESPOND. RESPOND to this BPP's proposal: all agreed -> /on_reconcile FINAL and the settlements are AGREED; some agreed -> a new PROPOSE of those; none -> recorded only. FINAL: must carry exactly the settlements this BPP answered accord true, with the same figures; they become AGREED. An exact retransmission is ACKed again without being applied twice; the same messageId with changed content is NACKed.
//	@Tags			beckn webhooks
//	@Accept			json
//	@Produce		json
//	@Param			body	body	server.BecknWebhookRequest	true	"Beckn message forwarded by onix-bpp"
//	@Success		200	{object}	server.ReconAckResponse	"ACK; context is the inbound context as received"
//	@Failure		400	{object}	server.ReconNackResponse	"NACK: not a JSON object, or the message breaks the reconciliation rules (error.message says why)"
//	@Failure		500	{object}	server.ReconNackResponse	"NACK: the message could not be saved"
//	@Security
//	@Router			/api/webhook/reconcile [post]
func (h *Handler) HandleReconcile(c *gin.Context) {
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
		h.lh.WithModule("reconsvc").Warn().Error(err).Log("reconcile not accepted")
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

// HandleOnReconcile (POST /api/webhook/on_reconcile): NACK. In ION Release 2
// the BPP sends /on_reconcile and never receives it; the BAP answers this
// BPP's proposals with /reconcile (phase RESPOND).
//
//	@Summary		Not used in ION Release 2
//	@ID			becknOnReconcile
//	@Description	Always NACKs: in Release 2 a BPP only sends /on_reconcile. The BAP's answer to this BPP's proposal arrives at /api/webhook/reconcile with phase RESPOND.
//	@Tags			beckn webhooks
//	@Accept			json
//	@Produce		json
//	@Param			body	body	server.BecknWebhookRequest	true	"Beckn message forwarded by onix-bpp"
//	@Failure		400	{object}	server.ReconNackResponse	"NACK"
//	@Security
//	@Router			/api/webhook/on_reconcile [post]
func (h *Handler) HandleOnReconcile(c *gin.Context) {
	var env struct {
		Context json.RawMessage `json:"context"`
	}
	_ = c.ShouldBindJSON(&env)
	c.JSON(http.StatusBadRequest, gin.H{"context": env.Context, "message": gin.H{"ack": gin.H{"status": "NACK"}},
		"error": gin.H{"code": "BAD_REQUEST", "message": "a BPP does not receive /on_reconcile in ION Release 2; send /reconcile"}})
}
