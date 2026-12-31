package catalog

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// PromotionError lists every way a catalog's promotion offers break the
// TradeOffer schema's offerType / mechanics rules or ION-R2-TRD-0008. Such a
// catalog is not published: the network would refuse it.
type PromotionError struct{ Problems []string }

func (e *PromotionError) Error() string {
	return "promotion offers break the TradeOffer schema or ION-R2-TRD-0008: " + strings.Join(e.Problems, "; ")
}

// mechanicsGroup is the mechanics group each offerType needs (TradeOffer
// IONTradeOffer allOf). LIST_PRICE and AUCTION take no mechanics group.
var mechanicsGroup = map[string]string{
	"DISCOUNT":      "discount",
	"FLASH_SALE":    "discount",
	"BUY_X_GET_Y":   "buyXGetY",
	"BUNDLE":        "bundle",
	"CASHBACK":      "cashback",
	"VOUCHER":       "voucher",
	"FREE_DELIVERY": "freeDelivery",
}

var offerTypes = map[string]bool{"LIST_PRICE": true, "AUCTION": true}

var stackingGroups = map[string]bool{"PLATFORM": true, "SELLER": true, "PAYMENT": true, "BRAND": true, "SHIPPING": true, "CASHBACK": true}

func init() {
	for t := range mechanicsGroup {
		offerTypes[t] = true
	}
}

// CheckPromotions returns a *PromotionError when a Trade offer's promotion
// fields break the TradeOffer schema or ION-R2-TRD-0008, or nil:
//
//   - offerType is one of the schema's values; mechanics needs offerType, has
//     exactly one group, and that group is the one the offerType needs;
//   - DiscountValue: PERCENT at most 100 (cap optional), AMOUNT with no cap,
//     value and cap above 0;
//   - a BASKET discount has minBasketAmount; a voucher has a code of 1-128
//     characters; a free delivery has minBasketAmount; buy X get Y has
//     quantities of at least 1 and rewardResourceIds only for LIST;
//   - ION-R2-TRD-0008: no legacy voucherCode / minBasketAmount /
//     maxDiscountAmount beside mechanics, and a BUNDLE's resourceIds are
//     exactly its components' resource ids, each listed once.
func CheckPromotions(catalogs ...Catalog) error {
	var problems []string
	for _, cat := range catalogs {
		for _, o := range cat.Offers {
			var attrs map[string]any
			if len(o.OfferAttributes) == 0 || json.Unmarshal(o.OfferAttributes, &attrs) != nil || attrs == nil {
				continue
			}
			if t, _ := attrs["@type"].(string); t != "" && t != "ion:IONTradeOffer" {
				continue
			}
			problems = append(problems, checkPromotionOffer(o, attrs)...)
		}
	}
	if len(problems) > 0 {
		return &PromotionError{Problems: problems}
	}
	return nil
}

func checkPromotionOffer(o Offer, attrs map[string]any) (problems []string) {
	bad := func(format string, args ...any) {
		problems = append(problems, fmt.Sprintf("offer %s: ", o.ID)+fmt.Sprintf(format, args...))
	}
	offerType, hasType := attrs["offerType"].(string)
	if _, present := attrs["offerType"]; present && (!hasType || !offerTypes[offerType]) {
		bad("offerType %v is not one of LIST_PRICE, DISCOUNT, BUY_X_GET_Y, BUNDLE, CASHBACK, VOUCHER, FREE_DELIVERY, AUCTION, FLASH_SALE", attrs["offerType"])
		return
	}
	if g, ok := attrs["stackingGroup"].(string); ok && !stackingGroups[g] {
		bad("stackingGroup %q is not one of PLATFORM, SELLER, PAYMENT, BRAND, SHIPPING, CASHBACK", g)
	}

	rawMech, hasMech := attrs["mechanics"]
	if want := mechanicsGroup[offerType]; want != "" && !hasMech {
		bad("offerType %s needs offerAttributes.mechanics.%s", offerType, want)
		return
	}
	if !hasMech || rawMech == nil {
		return
	}
	mech, _ := rawMech.(map[string]any)
	if !hasType {
		bad("mechanics needs offerType")
	}
	// ION-R2-TRD-0008: no legacy flat promotion fields beside mechanics.
	for _, f := range []string{"voucherCode", "minBasketAmount", "maxDiscountAmount"} {
		if v, ok := attrs[f]; ok && v != nil {
			bad("[ION-R2-TRD-0008] legacy field offerAttributes.%s cannot be combined with mechanics", f)
		}
	}
	if len(mech) != 1 {
		groups := make([]string, 0, len(mech))
		for k := range mech {
			groups = append(groups, k)
		}
		sort.Strings(groups)
		bad("mechanics must have exactly one group, has %d (%s)", len(mech), strings.Join(groups, ", "))
		return
	}
	var group string
	var body map[string]any
	for k, v := range mech {
		group = k
		body, _ = v.(map[string]any)
	}
	if want := mechanicsGroup[offerType]; hasType && want != group {
		if want == "" {
			bad("offerType %s takes no mechanics, found mechanics.%s", offerType, group)
		} else {
			bad("offerType %s needs mechanics.%s, found mechanics.%s", offerType, want, group)
		}
		return
	}
	if body == nil {
		bad("mechanics.%s must be an object", group)
		return
	}
	at := "mechanics." + group
	positive := func(field string, required bool) {
		v, ok := body[field]
		if !ok {
			if required {
				bad("%s.%s is required", at, field)
			}
			return
		}
		if n, isNum := v.(float64); !isNum || n <= 0 {
			bad("%s.%s must be a number above 0", at, field)
		}
	}
	atLeastOne := func(field string) {
		if n, ok := body[field].(float64); !ok || n < 1 || n != float64(int64(n)) {
			bad("%s.%s must be a whole number of at least 1", at, field)
		}
	}

	switch group {
	case "discount":
		problems = append(problems, discountValueProblems(o.ID, at+".discount", body["discount"])...)
		switch body["appliesTo"] {
		case "ITEM":
			positive("minBasketAmount", false)
		case "BASKET":
			positive("minBasketAmount", true)
		default:
			bad("%s.appliesTo must be ITEM or BASKET", at)
		}
	case "voucher":
		code, _ := body["code"].(string)
		if n := len([]rune(code)); n < 1 || n > 128 {
			bad("%s.code must be 1 to 128 characters", at)
		}
		problems = append(problems, discountValueProblems(o.ID, at+".discount", body["discount"])...)
		positive("minBasketAmount", false)
	case "freeDelivery":
		positive("minBasketAmount", true)
		positive("maxDiscountAmount", false)
	case "buyXGetY":
		atLeastOne("buyQuantity")
		atLeastOne("getQuantity")
		problems = append(problems, discountValueProblems(o.ID, at+".rewardDiscount", body["rewardDiscount"])...)
		_, hasList := body["rewardResourceIds"]
		switch body["rewardScope"] {
		case "LIST":
			if ids, _ := body["rewardResourceIds"].([]any); len(ids) == 0 {
				bad("%s.rewardResourceIds is required when rewardScope is LIST", at)
			}
		case "SAME_RESOURCE", "SAME_FAMILY":
			if hasList {
				bad("%s.rewardResourceIds is only allowed when rewardScope is LIST", at)
			}
		default:
			bad("%s.rewardScope must be SAME_RESOURCE, SAME_FAMILY or LIST", at)
		}
	case "cashback":
		problems = append(problems, discountValueProblems(o.ID, at+".benefit", body["benefit"])...)
		for _, f := range []string{"creditedAs", "creditedAfter", "fundedBy"} {
			if s, _ := body[f].(string); s == "" {
				bad("%s.%s is required", at, f)
			}
		}
	case "bundle":
		comps, _ := body["components"].([]any)
		if len(comps) < 2 {
			bad("%s.components needs at least 2 components", at)
		}
		var ids []string
		seen := map[string]bool{}
		for i, c := range comps {
			cm, _ := c.(map[string]any)
			id, _ := cm["resourceId"].(string)
			if id == "" {
				bad("%s.components[%d].resourceId is required", at, i)
				continue
			}
			if q, ok := cm["quantity"].(float64); !ok || q < 1 || q != float64(int64(q)) {
				bad("%s.components[%d].quantity must be a whole number of at least 1", at, i)
			}
			if seen[id] {
				bad("[ION-R2-TRD-0008] %s.components: resourceId %s is listed more than once", at, id)
			}
			seen[id] = true
			ids = append(ids, id)
		}
		covered := map[string]bool{}
		for _, id := range o.ResourceIDs {
			covered[id] = true
		}
		same := len(covered) == len(seen)
		for id := range seen {
			same = same && covered[id]
		}
		if !same {
			bad("[ION-R2-TRD-0008] BUNDLE resourceIds %v must exactly match the components' resource ids %v", o.ResourceIDs, ids)
		}
	default:
		bad("mechanics.%s is not a promotion group", group)
	}
	return problems
}

// discountValueProblems checks a DiscountValue.
func discountValueProblems(offerID, at string, raw any) (problems []string) {
	bad := func(format string, args ...any) {
		problems = append(problems, fmt.Sprintf("offer %s: %s", offerID, at)+fmt.Sprintf(format, args...))
	}
	d, ok := raw.(map[string]any)
	if !ok {
		bad(" is required (type PERCENT or AMOUNT, value)")
		return
	}
	value, isNum := d["value"].(float64)
	if !isNum || value <= 0 {
		bad(".value must be a number above 0")
	}
	_, hasCap := d["cap"]
	if hasCap {
		if c, ok := d["cap"].(float64); !ok || c <= 0 {
			bad(".cap must be a number above 0")
		}
	}
	switch d["type"] {
	case "PERCENT":
		if isNum && value > 100 {
			bad(".value is a percentage and cannot be above 100")
		}
	case "AMOUNT":
		if hasCap {
			bad(".cap is only allowed with type PERCENT")
		}
	default:
		bad(".type must be PERCENT or AMOUNT")
	}
	return problems
}
