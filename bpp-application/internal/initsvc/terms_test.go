package initsvc

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/ion/winroom/bpp/db/sqlc"
	"github.com/ion/winroom/bpp/internal/config"
)

// store holds one offer, "offer-1", with a 5% finder fee and a P2D payout
// after delivery.
type store struct{}

func (store) GetOffer(_ context.Context, arg sqlc.GetOfferParams) (sqlc.Offer, error) {
	if arg.ID != "offer-1" {
		return sqlc.Offer{}, errors.New("no rows")
	}
	return sqlc.Offer{ID: "offer-1", OfferAttributes: json.RawMessage(
		`{"policies": {"settlement": {"settlementBasis": "AFTER_DELIVERY", "settlementWindow": "P2D"}}}`)}, nil
}

func (store) GetOfferConsiderations(_ context.Context, arg sqlc.GetOfferConsiderationsParams) ([]sqlc.OfferConsideration, error) {
	if arg.OfferID != "offer-1" {
		return nil, nil
	}
	return []sqlc.OfferConsideration{{ConsiderationAttributes: json.RawMessage(
		`{"totalAmount": 98900, "buyerFinderFee": {"feeType": "PERCENT", "feeValue": 5, "appliesTo": "ITEM_TOTAL"}}`)}}, nil
}

var cfg = &config.Config{BppID: "bpp", SettlementBasis: "AFTER_DELIVERY", SettlementWindow: "P1D",
	CommissionType: "PERCENT", CommissionValue: 3, CommissionAppliesTo: "ITEM_TOTAL",
	SettlementBankCode: "BCA", SettlementAccountNumber: "2", SettlementAccountName: "bpp"}

// initContract is an init for one unit of offerID at 89,000 + 9,900 tax, as a
// BAP sends it -- here claiming a 1% commission (in the offer's policy and
// on its price) and the earlier finderFee.
func initContract(offerID string) InitContract {
	var c InitContract
	_ = json.Unmarshal([]byte(`{
	  "commitments": [{"id": "c1", "status": {"descriptor": {"code": "ACTIVE"}},
	    "resources": [{"id": "r1", "quantity": {"unitQuantity": 1}}],
	    "commitmentAttributes": {"price": {"value": 89000}},
	    "offer": {"id": "`+offerID+`", "considerations": [{"id": "p", "considerationAttributes": {"totalAmount": 98900,
	      "commission": {"type": "PERCENT", "value": 1, "appliesTo": "ITEM_TOTAL"}}}],
	      "offerAttributes": {"policies": {"commission": [{"name": "Finder fee", "type": "PERCENT", "value": 1}]}}}}],
	  "consideration": [{"id": "price-1", "considerationAttributes": {"totalAmount": 98900,
	    "breakup": [{"type": "BASE_PRICE", "amount": 89000}, {"type": "TAX", "amount": 9900}]}}],
	  "settlements": [{"id": "settlement-1", "settlementAttributes": {
	    "@type": "ion:IONSettlementReconciliation", "status": "PENDING",
	    "finderFee": {"feeType": "PERCENT", "feeValue": 3, "appliesTo": "ITEM_TOTAL"},
	    "settlementAccounts": [{"holderRole": "BAP", "bankCode": "MANDIRI", "accountNumber": "1"}]}}]}`), &c)
	return c
}

func decode(t *testing.T, raw json.RawMessage) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestApplySellerTermsUsesTheStoredOfferTerms(t *testing.T) {
	c := initContract("offer-1")
	for i := 0; i < 2; i++ { // a resent init must not add the account twice
		if err := applySellerTerms(context.Background(), store{}, nil, &c, cfg); err != nil {
			t.Fatal(err)
		}
	}
	offer := decode(t, mustJSON(t, c.Commitments[0]))["offer"].(map[string]any)
	policy := offer["offerAttributes"].(map[string]any)["policies"].(map[string]any)["settlement"].(map[string]any)
	if policy["settlementWindow"] != "P2D" {
		t.Errorf("offer policy = %v, want the stored P2D", policy)
	}
	if _, ok := offer["offerAttributes"].(map[string]any)["policies"].(map[string]any)["commission"]; ok {
		t.Error("the offer's policies must carry no commission")
	}
	offerCA := offer["considerations"].([]any)[0].(map[string]any)["considerationAttributes"].(map[string]any)
	if fee := offerCA["buyerFinderFee"].(map[string]any); fee["feeValue"] != 5.0 || fee["feeType"] != "PERCENT" {
		t.Errorf("offer fee = %v, want the stored 5%% (not the BAP's 1%%)", fee)
	}
	if _, ok := offerCA["commission"]; ok {
		t.Error("the offer's price must carry no commission")
	}
	price := decode(t, c.Consideration[0].ConsiderationAttributes)
	if got := price["buyerFinderFee"].(map[string]any); !equal(got, map[string]any{"feeAmount": 4450.0}) {
		t.Errorf("price buyerFinderFee = %v, want feeAmount 4450", got)
	}
	attrs := decode(t, c.Settlements[0])["settlementAttributes"].(map[string]any)
	for _, k := range []string{"finderFee", "settlementBasis", "settlementWindow"} {
		if _, ok := attrs[k]; ok {
			t.Errorf("settlement still carries %s", k)
		}
	}
	accounts := asSlice(attrs["settlementAccounts"])
	if len(accounts) != 2 || accounts[1].(map[string]any)["holderRole"] != "BPP" || accounts[1].(map[string]any)["accountNumber"] != "2" {
		t.Fatalf("settlementAccounts = %v", accounts)
	}
	// Each share on the account that receives it: the BAP's echoed with the
	// commission, this BPP's added with the rest.
	bap, bpp := accounts[0].(map[string]any), accounts[1].(map[string]any)
	if bap["allocationFor"] != "BAP" || bap["allocatedAmount"] != 4450.0 {
		t.Errorf("BAP account = %v, want the commission 4,450", bap)
	}
	if bpp["allocationFor"] != "BPP" || bpp["allocatedAmount"] != 94450.0 || bpp["holderId"] == nil {
		t.Errorf("BPP account = %v, want 98,900 - 4,450 and its holderId", bpp)
	}
	if attrs["@type"] != "ion:IONPayment" || attrs["amount"] != 98900.0 || attrs["netPayable"] != nil {
		t.Errorf("payment = %v, want IONPayment with amount 98,900", attrs)
	}
}

func TestAnOfferWithoutStoredTermsGetsTheDefaults(t *testing.T) {
	c := initContract("offer-gone")
	if err := applySellerTerms(context.Background(), store{}, nil, &c, cfg); err != nil {
		t.Fatal(err)
	}
	price := decode(t, c.Consideration[0].ConsiderationAttributes)
	if got := price["buyerFinderFee"].(map[string]any)["feeAmount"]; got != 2670.0 {
		t.Errorf("commission = %v, want the default 3%% of 89,000", got)
	}
}

// An IONPayment declared with the terms in contractAttributes (before they
// moved to the offer) stays an IONPayment, the commission on the BAP's
// account and the rest on this BPP's.
func TestApplySellerTermsKeepsAnIONPayment(t *testing.T) {
	c := InitContract{
		ContractAttributes: json.RawMessage(`{"finderFee": {"feeType": "AMOUNT", "feeValue": 1000}}`),
		Consideration:      []Consideration{{ID: "price-1", ConsiderationAttributes: json.RawMessage(`{"totalAmount": 5000}`)}},
		Settlements: []json.RawMessage{json.RawMessage(`{"id": "s", "settlementAttributes": {"@type": "ion:IONPayment",
		  "settlementAccounts": [{"holderRole": "BAP", "bankCode": "MANDIRI", "accountNumber": "1"}]}}`)},
	}
	if err := applySellerTerms(context.Background(), store{}, nil, &c, cfg); err != nil {
		t.Fatal(err)
	}
	attrs := decode(t, c.Settlements[0])["settlementAttributes"].(map[string]any)
	accounts := asSlice(attrs["settlementAccounts"])
	if attrs["@type"] != "ion:IONPayment" || attrs["amount"] != 5000.0 || len(accounts) != 2 ||
		accounts[0].(map[string]any)["allocatedAmount"] != 1000.0 || accounts[1].(map[string]any)["allocatedAmount"] != 4000.0 {
		t.Errorf("settlement = %v", attrs)
	}
}

func mustJSON(t *testing.T, v any) json.RawMessage {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func equal(a, b map[string]any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}
