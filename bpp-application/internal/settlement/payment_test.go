package settlement

import (
	"reflect"
	"testing"
	"time"
)

// paidOrder is an order the buyer paid (IONPayment, PAID): 98,900 with a 3%
// finder fee on the 89,000 items -- 2,670 to the BAP, 96,230 to the BPP.
const paidOrder = `{
  "consideration": [{"id": "price-1", "considerationAttributes": {"totalAmount": 98900,
    "buyerFinderFee": {"feeAmount": 2670},
    "breakup": [{"type": "BASE_PRICE", "amount": 89000}, {"type": "TAX", "amount": 9900}]}}],
  "settlements": [{"id": "settlement-1", "considerationId": "price-1", "settlementAttributes": {
    "@context": "https://schema.ion.id/release2/schema/common/Payment/v1/context.jsonld",
    "@type": "ion:IONPayment", "method": "QRIS", "collectedBy": "BAP", "timing": "ON_ORDER",
    "status": "PAID", "currency": "IDR", "amount": 98900, "paidAt": "2026-12-20T10:00:00Z", "gatewayRef": "GW-1",
    "finderFee": {"feeType": "PERCENT", "feeValue": 3, "appliesTo": "ITEM_TOTAL"},
    "settlementAccounts": [{"holderRole": "BAP", "bankCode": "MANDIRI", "accountNumber": "1"},
                           {"holderRole": "BPP", "bankCode": "BCA", "accountNumber": "2"}]}}]}`

// cancelHalf replaces the order's price by one for half the items, as a
// partial cancellation does.
func cancelHalf(c map[string]any) {
	c["consideration"] = []any{
		map[string]any{"id": "price-1", "status": map[string]any{"code": "CANCELLED"}},
		map[string]any{"id": "price-1a", "considerationAttributes": map[string]any{"totalAmount": 49450.0,
			"breakup": []any{map[string]any{"type": "BASE_PRICE", "amount": 44500.0}}}},
	}
}

// cancelAll cancels the order's price, as a full cancellation does.
func cancelAll(c map[string]any) {
	c["consideration"] = []any{map[string]any{"id": "price-1", "status": map[string]any{"code": "CANCELLED"}}}
}

var refundAt = time.Date(2026, 12, 20, 11, 0, 0, 0, time.UTC)

// checkBalanced checks the IONPayment rule: the allocations plus
// refund.refundAmount add up to amount.
func checkBalanced(t *testing.T, attrs map[string]any) {
	t.Helper()
	sum := num(allocated(attrs, "BAP")) + num(allocated(attrs, "BPP")) + num(asMap(attrs["refund"])["refundAmount"])
	if round2(sum) != num(attrs["amount"]) {
		t.Errorf("allocations + refund = %v, amount %v", sum, attrs["amount"])
	}
}

func TestAPaymentWithoutARefund(t *testing.T) {
	c := contract(t, paidOrder)
	a := Refresh(c)
	_, attrs := Of(c)
	if a.Order != 98900 || a.Commission != 2670 || a.Net != 96230 || a.Refund != 0 {
		t.Errorf("figures = %+v", a)
	}
	if attrs["@type"] != PaymentType || attrs["status"] != "PAID" || attrs["amount"] != 98900.0 || attrs["refund"] != nil {
		t.Errorf("payment = %v", attrs)
	}
	for _, acc := range slice(attrs["settlementAccounts"]) {
		if m := asMap(acc); m["allocationFor"] != m["holderRole"] {
			t.Errorf("account %v: allocationFor %v", m["holderRole"], m["allocationFor"])
		}
	}
	if allocated(attrs, "BAP") != 2670.0 || allocated(attrs, "BPP") != 96230.0 {
		t.Errorf("allocations BAP %v BPP %v", allocated(attrs, "BAP"), allocated(attrs, "BPP"))
	}
	for _, k := range figureKeys {
		if attrs[k] != nil {
			t.Errorf("the payment carries the reconciliation figure %s", k)
		}
	}
	checkBalanced(t, attrs)
}

func TestAPartialRefundIsWrittenInThePayment(t *testing.T) {
	c := contract(t, paidOrder)
	cancelHalf(c)
	if !AddRefund(c, "refund-1-c1", 49450, ReasonBuyerCancellation, SourceGateway, "GW-R1", refundAt) {
		t.Fatal("no payment to refund")
	}
	a := Refresh(c)
	// The same figures as when the refund was a separate settlement.
	if a.Order != 98900 || a.Refund != 49450 || a.Commission != 1335 || a.Net != 48115 {
		t.Errorf("figures = %+v", a)
	}
	if !reflect.DeepEqual(a.RefundIDs, []string{"refund-1-c1"}) {
		t.Errorf("refund ids = %v", a.RefundIDs)
	}
	if n := len(slice(c["settlements"])); n != 1 {
		t.Errorf("%d settlements, want the payment only", n)
	}
	_, attrs := Of(c)
	want := map[string]any{"refundAmount": 49450.0, "refundMethod": "REFUND_TO_ORIGINAL", "refundReason": "BUYER_CANCELLATION"}
	if !reflect.DeepEqual(attrs["refund"], want) {
		t.Errorf("refund = %v, want %v", attrs["refund"], want)
	}
	if attrs["status"] != "PARTIALLY_REFUNDED" || attrs["amount"] != 98900.0 {
		t.Errorf("status %v amount %v, want PARTIALLY_REFUNDED on the 98,900 paid", attrs["status"], attrs["amount"])
	}
	if allocated(attrs, "BAP") != 1335.0 || allocated(attrs, "BPP") != 48115.0 {
		t.Errorf("allocations BAP %v BPP %v", allocated(attrs, "BAP"), allocated(attrs, "BPP"))
	}
	ev := asMap(slice(attrs["refundEvents"])[0])
	wantEv := map[string]any{"id": "refund-1-c1", "amount": 49450.0, "currency": "IDR", "reason": "BUYER_CANCELLATION",
		"status": "COMPLETED", "executionReference": "GW-R1", "paymentReference": "GW-1", "updatedAt": "2026-12-20T11:00:00Z"}
	if !reflect.DeepEqual(ev, wantEv) {
		t.Errorf("refund event = %v, want %v", ev, wantEv)
	}
	checkBalanced(t, attrs)

	// A second refund (a return) adds to the running total.
	cancelAll(c)
	AddRefund(c, "refund-1-c2", 44450, ReasonItemReturned, SourceGateway, "GW-R2", refundAt)
	a = Refresh(c)
	_, attrs = Of(c)
	if got := asMap(attrs["refund"])["refundAmount"]; got != 93900.0 || attrs["status"] != "PARTIALLY_REFUNDED" {
		t.Errorf("refundAmount %v status %v, want 93,900 PARTIALLY_REFUNDED (5,000 kept as fees)", got, attrs["status"])
	}
	if asMap(attrs["refund"])["refundReason"] != "ITEM_RETURNED" || a.Refund != 93900 {
		t.Errorf("refund = %v, figures %+v", attrs["refund"], a)
	}
	checkBalanced(t, attrs)
}

func TestAFullRefund(t *testing.T) {
	c := contract(t, paidOrder)
	cancelAll(c)
	AddRefund(c, "refund-1-c1", 98900, ReasonBuyerCancellation, SourceGateway, "GW-R1", refundAt)
	a := Refresh(c)
	_, attrs := Of(c)
	if a.Refund != 98900 || a.Commission != 0 || a.Net != 0 {
		t.Errorf("figures = %+v", a)
	}
	if attrs["status"] != "REFUNDED" || asMap(attrs["refund"])["refundAmount"] != 98900.0 {
		t.Errorf("payment = %v, want REFUNDED 98,900", attrs)
	}
	if allocated(attrs, "BAP") != 0.0 || allocated(attrs, "BPP") != 0.0 {
		t.Errorf("allocations BAP %v BPP %v, want 0", allocated(attrs, "BAP"), allocated(attrs, "BPP"))
	}
	checkBalanced(t, attrs)
}

// storedBeforeRelease2 is a paid order as stored before Release 2, half of it
// cancelled: IONSettlementReconciliation figures, and the refund a separate
// settlement already MATCHED in a reconciliation.
const storedBeforeRelease2 = `{
  "consideration": [{"id": "price-1", "status": {"code": "CANCELLED"}},
    {"id": "price-1a", "considerationAttributes": {"totalAmount": 49450, "buyerFinderFee": {"feeAmount": 1335},
      "breakup": [{"type": "BASE_PRICE", "amount": 44500}]}}],
  "settlements": [
    {"id": "settlement-1", "considerationId": "price-1", "settlementAttributes": {
      "@context": "https://schema.ion.id/release2/schema/common/Settlement/v1/context.jsonld",
      "@type": "ion:IONSettlementReconciliation", "method": "QRIS", "collectedBy": "BAP",
      "status": "PAID", "currency": "IDR", "paidAt": "2026-12-20T10:00:00Z", "gatewayRef": "GW-1",
      "finderFee": {"feeType": "PERCENT", "feeValue": 3, "appliesTo": "ITEM_TOTAL", "feeAmount": 1335},
      "orderAmount": {"value": 98900}, "commission": {"value": 1335}, "withholdingAmount": {"value": 0},
      "refundAmount": {"value": 49450}, "netPayable": {"value": 48115},
      "reconciliationId": "recon-1", "reconciliationStatus": "MATCHED",
      "settlementAccounts": [{"holderRole": "BAP", "bankCode": "MANDIRI", "accountNumber": "1"},
                             {"holderRole": "BPP", "bankCode": "BCA", "accountNumber": "2"}]}},
    {"id": "refund-1-c1", "considerationId": "price-1a", "status": "COMMITTED", "settlementAttributes": {
      "@context": "https://schema.ion.id/release2/schema/extension/trade/TradeSettlement/v1/context.jsonld",
      "@type": "ion:IONTradeSettlement", "method": "ONLINE", "settledAt": "2026-12-20T11:00:00Z",
      "settledAmount": 49450, "currency": "IDR", "gateway": {"name": "mock-gateway", "transactionId": "GW-R1"},
      "refund": {"amount": 49450, "method": "ONLINE", "timelineDays": 3, "status": "INITIATED", "source": "PAYMENT_GATEWAY"},
      "reconciliationId": "recon-1", "reconciliationStatus": "MATCHED"}}]}`

func TestAnOrderStoredBeforeRelease2IsStillRead(t *testing.T) {
	c := contract(t, storedBeforeRelease2)
	before := Compute(c, false)
	if before.Order != 98900 || before.Refund != 49450 || before.Commission != 1335 || before.Net != 48115 ||
		!reflect.DeepEqual(before.RefundIDs, []string{"refund-1-c1"}) {
		t.Errorf("figures read from the stored order = %+v", before)
	}
	if s := StateOf(c, "refund-1-c1"); s["reconciliationStatus"] != "MATCHED" {
		t.Errorf("refund state = %v", s)
	}

	// Sent on (CurrentContext): an IONPayment with the same figures, the
	// refund inside it, its reconciliation state kept.
	CurrentContext(c)
	if n := len(slice(c["settlements"])); n != 1 {
		t.Fatalf("%d settlements, want the payment only", n)
	}
	_, attrs := Of(c)
	if attrs["@type"] != PaymentType || attrs["@context"] != PaymentContext || attrs["amount"] != 98900.0 ||
		attrs["status"] != "PARTIALLY_REFUNDED" || asMap(attrs["refund"])["refundAmount"] != 49450.0 {
		t.Errorf("payment = %v", attrs)
	}
	if allocated(attrs, "BAP") != 1335.0 || allocated(attrs, "BPP") != 48115.0 {
		t.Errorf("allocations BAP %v BPP %v", allocated(attrs, "BAP"), allocated(attrs, "BPP"))
	}
	for _, k := range append(figureKeys, "settledAmount") {
		if attrs[k] != nil {
			t.Errorf("the payment still carries %s", k)
		}
	}
	if attrs["reconciliationStatus"] != "MATCHED" {
		t.Error("the payment's reconciliation state is kept")
	}
	if s := StateOf(c, "refund-1-c1"); s["reconciliationStatus"] != "MATCHED" || s["reconciliationId"] != "recon-1" {
		t.Errorf("refund state after conversion = %v", s)
	}
	ev := asMap(slice(attrs["refundEvents"])[0])
	if ev["id"] != "refund-1-c1" || ev["amount"] != 49450.0 || ev["status"] != "COMPLETED" || ev["executionReference"] != "GW-R1" {
		t.Errorf("refund event = %v", ev)
	}
	if after := Compute(c, false); !reflect.DeepEqual(after, before) {
		t.Errorf("figures after conversion = %+v, before %+v", after, before)
	}
	if got := RefundBreakup(c); len(got) != 1 || asMap(got[0])["referenceId"] != "refund-1-c1" {
		t.Errorf("refund breakup = %v", got)
	}
	checkBalanced(t, attrs)

	// Converting again changes nothing.
	again := contract(t, storedBeforeRelease2)
	CurrentContext(again)
	CurrentContext(again)
	if !reflect.DeepEqual(again, c) {
		t.Error("CurrentContext is not idempotent")
	}
}

func TestARefundAfterPayoutIsNotInTheAgreedFigures(t *testing.T) {
	c := contract(t, paidOrder)
	Refresh(c)
	cancelHalf(c)
	AddRefund(c, "refund-1-c1", 49450, ReasonItemReturned, SourceProvider, "GW-R1", refundAt)
	a := Compute(c, false)
	if a.Refund != 0 || a.RefundedAfterPayout != 49450 || len(a.RefundIDs) != 0 {
		t.Errorf("figures = %+v", a)
	}
	if got := Refunds(c); len(got) != 1 || got[0].Source != SourceProvider {
		t.Errorf("refunds = %+v", got)
	}
	Refresh(c)
	_, attrs := Of(c)
	// On the wire refund.refundAmount is every refund so far.
	if asMap(attrs["refund"])["refundAmount"] != 49450.0 {
		t.Errorf("refund = %v", attrs["refund"])
	}
	checkBalanced(t, attrs)
	if RefundBreakup(c) != nil {
		t.Error("a refund after payout is an adjustment, not in the refund breakup")
	}
}

func TestStateOfARefundEvent(t *testing.T) {
	c := contract(t, paidOrder)
	AddRefund(c, "refund-1-c1", 100, ReasonBuyerCancellation, SourceGateway, "GW-R1", refundAt)
	s := StateOf(c, "refund-1-c1")
	if s == nil {
		t.Fatal("no state for the refund")
	}
	s["reconciliationStatus"] = "AGREED"
	if r := Refunds(c); r[0].State["reconciliationStatus"] != "AGREED" {
		t.Errorf("refund state = %v", r[0].State)
	}
	if StateOf(c, "settlement-1")["status"] != "PAID" {
		t.Error("the payment's state is its settlementAttributes")
	}
	if StateOf(c, "nope") != nil {
		t.Error("an unknown id has no state")
	}
}

func TestAnAuthorizedPaymentIsAccepted(t *testing.T) {
	c := contract(t, paidOrder)
	_, attrs := Of(c)
	attrs["status"] = "AUTHORIZED"
	attrs["authorization"] = map[string]any{"reference": "AUTH-1", "authorizedAt": "2026-12-20T10:00:00Z", "amount": 98900.0}
	if v, ok := PaidAmount(attrs); !ok || v != 98900 {
		t.Errorf("paid = %v %v, want the authorized 98,900", v, ok)
	}
	a := Refresh(c)
	if a.Order != 98900 || attrs["status"] != "AUTHORIZED" || attrs["authorization"] == nil {
		t.Errorf("figures %+v, payment %v", a, attrs)
	}
	attrs["status"] = "FAILED"
	if _, ok := PaidAmount(attrs); ok {
		t.Error("a FAILED payment is not paid")
	}
}

func TestCustomerChargesStayOutOfTheFigures(t *testing.T) {
	c := contract(t, paidOrder)
	c["contractAttributes"] = map[string]any{"commercialModel": "COST_PLUS"}
	_, attrs := Of(c)
	charges := []any{map[string]any{"chargeType": "SERVICE_FEE", "amount": 2000.0, "excludedFromNetworkOrderValue": true}}
	attrs["customerCharges"] = charges
	a := Refresh(c)
	if a.Order != 98900 || a.Commission != 2670 || a.Net != 96230 {
		t.Errorf("figures = %+v", a)
	}
	if attrs["amount"] != 98900.0 || !reflect.DeepEqual(attrs["customerCharges"], charges) {
		t.Errorf("payment = %v", attrs)
	}
	checkBalanced(t, attrs)
}
