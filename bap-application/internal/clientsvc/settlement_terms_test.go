package clientsvc

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	dbsqlc "github.com/ion/winroom/bap/db/sqlc"
	"github.com/ion/winroom/bap/internal/config"
	"github.com/ion/winroom/bap/internal/settlement"
)

// paidSession is a stand-in for the PAID payment_sessions row attachSettlement
// expects -- what dbsqlc.GetLatestPaidPaymentSession would return after a real
// DOKU notification.
func paidSession() *dbsqlc.PaymentSession {
	gatewayRef := "ref-1"
	method := "QRIS"
	return &dbsqlc.PaymentSession{
		InvoiceNumber: "inv-1",
		GatewayRef:    &gatewayRef,
		Method:        &method,
		PaidAt:        pgtype.Timestamptz{Time: time.Now(), Valid: true},
	}
}

func termsConfig() *config.Config {
	return &config.Config{SettlementBankCode: "MANDIRI", SettlementAccountNumber: "1", SettlementAccountName: "bap"}
}

// pricedContract is a quote (on_select) for one unit of an offer whose
// seller pays a 3% buyer finder fee on the item total.
func pricedContract() map[string]interface{} {
	return map[string]interface{}{
		"commitments": []interface{}{map[string]interface{}{"id": "c1",
			"commitmentAttributes": map[string]interface{}{"price": map[string]interface{}{"value": 90000.0}},
			"offer": map[string]interface{}{"id": "o1", "considerations": []interface{}{map[string]interface{}{"id": "p",
				"considerationAttributes": map[string]interface{}{"totalAmount": 99900.0,
					"buyerFinderFee": map[string]interface{}{"feeType": "PERCENT", "feeValue": 3.0, "appliesTo": "ITEM_TOTAL"}}}}}}},
		"consideration": []interface{}{map[string]interface{}{"id": "price-1",
			"considerationAttributes": map[string]interface{}{"totalAmount": 99900.0, "currency": "IDR",
				"breakup": []interface{}{map[string]interface{}{"type": "BASE_PRICE", "amount": 90000.0}}}}}}
}

// allocated is the allocatedAmount on the account of role (BAP or BPP).
func allocated(attrs map[string]interface{}, role string) interface{} {
	for _, raw := range asSlice(attrs["settlementAccounts"]) {
		if a := asObj(raw); a["holderRole"] == role {
			return a["allocatedAmount"]
		}
	}
	return nil
}

func TestInitDeclaresTheSettlement(t *testing.T) {
	c := pricedContract()
	if err := declareSettlement(c, termsConfig()); err != nil {
		t.Fatal(err)
	}
	st := asObj(asSlice(c["settlements"])[0])
	sa := asObj(st["settlementAttributes"])
	if sa["@type"] != "ion:IONPayment" || sa["@context"] != settlement.PaymentContext || sa["collectedBy"] != "BAP" || sa["status"] != "PENDING" || st["considerationId"] != "price-1" {
		t.Errorf("settlement = %v", st)
	}
	if _, ok := sa["finderFee"]; ok {
		t.Errorf("the buyer app declares no finder fee: %v", sa["finderFee"])
	}
	// amount is the quoted price; the BAP's account carries its share, the
	// seller's 3% of the 90,000 item total.
	if sa["amount"] != 99900.0 || allocated(sa, "BAP") != 2700.0 {
		t.Errorf("figures = %v", sa)
	}
	for _, k := range []string{"orderAmount", "commission", "netPayable", "withholdingAmount"} {
		if sa[k] != nil {
			t.Errorf("init carries the reconciliation figure %s", k)
		}
	}
	if acc := asObj(asSlice(sa["settlementAccounts"])[0]); acc["holderRole"] != "BAP" || acc["allocationFor"] != "BAP" || acc["accountNumber"] != "1" {
		t.Errorf("account = %v", acc)
	}
	if c["contractAttributes"] != nil {
		t.Errorf("terms belong on the settlement, not contractAttributes: %v", c["contractAttributes"])
	}
}

func TestConfirmPaysTheSettlementKeepingTheAgreedTerms(t *testing.T) {
	c := pricedContract()
	_ = declareSettlement(c, termsConfig())
	// What the BPP answered in on_init: its account, and the commission its
	// final price comes to.
	sa := asObj(asObj(asSlice(c["settlements"])[0])["settlementAttributes"])
	sa["settlementAccounts"] = append(asSlice(sa["settlementAccounts"]), map[string]interface{}{"holderRole": "BPP", "bankCode": "BCA", "accountNumber": "2"})
	price := asObj(asObj(asSlice(c["consideration"])[0])["considerationAttributes"])
	asObj(price["buyerFinderFee"])["feeAmount"] = 2500.0
	declaredID := asObj(asSlice(c["settlements"])[0])["id"]
	if err := attachSettlement(c, termsConfig(), paidSession(), ""); err != nil {
		t.Fatal(err)
	}
	st := asObj(asSlice(c["settlements"])[0])
	paid := asObj(st["settlementAttributes"])
	if st["id"] != declaredID || st["status"] != "COMMITTED" || paid["status"] != "PAID" || paid["paidAt"] == nil || paid["gatewayRef"] == nil {
		t.Errorf("paid settlement = %v", st)
	}
	if paid["amount"] != 99900.0 || allocated(paid, "BAP") != 2500.0 || allocated(paid, "BPP") != 97400.0 {
		t.Errorf("figures must use the commission the BPP stated: %v", paid)
	}
	if len(asSlice(paid["settlementAccounts"])) != 2 {
		t.Errorf("accounts agreed in init/on_init must be kept: %v", paid)
	}
}

// Direct mode (PAYMENT_MODE=direct) passes no payment session: the payment
// is mocked with a mock-gateway reference, as before DOKU was integrated.
func TestConfirmWithoutPaymentSessionUsesMockGateway(t *testing.T) {
	c := pricedContract()
	_ = declareSettlement(c, termsConfig())
	if err := attachSettlement(c, termsConfig(), nil, ""); err != nil {
		t.Fatal(err)
	}
	st := asObj(asSlice(c["settlements"])[0])
	paid := asObj(st["settlementAttributes"])
	ref, _ := paid["gatewayRef"].(string)
	if st["status"] != "COMMITTED" || paid["status"] != "PAID" || paid["paidAt"] == nil || !strings.HasPrefix(ref, mockGatewayName+"-") {
		t.Errorf("mock-paid settlement = %v", st)
	}
}

// An order stored before Release 2 (IONSettlementReconciliation figures, the
// refund a separate settlement) goes out in status / update as IONPayment
// with the same figures and the refund inside it.
func TestAnOrderStoredBeforeRelease2GoesOutAsIONPayment(t *testing.T) {
	stored := []byte(`{"consideration": [{"id": "price-1", "status": {"code": "CANCELLED"}},
	  {"id": "price-1a", "considerationAttributes": {"totalAmount": 2775, "buyerFinderFee": {"feeAmount": 0}}}],
	  "settlements": [
	    {"id": "settlement-1", "considerationId": "price-1", "settlementAttributes": {
	      "@context": "https://schema.ion.id/release2/schema/common/Settlement/v1/context.jsonld",
	      "@type": "ion:IONSettlementReconciliation", "status": "PAID", "paidAt": "2026-12-17T10:00:00Z", "currency": "IDR",
	      "orderAmount": {"value": 37750}, "commission": {"value": 0}, "withholdingAmount": {"value": 0},
	      "refundAmount": {"value": 34975}, "netPayable": {"value": 2775}, "reconciliationStatus": "AGREED",
	      "settlementAccounts": [{"holderRole": "BAP", "bankCode": "MANDIRI", "accountNumber": "1"},
	                             {"holderRole": "BPP", "bankCode": "BCA", "accountNumber": "2"}]}},
	    {"id": "refund-1-c1", "settlementAttributes": {"@type": "ion:IONTradeSettlement", "currency": "IDR",
	      "refund": {"amount": 34975, "source": "PAYMENT_GATEWAY"}, "reconciliationStatus": "MATCHED"}}]}`)
	var c map[string]interface{}
	if err := json.Unmarshal(currentPayment(stored), &c); err != nil {
		t.Fatal(err)
	}
	if n := len(asSlice(c["settlements"])); n != 1 {
		t.Fatalf("%d settlements, want the payment only", n)
	}
	pa := asObj(asObj(asSlice(c["settlements"])[0])["settlementAttributes"])
	if pa["@type"] != "ion:IONPayment" || pa["amount"] != 37750.0 || pa["status"] != "PARTIALLY_REFUNDED" ||
		asObj(pa["refund"])["refundAmount"] != 34975.0 || allocated(pa, "BAP") != 0.0 || allocated(pa, "BPP") != 2775.0 {
		t.Errorf("payment = %v", pa)
	}
	for _, k := range []string{"orderAmount", "commission", "netPayable", "withholdingAmount", "refundAmount"} {
		if pa[k] != nil {
			t.Errorf("still carries %s", k)
		}
	}
	if got := currentPayment([]byte(`not json`)); string(got) != "not json" {
		t.Errorf("an unparsable contract must pass through, got %s", got)
	}
}
