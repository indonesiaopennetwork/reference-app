package qrsvc

import (
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"time"

	"github.com/google/uuid"

	"github.com/ion/winroom/bap/internal/clientsvc"
)

// The QR scan simulator's demo. With QR_DEMO_ENABLED=true a scan may ask for
// it (ResolveRequest.DemoScenario = SINGLE); this BAP then plays the packet's
// merchant itself: no discover, select, init or confirm goes out. The rest
// is the real flow: candidates, orders, the order states and the console's
// live activity all use the same tables and code.
//
// A merchant packet's demo shows its merchant (marked "(demo)") with the
// prices and pictures stored on its items; an older packet without a merchant
// gets a stand-in shop and stable made-up prices. Demo orders get a
// transactions row without a buyer, so they never appear in anyone's shop
// order history.
const DemoSingle = "SINGLE" // the packet's merchant, played by this BAP

// demoBppID marks a demo transaction's seller.
const demoBppID = "demo.qr.local"

type demoMerchant struct {
	id, name    string
	distance    int
	deliveryFee float64
}

// demoMerchantFor is the shop the demo plays: the packet's merchant, or a
// stand-in for a packet without one. It sits at a fixed distance from
// wherever the buyer scans, so it has no street address.
func demoMerchantFor(p *Packet) demoMerchant {
	dm := demoMerchant{id: "demo-warung-bu-sri", name: "Warung Bu Sri", distance: 350, deliveryFee: 3000}
	if m := p.Merchant; m != nil {
		dm.id, dm.name = "demo-"+m.ProviderID, m.Name
		if dm.name == "" {
			dm.name = m.ProviderID
		}
	}
	dm.name += " (demo)"
	return dm
}

// Demo fulfilment: seconds after confirmation each stage is shown.
var demoStages = []struct {
	after time.Duration
	code  string
}{
	{0, "PENDING"}, {10 * time.Second, "PACKED"}, {25 * time.Second, "OUT_FOR_DELIVERY"}, {45 * time.Second, "DELIVERED"},
}

func validDemoScenario(s string) bool { return s == DemoSingle }

// demoUnitPrice is the item's stored price (a merchant packet's), else a
// stable made-up one: IDR 2,000 .. 15,000 in steps of 500.
func demoUnitPrice(it PacketItem) float64 {
	if it.Price != nil && *it.Price > 0 {
		return round2(*it.Price)
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(it.MatchType + ":" + it.MatchValue))
	return float64(2000 + (h.Sum32()%27)*500)
}

// resolveDemo answers a resolve with demo merchants instead of discover.
func (s *Service) resolveDemo(ctx context.Context, p *Packet, req ResolveRequest, scanID *uuid.UUID,
	resp *ResolveResponse) (*ResolveResponse, error) {
	scenario := req.DemoScenario
	if !s.cfg.QRDemoEnabled {
		return nil, newErr(400, "DEMO_DISABLED", "Demo scenarios are off on this BAP (QR_DEMO_ENABLED)")
	}
	if !validDemoScenario(scenario) {
		return nil, newErr(400, "INVALID_DEMO_SCENARIO", "demo_scenario must be SINGLE")
	}
	resp.DemoScenario = scenario

	token, tokenHash := newGuestToken()
	resp.GuestToken = token
	rc := demoCandidate(p, demoMerchantFor(p))
	id := uuid.New()
	if err := s.insertCandidate(ctx, id, p, scanID, tokenHash, nil, rc, packetNode(p, req), scenario); err != nil {
		return nil, fmt.Errorf("store demo candidate: %w", err)
	}
	cv := candidateView(id, rc, len(p.Items))
	cv.Recommended = true
	resp.Candidates = append(resp.Candidates, cv)
	resp.Mode = resolveMode(len(resp.Candidates))
	return resp, nil
}

// demoCandidate prices every packet item at dm (the demo merchant stocks everything).
func demoCandidate(p *Packet, dm demoMerchant) rankedCandidate {
	dist := float64(dm.distance)
	fee := dm.deliveryFee
	rc := rankedCandidate{
		m: &merchant{
			key: demoBppID + "|" + dm.id, bppID: demoBppID, providerID: dm.id, providerName: dm.name,
			distance: &dist,
		},
		deliveryFee: &fee,
	}
	for _, it := range p.Items {
		unit := demoUnitPrice(it)
		image := ""
		if it.ImageURL != nil {
			image = *it.ImageURL
		}
		rc.lines = append(rc.lines, candidateLine{
			PacketItemIDs: []string{it.ID}, Name: it.DisplayName, Image: image, UnitPrice: unit,
			Select: clientsvc.SelectItem{
				ResourceID: "demo-" + it.ID, OfferID: "demo-offer-" + it.ID, OfferName: it.DisplayName,
				Quantity: 1, ProviderID: dm.id, ProviderName: dm.name, BppID: demoBppID,
			},
		})
		rc.covered++
		rc.subtotal += unit
	}
	rc.subtotal = round2(rc.subtotal)
	return rc
}

// demoPricing prices lines plus the delivery fee; no tax.
func demoPricing(lines []candidateLine, fee *float64) Pricing {
	p := Pricing{Currency: currencyIDR, Breakup: []BreakupLine{}}
	for _, l := range lines {
		amt := round2(l.UnitPrice * float64(l.Select.Quantity))
		p.Breakup = append(p.Breakup, BreakupLine{Title: l.Name, Type: "BASE_PRICE", Amount: amt})
		p.ItemsSubtotal += amt
	}
	if fee != nil && *fee > 0 {
		p.DeliveryFee = *fee
		p.Breakup = append(p.Breakup, BreakupLine{Title: "Delivery fee", Type: "DELIVERY_CHARGE", Amount: *fee})
	}
	p.ItemsSubtotal = round2(p.ItemsSubtotal)
	p.GrandTotal = round2(p.ItemsSubtotal + p.DeliveryFee)
	return p
}

// quoteDemo stands in for select + on_select, for the buyer's chosen lines.
func (s *Service) quoteDemo(ctx context.Context, c *storedCandidate, lines []candidateLine, f *QuoteFulfillment) (*QuoteResponse, error) {
	txnID := uuid.New()
	if _, err := s.pool.Exec(ctx,
		`INSERT INTO transactions (transaction_id, bap_id, network_id, bpp_id, bpp_uri, status)
		 VALUES ($1, $2, $3, $4, '', 'QUOTE_RECEIVED')`,
		txnID, s.cfg.BapID, s.cfg.NetworkID, demoBppID); err != nil {
		return nil, fmt.Errorf("store demo transaction: %w", err)
	}
	fee, quoted := c.view.DeliveryFee, ""
	if f != nil {
		fee = demoDeliveryFee(c.view.DeliveryFee, f.Mode, f.PostalCode)
		quoted = quotedFulfillment(f.Mode, f.PostalCode, f.PickupPointID)
	}
	pricing := demoPricing(lines, fee)
	if err := s.insertOrder(ctx, txnID, c, nil, pricing, lines, quoted); err != nil {
		return nil, fmt.Errorf("store demo order: %w", err)
	}
	return s.quoteResponse(txnID, c, lines, pricing), nil
}

// checkoutDemo stands in for init + on_init (the demo merchant keeps its prices).
func (s *Service) checkoutDemo(ctx context.Context, o *storedOrder, mode, postalCode, unit, name, phone string) (*CheckoutResponse, error) {
	lines := o.lines
	// Priced as a seller would: no delivery for a pickup, by postal zone
	// for a delivery.
	pricing := demoPricing(lines, demoDeliveryFee(o.deliveryFee, mode, postalCode))
	linesJSON, _ := json.Marshal(lines)
	if _, err := s.pool.Exec(ctx,
		`UPDATE qr_orders SET state = $2, fulfillment_mode = $3, unit_label = NULLIF($4, ''), buyer_name = $5,
		        buyer_phone = $6, quoted_total = $7, lines = $8, last_error = NULL, updated_at = now()
		  WHERE transaction_id = $1`,
		o.txnID, StateAwaitingConfirm, mode, unit, name, phone, pricing.GrandTotal, linesJSON); err != nil {
		return nil, err
	}
	_, _ = s.pool.Exec(ctx, `UPDATE transactions SET status = 'INIT_RECEIVED', updated_at = now() WHERE transaction_id = $1`, o.txnID)
	return &CheckoutResponse{TransactionID: o.txnID.String(), State: StateAwaitingConfirm, ContractID: "demo-" + o.txnID.String()[:8], Pricing: pricing}, nil
}

// confirmDemo stands in for confirm + on_confirm.
func (s *Service) confirmDemo(ctx context.Context, txnID uuid.UUID) {
	_, _ = s.pool.Exec(ctx, `UPDATE transactions SET status = 'CONFIRMED', updated_at = now() WHERE transaction_id = $1`, txnID)
	if _, err := s.pool.Exec(ctx,
		`UPDATE qr_orders SET state = $2, last_error = NULL, updated_at = now() WHERE transaction_id = $1`,
		txnID, StateConfirmed); err != nil {
		s.log().Warn().Error(err).Log("update demo QR order after confirm failed")
	}
}

// demoFulfillment is the demo order's stage, from the time since it was confirmed.
func demoFulfillment(confirmedAt, now time.Time) string {
	code := demoStages[0].code
	for _, st := range demoStages {
		if now.Sub(confirmedAt) >= st.after {
			code = st.code
		}
	}
	return code
}
