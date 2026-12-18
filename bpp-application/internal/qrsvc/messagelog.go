package qrsvc

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5/pgtype"

	dbsqlc "github.com/ion/winroom/bpp/db/sqlc"
)

// providerKey carries the seller a qr/* message is sent for, from the
// dashboard request to the message log.
type providerKey struct{}

func withProvider(ctx context.Context, provider string) context.Context {
	return context.WithValue(ctx, providerKey{}, provider)
}

// recordMessage writes one logged qr/* message to beckn_message_log, so it
// shows on the seller's Message Log page. Failures are warnings only.
func (h *Handler) recordMessage(ctx context.Context, m sent) {
	provider, _ := ctx.Value(providerKey{}).(string)
	ack := dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true}
	var code, msg *string
	if m.Err != nil {
		ack.AckStatus = dbsqlc.AckStatusNACK
		s := m.Err.Error()
		msg = &s
		var ce *callError
		if errors.As(m.Err, &ce) {
			code, msg = &ce.Code, &ce.Message
		}
	}
	var resp json.RawMessage
	if json.Valid(m.Response) {
		resp = m.Response
	}
	ms := int32(m.Duration.Milliseconds())
	err := dbsqlc.New(h.pool).InsertQRMessageLog(context.WithoutCancel(ctx), dbsqlc.InsertQRMessageLogParams{
		TransactionID:        pgtype.UUID{Bytes: m.TransactionID, Valid: true},
		MessageID:            m.MessageID,
		Action:               dbsqlc.BecknAction(m.Action),
		Url:                  nonEmpty(m.URL),
		BppID:                nonEmpty(h.cfg.BppID),
		BppUri:               nonEmpty(h.cfg.BppURI),
		NetworkID:            nonEmpty(h.cfg.NetworkID),
		AckStatus:            ack,
		RequestPayload:       m.Request,
		ResponsePayload:      resp,
		ErrorCode:            code,
		ErrorMessage:         msg,
		ProcessingDurationMs: &ms,
		ProviderID:           nonEmpty(provider),
	})
	if err != nil {
		h.lh.WithModule("qrsvc").Warn().Error(err).Log("failed to write beckn_message_log")
	}
}

func nonEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
