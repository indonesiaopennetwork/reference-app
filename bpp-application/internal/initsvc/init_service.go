package initsvc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/logharbour/logharbour"

	dbsqlc "github.com/ion/winroom/bpp/db/sqlc"
	"github.com/ion/winroom/bpp/internal/config"
	"github.com/ion/winroom/bpp/internal/deliveryarea"
	"github.com/ion/winroom/bpp/internal/httpclient"
)

// InitService handles the full /beckn/init flow:
//  1. Persist the contract state (participants, commitments, considerations, performances)
//     to the database — this is the "add-to-cart" equivalent in the Beckn lifecycle.
//  2. Build the on_init payload echoing back the enriched contract with its assigned id.
//  3. POST the on_init callback to the BAP.
//  4. Write INBOUND and OUTBOUND audit rows to beckn_message_log.
type InitService struct {
	pool       *pgxpool.Pool
	cfg        *config.Config
	lh         *logharbour.Logger
	httpClient *http.Client
}

func NewInitService(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger) *InitService {
	return &InitService{
		pool:       pool,
		cfg:        cfg,
		lh:         lh,
		httpClient: httpclient.New(30 * time.Second),
	}
}

// ProcessInit is called asynchronously after the BPP returns ACK to the BAP.
// It persists the contract state, calls on_init on the BAP, and logs both messages.
func (s *InitService) ProcessInit(ctx context.Context, req *InitRequest) {
	start := time.Now()

	txID, _ := uuid.Parse(req.Context.TransactionID)
	inboundMsgID, _ := uuid.Parse(req.Context.MessageID)
	reqJSON, _ := json.Marshal(req)

	prettyLog(fmt.Sprintf("← IN   INIT      | txn=%.8s… | bap=%s", req.Context.TransactionID, req.Context.BapID), req)

	// A performance without its mode or (for DELIVERY) without a complete
	// END stop destination, or a delivery address outside this seller's
	// coverage: no DRAFT contract; on_init carries the error instead (with
	// the contract echoed as received, while ONIX still requires message).
	refusal := checkDestination(req)
	if refusal == nil {
		refusal = s.checkDeliverable(ctx, req)
	}
	if refusal != nil {
		s.lh.WithModule("initsvc").Warn().Log(fmt.Sprintf("init refused on txn %s: %s", req.Context.TransactionID, refusalText(refusal)))
		s.writeMessageLog(ctx, dbsqlc.InsertMessageLogParams{
			TransactionID:        uuidToPgtype(txID),
			MessageID:            inboundMsgID,
			Action:               dbsqlc.BecknActionInit,
			Direction:            dbsqlc.MessageDirectionINBOUND,
			Url:                  strPtr("/webhook/init"),
			BapID:                strPtr(req.Context.BapID),
			BapUri:               strPtr(req.Context.BapURI),
			BppID:                strPtr(req.Context.BppID),
			BppUri:               strPtr(req.Context.BppURI),
			NetworkID:            strPtr(req.Context.NetworkID),
			AckStatus:            dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true},
			RequestPayload:       reqJSON,
			ProcessingDurationMs: durationMs(start),
		})
		outboundMsgID := uuid.New()
		s.callOnInit(ctx, txID, outboundMsgID, s.errorOnInit(req, outboundMsgID, refusal))
		return
	}

	// This seller's payout terms and settlement account go into the contract
	// before it is stored and echoed in on_init.
	if err := applySellerTerms(ctx, dbsqlc.New(s.pool), &req.Message.Contract, s.cfg); err != nil {
		s.lh.WithModule("initsvc").Warn().Error(err).Log("settlement terms not applied")
	}

	// Persist contract state and get (or create) the contract ID.
	contractID, err := s.persistContract(ctx, req)
	if err != nil {
		s.lh.WithModule("initsvc").Err().Error(err).Log("failed to persist contract state")
		// Still attempt to log INBOUND even on DB failure.
	}

	// Log INBOUND.
	s.writeMessageLog(ctx, dbsqlc.InsertMessageLogParams{
		TransactionID:        uuidToPgtype(txID),
		MessageID:            inboundMsgID,
		Action:               dbsqlc.BecknActionInit,
		Direction:            dbsqlc.MessageDirectionINBOUND,
		Url:                  strPtr("/webhook/init"),
		BapID:                strPtr(req.Context.BapID),
		BapUri:               strPtr(req.Context.BapURI),
		BppID:                strPtr(req.Context.BppID),
		BppUri:               strPtr(req.Context.BppURI),
		NetworkID:            strPtr(req.Context.NetworkID),
		AckStatus:            dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true},
		RequestPayload:       reqJSON,
		ProcessingDurationMs: durationMs(start),
	})

	if err != nil {
		return
	}

	// Build the on_init payload — echo the contract back with the assigned id.
	outboundMsgID := uuid.New()
	responseContract := req.Message.Contract
	responseContract.ID = contractID.String()

	onInitReq := OnInitRequest{
		Context: BecknContext{
			Version:       req.Context.Version,
			Action:        "on_init",
			Timestamp:     time.Now().UTC().Format(time.RFC3339),
			MessageID:     outboundMsgID.String(),
			TransactionID: req.Context.TransactionID,
			BapID:         req.Context.BapID,
			BapURI:        req.Context.BapURI,
			BppID:         req.Context.BppID,
			BppURI:        req.Context.BppURI,
			TTL:           req.Context.TTL,
			NetworkID:     req.Context.NetworkID,
		},
		Message: &OnInitMessage{Contract: responseContract},
	}

	// POST on_init through ONIX BPP caller (so the request is signed) and log OUTBOUND.
	s.callOnInit(ctx, txID, outboundMsgID, onInitReq)
}

// performanceAttributes is each performance's attributes, in order.
func performanceAttributes(req *InitRequest) []json.RawMessage {
	attrs := make([]json.RawMessage, len(req.Message.Contract.Performance))
	for i, p := range req.Message.Contract.Performance {
		attrs[i] = p.PerformanceAttributes
	}
	return attrs
}

// checkDestination returns the error to answer init with when a
// performance lacks performanceMode, or a DELIVERY one lacks an END stop
// with address, postalCode, ionAddressAttributes.provinsiCode and geo (the
// storefront pattern's init rules; see deliveryarea.CheckDestination).
func checkDestination(req *InitRequest) *AsyncError {
	p := deliveryarea.CheckDestination(performanceAttributes(req))
	if p == nil {
		return nil
	}
	message := "A required field is missing from the delivery performance."
	if p.Code == "SCH_INVALID_FORMAT" {
		message = "A field of the delivery performance has an invalid format."
	}
	return &AsyncError{
		Code:    p.Code,
		Message: message,
		Details: &AsyncErrorDetails{
			Path:  p.Path,
			Cause: &AsyncError{Code: "DELIVERY_DESTINATION_INCOMPLETE", Message: p.Message},
		},
	}
}

// refusalText is an init refusal for the log: its code, path and cause.
func refusalText(e *AsyncError) string {
	text := e.Code
	if e.Details != nil {
		if e.Details.Path != "" {
			text += " at " + e.Details.Path
		}
		if e.Details.Cause != nil {
			text += " (" + e.Details.Cause.Message + ")"
		}
	}
	return text
}

// checkDeliverable returns the error to answer init with when the order's
// delivery address is outside the seller's coverage, nil when it isn't (or
// when there is nothing to judge by: a pickup, or no valid postal code).
func (s *InitService) checkDeliverable(ctx context.Context, req *InitRequest) *AsyncError {
	dest, ok := deliveryarea.FindDestination(performanceAttributes(req))
	if !ok {
		return nil
	}
	providerID := ""
	for _, c := range req.Message.Contract.Commitments {
		if c.Offer != nil && c.Offer.Provider != nil && c.Offer.Provider.ID != "" {
			providerID = c.Offer.Provider.ID
			break
		}
	}
	fallback, _ := deliveryarea.ParseCoverage(s.cfg.DeliveryCoverage)
	coverage := deliveryarea.ProviderCoverage(ctx, s.pool, providerID, s.cfg.BppID, fallback)
	origin := deliveryarea.OriginPostalCode(ctx, s.pool, providerID, s.cfg.BppID, s.cfg.DeliveryOriginPostalCode)
	if deliveryarea.Deliverable(origin, dest.PostalCode, coverage) {
		return nil
	}
	return &AsyncError{
		Code:    "BIZ_FULFILLMENT_UNAVAILABLE",
		Message: "Delivery is not available to the given address.",
		Details: &AsyncErrorDetails{
			Path: dest.Path,
			Cause: &AsyncError{
				Code:    "OUTSIDE_DELIVERY_AREA",
				Message: fmt.Sprintf("Postal code %s is outside this seller's delivery area (%s, from %s).", dest.PostalCode, coverageText(coverage), origin),
			},
		},
	}
}

// coverageText says a coverage in words, for an error's cause.
func coverageText(c deliveryarea.Coverage) string {
	switch c {
	case deliveryarea.CoverageArea:
		return "same postal code only"
	case deliveryarea.CoverageCity:
		return "same city only"
	case deliveryarea.CoverageProvince:
		return "same province only"
	case deliveryarea.CoverageRegion:
		return "same region only"
	}
	return string(c)
}

// errorOnInit is the on_init that refuses init with e. message.contract
// (the contract as received) is kept unless AsyncErrorIncludeMessage is
// off: ONIX up to 1.9.x rejects an on_* without message.
func (s *InitService) errorOnInit(req *InitRequest, msgID uuid.UUID, e *AsyncError) OnInitRequest {
	out := OnInitRequest{
		Context: BecknContext{
			Version:       req.Context.Version,
			Action:        "on_init",
			Timestamp:     time.Now().UTC().Format(time.RFC3339),
			MessageID:     msgID.String(),
			TransactionID: req.Context.TransactionID,
			BapID:         req.Context.BapID,
			BapURI:        req.Context.BapURI,
			BppID:         req.Context.BppID,
			BppURI:        req.Context.BppURI,
			TTL:           req.Context.TTL,
			NetworkID:     req.Context.NetworkID,
		},
		Error: e,
	}
	if s.cfg.AsyncErrorIncludeMessage {
		out.Message = &OnInitMessage{Contract: req.Message.Contract}
	}
	return out
}

// persistContract writes all contract sub-entities to the DB in a single transaction.
// Returns the UUID of the contract row (new or existing).
func (s *InitService) persistContract(ctx context.Context, req *InitRequest) (uuid.UUID, error) {
	q := dbsqlc.New(s.pool)
	bppID := s.cfg.BppID

	txID, err := uuid.Parse(req.Context.TransactionID)
	if err != nil {
		return uuid.UUID{}, fmt.Errorf("invalid transactionId: %w", err)
	}

	// Look up existing DRAFT contract for this transaction, or create one.
	contractID, lookupErr := q.GetContractByTransactionID(ctx, dbsqlc.GetContractByTransactionIDParams{
		TransactionID: txID,
		BppID:         bppID,
	})

	if lookupErr != nil && !errors.Is(lookupErr, pgx.ErrNoRows) {
		return uuid.UUID{}, fmt.Errorf("contract lookup failed: %w", lookupErr)
	}

	// Extract contractAttributes JSON-LD context/type if present.
	caCtx, caType := extractJSONLDMeta(req.Message.Contract.ContractAttributes)
	caJSON := req.Message.Contract.ContractAttributes
	if len(caJSON) == 0 {
		caJSON = json.RawMessage("null")
	}

	if errors.Is(lookupErr, pgx.ErrNoRows) {
		// No existing contract — create a fresh one.
		// If the BAP supplied an ID use it; otherwise generate one.
		newID := uuid.New()
		if req.Message.Contract.ID != "" {
			if parsed, err := uuid.Parse(req.Message.Contract.ID); err == nil {
				newID = parsed
			}
		}
		contractID, err = q.InsertContract(ctx, dbsqlc.InsertContractParams{
			ID:                        newID,
			BppID:                     bppID,
			BapID:                     req.Context.BapID,
			BapUri:                    req.Context.BapURI,
			TransactionID:             txID,
			NetworkID:                 strPtr(req.Context.NetworkID),
			ContractAttributes:        caJSON,
			ContractAttributesContext: caCtx,
			ContractAttributesType:    caType,
		})
		if err != nil {
			return uuid.UUID{}, fmt.Errorf("insert contract: %w", err)
		}
	} else {
		// Update the existing contract's mutable fields.
		if err := q.UpdateContractAttributes(ctx, dbsqlc.UpdateContractAttributesParams{
			ID:                        contractID,
			BapUri:                    req.Context.BapURI,
			ContractAttributes:        caJSON,
			ContractAttributesContext: caCtx,
			ContractAttributesType:    caType,
		}); err != nil {
			return uuid.UUID{}, fmt.Errorf("update contract attributes: %w", err)
		}
	}

	// Persist participants.
	for _, p := range req.Message.Contract.Participants {
		paCtx, paType := extractJSONLDMeta(p.ParticipantAttributes)
		paJSON := p.ParticipantAttributes
		if len(paJSON) == 0 {
			paJSON = json.RawMessage("null")
		}
		descName := ""
		if p.Descriptor != nil {
			descName = p.Descriptor.Name
		}
		if err := q.UpsertParticipant(ctx, dbsqlc.UpsertParticipantParams{
			ID:                           p.ID,
			ContractID:                   contractID,
			DescriptorName:               strPtr(descName),
			ParticipantAttributes:        paJSON,
			ParticipantAttributesContext: paCtx,
			ParticipantAttributesType:    paType,
		}); err != nil {
			s.lh.WithModule("initsvc").Warn().Error(err).Log(fmt.Sprintf("upsert participant %q failed", p.ID))
		}
	}

	// Persist commitments, their offers, and link resources.
	for _, c := range req.Message.Contract.Commitments {
		commAttrJSON := c.CommitmentAttributes
		if len(commAttrJSON) == 0 {
			commAttrJSON = json.RawMessage("null")
		}
		commCtx, commType := extractJSONLDMeta(commAttrJSON)
		if err := q.UpsertCommitment(ctx, dbsqlc.UpsertCommitmentParams{
			ID:                          c.ID,
			ContractID:                  contractID,
			CommitmentAttributes:        commAttrJSON,
			CommitmentAttributesContext: commCtx,
			CommitmentAttributesType:    commType,
		}); err != nil {
			s.lh.WithModule("initsvc").Warn().Error(err).Log(fmt.Sprintf("upsert commitment %q failed", c.ID))
			continue
		}

		// Persist the offer if present.
		if c.Offer != nil {
			offerDescJSON, _ := json.Marshal(c.Offer.Descriptor)
			offerAttrJSON := c.Offer.OfferAttributes
			if len(offerAttrJSON) == 0 {
				offerAttrJSON = json.RawMessage("null")
			}
			resourceIDs := c.Offer.ResourceIDs
			if resourceIDs == nil {
				resourceIDs = []string{}
			}
			if err := q.UpsertCommitmentOffer(ctx, dbsqlc.UpsertCommitmentOfferParams{
				CommitmentID:    c.ID,
				ContractID:      contractID,
				OfferID:         c.Offer.ID,
				OfferDescriptor: offerDescJSON,
				OfferAttributes: offerAttrJSON,
				ResourceIds:     resourceIDs,
			}); err != nil {
				s.lh.WithModule("initsvc").Warn().Error(err).Log(fmt.Sprintf("upsert commitment offer %q failed", c.Offer.ID))
			}
		}
	}

	// Persist considerations.
	for _, con := range req.Message.Contract.Consideration {
		statusCode := "QUOTED"
		if con.Status != nil {
			statusCode = con.Status.Code
		}
		conAttrJSON := con.ConsiderationAttributes
		if len(conAttrJSON) == 0 {
			conAttrJSON = json.RawMessage("null")
		}
		conCtx, conType := extractJSONLDMeta(conAttrJSON)
		if err := q.UpsertConsideration(ctx, dbsqlc.UpsertConsiderationParams{
			ID:                             con.ID,
			ContractID:                     contractID,
			StatusCode:                     statusCode,
			ConsiderationAttributes:        conAttrJSON,
			ConsiderationAttributesContext: conCtx,
			ConsiderationAttributesType:    conType,
		}); err != nil {
			s.lh.WithModule("initsvc").Warn().Error(err).Log(fmt.Sprintf("upsert consideration %q failed", con.ID))
		}
	}

	// Persist performances (fulfillment units).
	for _, perf := range req.Message.Contract.Performance {
		statusCode := ""
		if perf.Status != nil {
			statusCode = perf.Status.Code
		}
		perfAttrJSON := perf.PerformanceAttributes
		if len(perfAttrJSON) == 0 {
			perfAttrJSON = json.RawMessage("null")
		}
		perfCtx, perfType := extractJSONLDMeta(perfAttrJSON)
		commitmentIDs := perf.CommitmentIDs
		if commitmentIDs == nil {
			commitmentIDs = []string{}
		}
		if err := q.UpsertPerformance(ctx, dbsqlc.UpsertPerformanceParams{
			ID:                           perf.ID,
			ContractID:                   contractID,
			StatusCode:                   strPtr(statusCode),
			CommitmentIds:                commitmentIDs,
			PerformanceAttributes:        perfAttrJSON,
			PerformanceAttributesContext: perfCtx,
			PerformanceAttributesType:    perfType,
		}); err != nil {
			s.lh.WithModule("initsvc").Warn().Error(err).Log(fmt.Sprintf("upsert performance %q failed", perf.ID))
		}
	}

	return contractID, nil
}

// callOnInit POSTs the on_init payload to the BAP and logs the OUTBOUND entry.
func (s *InitService) callOnInit(
	ctx context.Context,
	txID uuid.UUID,
	msgID uuid.UUID,
	req OnInitRequest,
) {
	start := time.Now()
	onInitURL, err := s.resolveOnInitURL(req.Context.BapURI)
	reqJSON, _ := json.Marshal(req)

	if err != nil {
		s.lh.WithModule("initsvc").Err().Error(err).Log("on_init target resolution failed")
		s.writeMessageLog(ctx, dbsqlc.InsertMessageLogParams{
			TransactionID:        uuidToPgtype(txID),
			MessageID:            msgID,
			Action:               dbsqlc.BecknActionOnInit,
			Direction:            dbsqlc.MessageDirectionOUTBOUND,
			BapID:                strPtr(req.Context.BapID),
			BapUri:               strPtr(req.Context.BapURI),
			BppID:                strPtr(req.Context.BppID),
			BppUri:               strPtr(req.Context.BppURI),
			NetworkID:            strPtr(req.Context.NetworkID),
			AckStatus:            dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusNACK, Valid: true},
			RequestPayload:       reqJSON,
			ErrorMessage:         errStrPtr(err),
			ProcessingDurationMs: durationMs(start),
		})
		return
	}

	var (
		respBody []byte
		callErr  error
	)

	defer func() {
		ackStatus := dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusACK, Valid: true}
		if callErr != nil {
			ackStatus = dbsqlc.NullAckStatus{AckStatus: dbsqlc.AckStatusNACK, Valid: true}
		}
		s.writeMessageLog(ctx, dbsqlc.InsertMessageLogParams{
			TransactionID:        uuidToPgtype(txID),
			MessageID:            msgID,
			Action:               dbsqlc.BecknActionOnInit,
			Direction:            dbsqlc.MessageDirectionOUTBOUND,
			Url:                  strPtr(onInitURL),
			BapID:                strPtr(req.Context.BapID),
			BapUri:               strPtr(req.Context.BapURI),
			BppID:                strPtr(req.Context.BppID),
			BppUri:               strPtr(req.Context.BppURI),
			NetworkID:            strPtr(req.Context.NetworkID),
			AckStatus:            ackStatus,
			RequestPayload:       reqJSON,
			ResponsePayload:      rawMessageOrNull(respBody),
			ErrorMessage:         errStrPtr(callErr),
			ProcessingDurationMs: durationMs(start),
		})
	}()

	prettyLog(fmt.Sprintf("→ OUT  ON_INIT   | txn=%.8s… | POST %s", txID, onInitURL), req)

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, onInitURL, bytes.NewReader(reqJSON))
	if err != nil {
		callErr = fmt.Errorf("build on_init request: %w", err)
		prettyLog(fmt.Sprintf("← ERR  ON_INIT   | txn=%.8s… | dur=%dms | %s", txID, time.Since(start).Milliseconds(), callErr), map[string]string{"error": callErr.Error()})
		s.lh.WithModule("initsvc").Err().Error(callErr).Log("on_init HTTP request build failed")
		return
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := s.httpClient.Do(httpReq)
	if err != nil {
		callErr = fmt.Errorf("on_init HTTP call to BAP failed: %w", err)
		prettyLog(fmt.Sprintf("← ERR  ON_INIT   | txn=%.8s… | dur=%dms | %s", txID, time.Since(start).Milliseconds(), callErr), map[string]string{"error": callErr.Error()})
		s.lh.WithModule("initsvc").Err().Error(callErr).Log("on_init call failed")
		return
	}
	defer resp.Body.Close() //nolint:errcheck

	respBody, _ = io.ReadAll(resp.Body)

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		callErr = fmt.Errorf("BAP returned non-2xx status %d: %s", resp.StatusCode, string(respBody))
		prettyLog(fmt.Sprintf("← ERR  ON_INIT   | txn=%.8s… | http=%d | dur=%dms | %s", txID, resp.StatusCode, time.Since(start).Milliseconds(), callErr), map[string]interface{}{"http_code": resp.StatusCode, "error": callErr.Error(), "response": json.RawMessage(respBody)})
		s.lh.WithModule("initsvc").Warn().Error(callErr).Log("on_init BAP response error")
		return
	}

	prettyLog(fmt.Sprintf("← ACK  ON_INIT   | txn=%.8s… | http=%d | dur=%dms", txID, resp.StatusCode, time.Since(start).Milliseconds()), map[string]interface{}{"http_code": resp.StatusCode, "response": json.RawMessage(respBody)})
	s.lh.WithModule("initsvc").Log("on_init sent successfully")
}

// resolveOnInitURL returns the ONIX BPP caller on_init endpoint.
// Priority:
//  1. BPP_CALLER_URL env/config (e.g. https://bpptest.remiges.tech/bpp/caller)
//  2. Derived from BPP_URI by replacing /bpp/receiver with /bpp/caller
func (s *InitService) resolveOnInitURL(_ string) (string, error) {
	base := strings.TrimSpace(s.cfg.BppCallerURL)
	if base == "" {
		base = strings.TrimSpace(s.cfg.BppURI)
		if base == "" {
			return "", fmt.Errorf("cannot resolve on_init URL: both BPP_CALLER_URL and BPP_URI are empty")
		}
		if strings.HasSuffix(base, "/") {
			base = strings.TrimSuffix(base, "/")
		}
		if strings.HasSuffix(base, "/bpp/receiver") {
			base = strings.TrimSuffix(base, "/bpp/receiver") + "/bpp/caller"
		} else {
			return "", fmt.Errorf("cannot derive caller URL from BPP_URI %q; set BPP_CALLER_URL", s.cfg.BppURI)
		}
	}
	base = strings.TrimRight(base, "/")
	return base + "/on_init", nil
}

// writeMessageLog inserts one audit row into beckn_message_log.
func (s *InitService) writeMessageLog(ctx context.Context, params dbsqlc.InsertMessageLogParams) {
	q := dbsqlc.New(s.pool)
	if err := q.InsertMessageLog(ctx, params); err != nil {
		s.lh.WithModule("initsvc").Warn().Error(err).Log("failed to write beckn_message_log")
	}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// extractJSONLDMeta pulls @context and @type from a JSON-LD blob.
// Returns nil pointers if the fields are absent so sqlc can store NULL.
func extractJSONLDMeta(raw json.RawMessage) (ctx *string, typ *string) {
	if len(raw) == 0 {
		return nil, nil
	}
	var m struct {
		Context string `json:"@context"`
		Type    string `json:"@type"`
	}
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, nil
	}
	if m.Context != "" {
		ctx = &m.Context
	}
	if m.Type != "" {
		typ = &m.Type
	}
	return ctx, typ
}

// rawMessageOrNull returns nil (SQL NULL) when b is empty so that
// pgx does not send an empty byte slice to a JSONB column, which
// Postgres rejects as invalid JSON.
func rawMessageOrNull(b []byte) json.RawMessage {
	if len(b) == 0 {
		return nil
	}
	return json.RawMessage(b)
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func errStrPtr(err error) *string {
	if err == nil {
		return nil
	}
	s := err.Error()
	return &s
}

func uuidToPgtype(id uuid.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: id, Valid: true}
}

func durationMs(start time.Time) *int32 {
	ms := int32(time.Since(start).Milliseconds())
	return &ms
}

// prettyLog prints a labelled pretty-JSON block to stdout.
func prettyLog(label string, v interface{}) {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		log.Printf("[beckn] %s\n(marshal error: %v)", label, err)
		return
	}
	log.Printf("[beckn] %s\n%s", label, string(b))
}
