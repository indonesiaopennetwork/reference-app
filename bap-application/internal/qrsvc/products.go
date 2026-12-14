package qrsvc

import (
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/ion/winroom/bap/internal/clientsvc"
)

// Product search for the packet console's basket: instead of typing a match
// rule, the admin searches the network (a Beckn discover, through onix-bap
// like the rest of the QR flow) and picks products. A packet is
// merchant-specific: each result's suggested match names that merchant's own
// product (a merchant-specific ION_SKU), and once one product is picked the
// console searches only that merchant (bpp_id + provider_id).
//
// Browse mode: with provider_name and no search words, it lists everything
// that merchant sells (the console's city grid for a merchant such as
// OLEH-OLEH). Each result carries the product's City tag when its catalog
// sets one.

const maxProductResults = 60

// ProductResult is one product a merchant offers.
type ProductResult struct {
	ResourceID   string  `json:"resource_id"`
	Name         string  `json:"name"`
	ShortDesc    string  `json:"short_desc,omitempty"`
	Image        string  `json:"image,omitempty"`
	GTIN         string  `json:"gtin,omitempty"`
	ProviderID   string  `json:"provider_id"`
	ProviderName string  `json:"provider_name"`
	BppID        string  `json:"bpp_id"`
	Price        float64 `json:"price"`
	Currency     string  `json:"currency"`
	// The product's city, from its seller-defined City (or Kota) attribute
	// (resourceAttributes.additionalAttributes); empty when it has none.
	City string `json:"city,omitempty" example:"Bali"`
	// -1 when the merchant's catalog states no location, or no location was given.
	DistanceMeters int `json:"distance_meters"`
	// The packet item this product becomes when picked: ION_SKU with the
	// resource id, in a packet whose merchant is this product's
	// (bpp_id + provider_id). display_name is the full product name.
	DisplayName    string `json:"display_name"`
	SuggestedMatch struct {
		MatchType  string `json:"match_type" enums:"ION_SKU"`
		MatchValue string `json:"match_value"`
	} `json:"suggested_match"`
}

// ProductSearchResponse answers GET /api/v1/qr/products.
type ProductSearchResponse struct {
	Products []ProductResult `json:"products"`
	// True when results were limited to the radius around lat/lon.
	NearLocation bool `json:"near_location"`
}

// MerchantFilter limits a product search to one merchant; zero = all.
// ProviderName (the merchant's name) is sent to discover, and with no
// search words lists everything that merchant sells.
type MerchantFilter struct{ BppID, ProviderID, ProviderName string }

// SearchProducts runs a Beckn discover for q, around (lat, lon) when given,
// keeping only only's products when it names a merchant. With no q and a
// merchant name, it lists that merchant's products (browse mode).
func (s *Service) SearchProducts(ctx context.Context, q string, lat, lon *float64, radius int, only MerchantFilter) (*ProductSearchResponse, error) {
	q = strings.TrimSpace(q)
	only.ProviderName = strings.TrimSpace(only.ProviderName)
	browse := q == "" && only.ProviderName != ""
	if !browse && len(q) < 2 {
		return nil, newErr(400, "QUERY_TOO_SHORT", "Type at least 2 characters to search")
	}
	if s.cfg.QRDiscoverMethod == "GET" && s.cfg.CDSDiscoverURL == "" {
		return nil, newErr(503, "DISCOVERY_NOT_CONFIGURED", "This BAP has no discovery service configured (CDS_DISCOVER_URL)")
	}
	var spatial []map[string]any
	near := lat != nil && lon != nil && radius > 0
	if near {
		spatial = spatialWithin(*lat, *lon, radius)
	}
	resp, err := s.discoverReq(ctx, &clientsvc.ClientDiscoverRequest{TextSearch: q, ProviderName: only.ProviderName, Spatial: spatial})
	if err != nil {
		s.log().Warn().Error(err).Log("product search discover failed")
		return nil, newErr(502, "DISCOVERY_FAILED", "Couldn't search the network, try again shortly")
	}

	return &ProductSearchResponse{Products: collectProducts(resp, q, browse, only, lat, lon, near, radius), NearLocation: near}, nil
}

// collectProducts turns a discover response into search results: products
// matching every word of q, from only's merchant when it names one (in
// browse mode, a merchant with only's name), within radius when near;
// nearest first, then by name, at most maxProductResults.
func collectProducts(resp discoverResponse, q string, browse bool, only MerchantFilter, lat, lon *float64, near bool, radius int) []ProductResult {
	products := []ProductResult{}
	seen := map[string]bool{}
	terms := strings.Fields(strings.ToLower(q))
	for _, cat := range resp.Message.Catalogs {
		if only.BppID != "" && cat.BppID != only.BppID {
			continue
		}
		for _, res := range cat.Resources {
			if res.ID == "" || seen[cat.BppID+"|"+res.ID] || !hasAllTerms(res, terms) {
				continue
			}
			pr, ok := productResult(cat, res, lat, lon)
			if !ok || (only.ProviderID != "" && pr.ProviderID != only.ProviderID) {
				continue
			}
			// Browse mode: discover matched the name anywhere; keep that
			// merchant's own products.
			if browse && only.ProviderID == "" && !strings.EqualFold(strings.TrimSpace(pr.ProviderName), only.ProviderName) {
				continue
			}
			if near && pr.DistanceMeters > radius {
				continue
			}
			seen[cat.BppID+"|"+res.ID] = true
			products = append(products, pr)
		}
	}
	sort.SliceStable(products, func(a, b int) bool {
		pa, pb := products[a], products[b]
		if (pa.DistanceMeters < 0) != (pb.DistanceMeters < 0) {
			return pa.DistanceMeters >= 0
		}
		if pa.DistanceMeters != pb.DistanceMeters {
			return pa.DistanceMeters < pb.DistanceMeters
		}
		return pa.Name < pb.Name
	})
	if len(products) > maxProductResults {
		products = products[:maxProductResults]
	}
	return products
}

// hasAllTerms: every search word is in the product's own name/descriptions
// (discover also matches on the provider name).
func hasAllTerms(res resource, terms []string) bool {
	hay := strings.ToLower(res.Descriptor.Name + " " + res.Descriptor.ShortDesc + " " + res.Descriptor.LongDesc)
	for _, t := range terms {
		if !strings.Contains(hay, t) {
			return false
		}
	}
	return true
}

// productResult builds a result from a resource and its cheapest priced offer.
func productResult(cat catalog, res resource, lat, lon *float64) (ProductResult, bool) {
	var best *offer
	var bestPrice float64
	var currency string
	for i, o := range cat.Offers {
		if !contains(o.ResourceIDs, res.ID) {
			continue
		}
		if p, cur, _, ok := o.price(); ok && (best == nil || p < bestPrice) {
			best, bestPrice, currency = &cat.Offers[i], p, cur
		}
	}
	if best == nil {
		return ProductResult{}, false
	}
	prov := best.Provider
	if prov == nil || prov.ID == "" {
		prov = cat.Provider
	}
	if prov == nil {
		prov = &provider{}
	}
	pr := ProductResult{
		ResourceID: res.ID, Name: res.Descriptor.Name, ShortDesc: res.Descriptor.ShortDesc,
		ProviderID: prov.ID, ProviderName: prov.Descriptor.Name, BppID: cat.BppID,
		Price: bestPrice, Currency: currency, DistanceMeters: -1,
	}
	if pr.ProviderName == "" {
		pr.ProviderName = prov.ID
	}
	if pr.Currency == "" {
		pr.Currency = currencyIDR
	}
	if len(res.Descriptor.MediaFile) > 0 {
		pr.Image = res.Descriptor.MediaFile[0].URI
	}
	if lat != nil && lon != nil {
		if d, _, ok := nearest(prov.AvailableAt, *lat, *lon); ok {
			pr.DistanceMeters = int(d + 0.5)
		}
	}
	pr.DisplayName = strings.TrimSpace(res.Descriptor.Name)
	pr.GTIN = findGTIN(res.ResourceAttributes)
	pr.City = cityTag(res.ResourceAttributes)
	pr.SuggestedMatch.MatchType, pr.SuggestedMatch.MatchValue = "ION_SKU", res.ID
	return pr, true
}

// cityTag returns the value of the seller-defined City (or Kota) attribute
// in resourceAttributes.additionalAttributes, or "".
func cityTag(raw []byte) string {
	var attrs struct {
		Additional []struct {
			Name  string `json:"name"`
			Value any    `json:"value"`
		} `json:"additionalAttributes"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &attrs) != nil {
		return ""
	}
	for _, a := range attrs.Additional {
		if n := strings.TrimSpace(a.Name); strings.EqualFold(n, "City") || strings.EqualFold(n, "Kota") {
			if v, ok := a.Value.(string); ok {
				return strings.TrimSpace(v)
			}
		}
	}
	return ""
}

var (
	parenRE  = regexp.MustCompile(`\s*\([^)]*\)`)
	digitsRE = regexp.MustCompile(`^\d{8,14}$`)
)

// displayName is the product name without a bracketed translation (the words
// a scan searches discover with):
// "Keripik Singkong Balado (Spicy Cassava Chips)" -> "Keripik Singkong Balado".
func displayName(name string) string {
	if d := strings.TrimSpace(parenRE.ReplaceAllString(name, "")); d != "" {
		return d
	}
	return strings.TrimSpace(name)
}

// findGTIN returns a barcode stated in resourceAttributes: the first value
// of 8-14 digits under a key naming a GTIN / EAN / UPC / barcode.
func findGTIN(raw []byte) string {
	var attrs any
	if len(raw) == 0 || json.Unmarshal(raw, &attrs) != nil {
		return ""
	}
	var walk func(v any) string
	walk = func(v any) string {
		switch t := v.(type) {
		case map[string]any:
			for k, x := range t {
				lk := strings.ToLower(k)
				if strings.Contains(lk, "gtin") || strings.Contains(lk, "ean") || strings.Contains(lk, "upc") || strings.Contains(lk, "barcode") {
					switch val := x.(type) {
					case string:
						if digitsRE.MatchString(val) {
							return val
						}
					case float64:
						if s := strconv.FormatFloat(val, 'f', 0, 64); digitsRE.MatchString(s) {
							return s
						}
					}
				}
				if g := walk(x); g != "" {
					return g
				}
			}
		case []any:
			for _, x := range t {
				if g := walk(x); g != "" {
					return g
				}
			}
		}
		return ""
	}
	return walk(attrs)
}

// HandleProducts searches products for the packet console's basket.
//
//	@Summary		Search products for a packet's basket (Beckn discover)
//	@ID				qrProducts
//	@Description	Runs a Beckn discover for q (through onix-bap unless QR_DISCOVER_METHOD=GET), around lat/lon within radius_meters when given, and returns the matching products with the merchant-specific packet item each becomes. bpp_id + provider_id limit results to one merchant (a packet holds one merchant's products). With provider_name and no q it lists everything that merchant sells (browse mode). Each product carries its City tag (city) when its catalog sets one. Login, or the console access key, required.
//	@Tags			qr
//	@Produce		json
//	@Param			q				query		string	false	"Search words, 2+ characters (optional with provider_name)"
//	@Param			provider_name	query		string	false	"Merchant name; alone (no q), lists everything it sells"
//	@Param			lat				query		number	false	"Packet latitude"
//	@Param			lon				query		number	false	"Packet longitude"
//	@Param			radius_meters	query		int		false	"Packet radius"
//	@Param			bpp_id			query		string	false	"Only this merchant's BPP"
//	@Param			provider_id		query		string	false	"Only this merchant (provider)"
//	@Param			X-QR-Console-Key	header	string	false	"Shared access key (QR_CONSOLE_KEY), in place of a login"
//	@Success		200				{object}	ProductSearchResponse
//	@Failure		401				{object}	ErrorResponse
//	@Failure		502				{object}	ErrorResponse	"DISCOVERY_FAILED"
//	@Security		BearerAuth
//	@Router			/api/v1/qr/products [get]
func (h *Handler) HandleProducts(c *gin.Context) {
	if h.authorizeConsole(c, "Log in to search products") == consoleDenied {
		return
	}
	var lat, lon *float64
	if v, err := strconv.ParseFloat(c.Query("lat"), 64); err == nil && v >= -90 && v <= 90 {
		lat = &v
	}
	if v, err := strconv.ParseFloat(c.Query("lon"), 64); err == nil && v >= -180 && v <= 180 {
		lon = &v
	}
	radius, _ := strconv.Atoi(c.Query("radius_meters"))
	only := MerchantFilter{BppID: strings.TrimSpace(c.Query("bpp_id")), ProviderID: strings.TrimSpace(c.Query("provider_id")), ProviderName: c.Query("provider_name")}
	resp, err := h.svc.SearchProducts(c.Request.Context(), c.Query("q"), lat, lon, radius, only)
	if err != nil {
		fail(c, h.svc, err)
		return
	}
	c.JSON(http.StatusOK, resp)
}
