package main

import (
	"fmt"
	"strconv"
	"strings"
)

// promotionAttrs reads the optional promotion columns of a CSV row into the
// Release 2 IONTradeOffer fields offerType + mechanics (none when offer_type
// is empty or LIST_PRICE):
//
//	offer_type      VOUCHER | DISCOUNT (a basket discount) | FREE_DELIVERY
//	coupon_code     the voucher code (VOUCHER)
//	discount_type   PERCENT (default) | AMOUNT
//	discount_value  percentage (at most 100) or amount
//	discount_cap    most a PERCENT discount takes off (optional)
//	min_basket      minimum basket (required for DISCOUNT and FREE_DELIVERY)
//
// The BPP checks the result against the TradeOffer schema and
// ION-R2-TRD-0008 when the catalog is published.
func promotionAttrs(get func(string) string) (map[string]any, error) {
	offerType := strings.ToUpper(strings.TrimSpace(get("offer_type")))
	if offerType == "" || offerType == "LIST_PRICE" {
		return nil, nil
	}
	num := func(col string) (float64, bool, error) {
		v := strings.TrimSpace(get(col))
		if v == "" {
			return 0, false, nil
		}
		f, err := strconv.ParseFloat(v, 64)
		if err != nil || f <= 0 {
			return 0, false, fmt.Errorf("%s must be a number above 0, got %q", col, v)
		}
		return f, true, nil
	}
	discount := func() (map[string]any, error) {
		kind := strings.ToUpper(strings.TrimSpace(get("discount_type")))
		if kind == "" {
			kind = "PERCENT"
		}
		value, ok, err := num("discount_value")
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("discount_value is required for offer_type %s", offerType)
		}
		d := map[string]any{"type": kind, "value": value}
		switch kind {
		case "PERCENT":
			if value > 100 {
				return nil, fmt.Errorf("discount_value %v is a percentage above 100", value)
			}
			if c, ok, err := num("discount_cap"); err != nil {
				return nil, err
			} else if ok {
				d["cap"] = c
			}
		case "AMOUNT":
		default:
			return nil, fmt.Errorf("discount_type must be PERCENT or AMOUNT, got %q", kind)
		}
		return d, nil
	}
	minBasket, hasMin, err := num("min_basket")
	if err != nil {
		return nil, err
	}

	var mechanics map[string]any
	switch offerType {
	case "VOUCHER":
		code := strings.ToUpper(strings.TrimSpace(get("coupon_code")))
		if code == "" {
			return nil, fmt.Errorf("coupon_code is required for offer_type VOUCHER")
		}
		d, err := discount()
		if err != nil {
			return nil, err
		}
		v := map[string]any{"code": code, "discount": d}
		if hasMin {
			v["minBasketAmount"] = minBasket
		}
		mechanics = map[string]any{"voucher": v}
	case "DISCOUNT":
		d, err := discount()
		if err != nil {
			return nil, err
		}
		if !hasMin {
			return nil, fmt.Errorf("min_basket is required for a basket DISCOUNT")
		}
		mechanics = map[string]any{"discount": map[string]any{"discount": d, "appliesTo": "BASKET", "minBasketAmount": minBasket}}
	case "FREE_DELIVERY":
		if !hasMin {
			return nil, fmt.Errorf("min_basket is required for FREE_DELIVERY")
		}
		mechanics = map[string]any{"freeDelivery": map[string]any{"minBasketAmount": minBasket}}
	default:
		return nil, fmt.Errorf("offer_type must be VOUCHER, DISCOUNT, FREE_DELIVERY or LIST_PRICE, got %q", offerType)
	}
	return map[string]any{"offerType": offerType, "mechanics": mechanics}, nil
}
