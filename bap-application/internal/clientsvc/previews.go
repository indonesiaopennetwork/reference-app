package clientsvc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	dbsqlc "github.com/ion/winroom/bap/db/sqlc"
	"github.com/ion/winroom/bap/internal/preview"
)

// Preview and commit for cancel and update (ion-beckn.yaml context.try and
// context.requestDigest). A cancel, partial cancel, return or update first
// goes out as a preview (try true): the BPP answers with the result -- the
// refund, fees and new total -- and changes nothing. The buyer sees it and
// accepts (AcceptPreview: the same request again with try false and the
// digest of the exact preview body received) or declines. A preview the BPP
// sends on its own (an on_update with try true) is accepted the same way,
// with its own contract.

// ErrPreviewNotReady is returned when a preview can't be accepted (yet).
var ErrPreviewNotReady = errors.New("this preview cannot be accepted")

// sendPreview sends action (cancel or update) for contract with try true and
// returns the preview's id (its messageId). The transaction status does not
// change: nothing happens to the order until the commit.
func (s *ClientService) sendPreview(ctx context.Context, txnID uuid.UUID, action string, contract json.RawMessage) (uuid.UUID, error) {
	txn, err := dbsqlc.New(s.pool).GetTransaction(ctx, txnID)
	if err != nil {
		return uuid.Nil, fmt.Errorf("transaction %s not found: %w", txnID, err)
	}
	bppID, bppURI := s.resolveBPP(txn)
	msgID := uuid.New()
	try := true
	bctx := s.newContext(action, txnID.String(), msgID.String(), bppID, bppURI)
	bctx.Try = &try
	msgJSON, _ := json.Marshal(map[string]json.RawMessage{"contract": contract})

	// Recorded first: the callback may come back before sendToBPP returns.
	if err := preview.Sent(ctx, s.pool, msgID, txnID, action, contract); err != nil {
		return uuid.Nil, fmt.Errorf("record preview: %w", err)
	}
	if err := s.sendToBPP(ctx, s.cfg.BapCallerURL, action, txnID, msgID, s.cfg.NetworkID, BecknRequest{Context: bctx, Message: msgJSON}); err != nil {
		_, _ = preview.SetState(ctx, s.pool, msgID, preview.StateFailed, nackErrorText(err))
		return uuid.Nil, err
	}
	return msgID, nil
}

// AcceptPreview commits a received preview: the same action with try false
// and requestDigest, the digest of the preview body exactly as received. A
// preview the BAP asked for commits the contract it sent; one the BPP sent
// on its own commits the BPP's contract. The transaction moves to
// CANCEL_SENT / UPDATE_SENT; the BPP's answer (try false) arrives through the
// on_cancel / on_update webhook as before.
func (s *ClientService) AcceptPreview(ctx context.Context, id uuid.UUID) (string, error) {
	p, err := preview.Get(ctx, s.pool, id)
	if err != nil {
		return "", fmt.Errorf("preview %s not found: %w", id, err)
	}
	if p.State != preview.StateReceived || p.Digest == "" {
		return "", fmt.Errorf("%w: it is %s", ErrPreviewNotReady, p.State)
	}
	contract := p.RequestContract
	if p.StartedBy == preview.StartedByBPP {
		contract = p.PreviewContract
	}

	q := dbsqlc.New(s.pool)
	txn, err := q.GetTransaction(ctx, p.TransactionID)
	if err != nil {
		return "", fmt.Errorf("transaction %s not found: %w", p.TransactionID, err)
	}
	// Only one commit per preview, even if the buyer clicks twice.
	if moved, err := preview.SetState(ctx, s.pool, id, preview.StateAccepted, "", preview.StateReceived); err != nil || !moved {
		return "", fmt.Errorf("%w: it was already answered", ErrPreviewNotReady)
	}
	status := dbsqlc.TransactionStatusUPDATESENT
	if p.Action == "cancel" {
		status = dbsqlc.TransactionStatusCANCELSENT
	}
	bppID, bppURI := s.resolveBPP(txn)
	setStatus := func(st dbsqlc.TransactionStatus) error {
		return q.UpsertTransaction(ctx, dbsqlc.UpsertTransactionParams{
			TransactionID: p.TransactionID,
			BapID:         s.cfg.BapID,
			NetworkID:     &s.cfg.NetworkID,
			BppID:         &bppID,
			BppUri:        &bppURI,
			Status:        st,
		})
	}
	if err := setStatus(status); err != nil {
		return "", err
	}

	msgID := uuid.New()
	try := false
	bctx := s.newContext(p.Action, p.TransactionID.String(), msgID.String(), bppID, bppURI)
	bctx.Try = &try
	bctx.RequestDigest = &preview.RequestDigest{Digest: p.Digest}
	msgJSON, _ := json.Marshal(map[string]json.RawMessage{"contract": contract})
	_ = preview.Committed(ctx, s.pool, id, msgID)
	if err := s.sendToBPP(ctx, s.cfg.BapCallerURL, p.Action, p.TransactionID, msgID, s.cfg.NetworkID, BecknRequest{Context: bctx, Message: msgJSON}); err != nil {
		// Refused (e.g. the order changed since the preview): nothing
		// happened, so the order goes back to where it was.
		_, _ = preview.SetState(ctx, s.pool, id, preview.StateFailed, nackErrorText(err))
		_ = setStatus(txn.Status)
		return "", err
	}
	return string(status), nil
}

// DeclinePreview closes a preview the buyer does not want (or a failed one
// they have seen); nothing is sent.
func (s *ClientService) DeclinePreview(ctx context.Context, id uuid.UUID) error {
	moved, err := preview.SetState(ctx, s.pool, id, preview.StateDeclined, "",
		preview.StateSent, preview.StateReceived, preview.StateFailed)
	if err != nil {
		return err
	}
	if !moved {
		return fmt.Errorf("%w: it was already answered", ErrPreviewNotReady)
	}
	return nil
}

// ListPreviews returns a transaction's previews still to be dealt with,
// newest first.
func (s *ClientService) ListPreviews(ctx context.Context, txnID uuid.UUID) ([]preview.Preview, error) {
	return preview.Open(ctx, s.pool, txnID)
}

// nackErrorText is the error message of a NACK in err, or err's text: the
// seller's reason when the send already read one from the adapter's
// response (see nackReason in service.go), else the message in the response
// body the error carries.
func nackErrorText(err error) string {
	msg := err.Error()
	const rejected = "seller rejected the request: "
	if i := strings.Index(msg, rejected); i >= 0 {
		return msg[i+len(rejected):]
	}
	if i := strings.Index(msg, "{"); i >= 0 {
		var nack struct {
			Message struct {
				Error struct {
					Message string `json:"message"`
				} `json:"error"`
			} `json:"message"`
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal([]byte(msg[i:]), &nack) == nil {
			if m := nack.Message.Error.Message; m != "" {
				return m
			}
			if m := nack.Error.Message; m != "" {
				return m
			}
		}
	}
	return msg
}

// CancelConfirmed cancels for a buyer who has already confirmed on a screen
// that does not show previews (the QR guest order page): it asks for the
// preview, waits up to wait for the BPP's answer and commits it at once.
func (s *ClientService) CancelConfirmed(ctx context.Context, req *ClientCancelRequest, wait time.Duration) error {
	id, err := s.Cancel(ctx, req)
	if err != nil {
		return err
	}
	deadline := time.Now().Add(wait)
	for {
		p, err := preview.Get(ctx, s.pool, id)
		if err != nil {
			return err
		}
		switch p.State {
		case preview.StateReceived:
			_, err := s.AcceptPreview(ctx, id)
			return err
		case preview.StateSent:
		default:
			return fmt.Errorf("cancel preview %s: %s", strings.ToLower(p.State), p.Error)
		}
		if time.Now().After(deadline) {
			_, _ = preview.SetState(ctx, s.pool, id, preview.StateFailed, "the seller did not answer the cancel preview in time", preview.StateSent)
			return errors.New("the seller did not answer the cancel preview in time")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
}
