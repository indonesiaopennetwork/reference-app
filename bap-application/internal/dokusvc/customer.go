package dokusvc

import (
	"strings"
	"unicode/utf8"
)

// Customer is the buyer of a DOKU Checkout order (the request's customer
// object). Values are taken as the buyer entered them; CreateCheckout puts
// them into DOKU's format: phone as {calling_code}{number} (6281...),
// country as a 2-letter ISO 3166-1 code, each cut to DOKU's maximum length.
type Customer struct {
	Name     string
	Email    string
	Phone    string
	Address  string
	City     string
	State    string
	Postcode string
	Country  string
}

// customerBody is DOKU's customer object.
type customerBody struct {
	Name     string `json:"name,omitempty"`
	Email    string `json:"email,omitempty"`
	Phone    string `json:"phone,omitempty"`
	Address  string `json:"address,omitempty"`
	City     string `json:"city,omitempty"`
	State    string `json:"state,omitempty"`
	Postcode string `json:"postcode,omitempty"`
	Country  string `json:"country,omitempty"`
}

// Maximum lengths from DOKU's Checkout API reference (customer object).
// city/state/postcode have none documented; a generous cap keeps a bad
// value from failing the whole checkout.
const (
	maxName     = 255
	maxEmail    = 128
	maxPhone    = 16
	maxAddress  = 400
	maxFreeText = 100
	maxPostcode = 10
)

// body is c in DOKU's format, or nil when c has nothing to send.
func (c *Customer) body() *customerBody {
	if c == nil {
		return nil
	}
	b := customerBody{
		Name:     cut(c.Name, maxName),
		Email:    cut(c.Email, maxEmail),
		Phone:    cut(dokuPhone(c.Phone), maxPhone),
		Address:  cut(c.Address, maxAddress),
		City:     cut(c.City, maxFreeText),
		State:    cut(c.State, maxFreeText),
		Postcode: cut(c.Postcode, maxPostcode),
		Country:  dokuCountry(c.Country),
	}
	if b == (customerBody{}) {
		return nil
	}
	return &b
}

// dokuPhone turns an Indonesian phone number in any of the forms buyers type
// (0812..., +62 812-..., 62812...) into DOKU's {calling_code}{number}
// (62812...). Anything else is sent as its digits, or not at all.
func dokuPhone(s string) string {
	var d strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			d.WriteRune(r)
		}
	}
	digits := d.String()
	switch {
	case digits == "":
		return ""
	case strings.HasPrefix(digits, "62"):
		return digits
	case strings.HasPrefix(digits, "0"):
		return "62" + digits[1:]
	case strings.HasPrefix(digits, "8"):
		return "62" + digits
	}
	return digits
}

// dokuCountry is a 2-letter ISO 3166-1 code, as DOKU requires: "ID" for
// Indonesia (the BAP's billing default), "" for anything it can't map.
func dokuCountry(s string) string {
	s = strings.ToUpper(strings.TrimSpace(s))
	switch s {
	case "IDN", "INDONESIA":
		return "ID"
	}
	if len(s) == 2 && s[0] >= 'A' && s[0] <= 'Z' && s[1] >= 'A' && s[1] <= 'Z' {
		return s
	}
	return ""
}

// cut trims s and shortens it to at most n characters.
func cut(s string, n int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return strings.TrimSpace(string([]rune(s)[:n]))
}

// masked is a copy of the request for logging, with the buyer's email,
// phone and street address hidden, so they don't reach the logs in full.
func (b checkoutRequestBody) masked() checkoutRequestBody {
	if b.Customer == nil {
		return b
	}
	c := *b.Customer
	c.Email = maskEmail(c.Email)
	c.Phone = maskTail(c.Phone, 3)
	if c.Address != "" {
		c.Address = "***"
	}
	b.Customer = &c
	return b
}

// maskEmail keeps the first letter of the local part and the domain:
// "budi@mail.com" -> "b***@mail.com".
func maskEmail(s string) string {
	at := strings.LastIndex(s, "@")
	if at <= 0 {
		return maskTail(s, 0)
	}
	return s[:1] + "***" + s[at:]
}

// maskTail hides all but the last keep characters of s.
func maskTail(s string, keep int) string {
	if s == "" {
		return ""
	}
	if len(s) <= keep {
		return "***"
	}
	return "***" + s[len(s)-keep:]
}

// maskResponseCustomer hides the buyer's email, phone and address in a
// decoded checkout response before it is logged: DOKU echoes the customer
// back under response.customer.
func maskResponseCustomer(v interface{}) {
	top, _ := v.(map[string]interface{})
	resp, _ := top["response"].(map[string]interface{})
	c, _ := resp["customer"].(map[string]interface{})
	if c == nil {
		return
	}
	if s, _ := c["email"].(string); s != "" {
		c["email"] = maskEmail(s)
	}
	if s, _ := c["phone"].(string); s != "" {
		c["phone"] = maskTail(s, 3)
	}
	if s, _ := c["address"].(string); s != "" {
		c["address"] = "***"
	}
}
