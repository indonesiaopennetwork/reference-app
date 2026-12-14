package qrsvc

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/ion/winroom/bap/internal/clientsvc"
)

// catalogJSON builds a one-provider discover catalog. geo nil = no location.
func catalogJSON(bpp, providerID, providerName string, geo []float64, resources []map[string]any, offers []map[string]any) map[string]any {
	prov := map[string]any{"id": providerID, "descriptor": map[string]any{"name": providerName}}
	if geo != nil {
		prov["availableAt"] = []any{map[string]any{
			"geo":     map[string]any{"type": "Point", "coordinates": geo},
			"address": map[string]any{"streetAddress": "Jl. " + providerName},
		}}
	}
	return map[string]any{"bppId": bpp, "bppUri": "http://" + bpp, "provider": prov, "resources": resources, "offers": offers}
}

func res(id, name string, attrs map[string]any) map[string]any {
	r := map[string]any{"id": id, "descriptor": map[string]any{"name": name}}
	if attrs != nil {
		r["resourceAttributes"] = attrs
	}
	return r
}

func off(id, resourceID string, price, deliveryFee float64) map[string]any {
	ca := map[string]any{"totalAmount": price, "currency": "IDR"}
	if deliveryFee > 0 {
		ca["deliveryFee"] = map[string]any{"amount": deliveryFee}
	}
	return map[string]any{"id": id, "resourceIds": []string{resourceID},
		"considerations": []any{map[string]any{"considerationAttributes": ca}}}
}

func decode(t *testing.T, catalogs ...map[string]any) discoverResponse {
	t.Helper()
	b, _ := json.Marshal(map[string]any{"message": map[string]any{"catalogs": catalogs}})
	var r discoverResponse
	if err := json.Unmarshal(b, &r); err != nil {
		t.Fatal(err)
	}
	return r
}

// testScan is where the buyer scans in these tests: Kos Melati, Depok.
var testScan = &point{Lat: -6.3625, Lon: 106.8295}

func testPacket() *Packet {
	return &Packet{
		ID: "k8x2m9pq7r4w", RadiusMeters: 3000, Version: 1,
		Items: []PacketItem{
			{ID: "i1", MatchType: "GTIN", MatchValue: "8998866200301", DisplayName: "Indomie Goreng"},
			{ID: "i2", MatchType: "TEXT_QUERY", MatchValue: "aqua 600ml", DisplayName: "Aqua 600ml"},
			{ID: "i3", MatchType: "TEXT_QUERY", MatchValue: "chitato", DisplayName: "Chitato"},
		},
	}
}

func TestMatchRanksNearestCompleteMerchant(t *testing.T) {
	p := testPacket()
	near := []float64{106.8300, -6.3630} // ~80 m
	far := []float64{106.8400, -6.3700}  // ~1.4 km
	tooFar := []float64{106.9500, -6.3625}

	codes := decode(t,
		catalogJSON("bpp1", "warung", "Warung Bu Sri", near,
			[]map[string]any{res("r-indomie", "Indomie Goreng 85g", map[string]any{"gtin": "8998866200301"})},
			[]map[string]any{off("o-indomie", "r-indomie", 3500, 3000)}),
		catalogJSON("bpp1", "toko", "Toko Pak Budi", far,
			[]map[string]any{res("r-indomie2", "Mie Goreng", map[string]any{"identifiers": []any{map[string]any{"value": "8998866200301"}}})},
			[]map[string]any{off("o-indomie2", "r-indomie2", 3000, 5000)}),
		catalogJSON("bpp2", "jauh", "Toko Jauh", tooFar,
			[]map[string]any{res("r-indomie3", "Indomie", map[string]any{"gtin": "8998866200301"})},
			[]map[string]any{off("o-indomie3", "r-indomie3", 1000, 0)}),
	)
	aqua := decode(t,
		catalogJSON("bpp1", "warung", "Warung Bu Sri", near,
			[]map[string]any{res("r-aqua", "Aqua 600ml Botol", nil)},
			[]map[string]any{off("o-aqua", "r-aqua", 4000, 0)}),
		catalogJSON("bpp1", "toko", "Toko Pak Budi", far,
			[]map[string]any{res("r-aqua2", "AQUA 600ML", nil)},
			[]map[string]any{off("o-aqua2", "r-aqua2", 3800, 0)}),
	)
	chitato := decode(t,
		catalogJSON("bpp1", "warung", "Warung Bu Sri", near,
			[]map[string]any{res("r-chitato0", "Chitato Rasa Sapi", nil)},
			[]map[string]any{off("o-chitato0", "r-chitato0", 10000, 0)}),
		catalogJSON("bpp1", "toko", "Toko Pak Budi", far,
			[]map[string]any{res("r-chitato", "Chitato Sapi Panggang", nil)},
			[]map[string]any{off("o-chitato", "r-chitato", 11000, 0)}),
	)

	m := newMatcher(p, testScan, true)
	m.add(0, codes)
	m.add(1, aqua)
	m.add(2, chitato)
	sum := m.summarize()

	if len(sum.eligible) != 2 {
		t.Fatalf("want 2 eligible merchants (the far one is out of radius), got %d", len(sum.eligible))
	}
	first, second := sum.eligible[0], sum.eligible[1]
	if first.m.providerID != "warung" || second.m.providerID != "toko" {
		t.Fatalf("want warung (nearest) before toko, got %s, %s", first.m.providerID, second.m.providerID)
	}
	// One of each: the buyer picks quantities at quote.
	if first.subtotal != 3500+4000+10000 {
		t.Errorf("warung subtotal = %v", first.subtotal)
	}
	if first.deliveryFee == nil || *first.deliveryFee != 3000 {
		t.Errorf("warung delivery fee = %v", first.deliveryFee)
	}
	if second.covered != 3 || len(second.lines) != 3 {
		t.Errorf("toko should cover all 3 items, got covered=%d lines=%d", second.covered, len(second.lines))
	}
	if l := first.lines[0].Select; l.BppID != "bpp1" || l.ProviderID != "warung" || l.Quantity != 1 || l.OfferID != "o-indomie" {
		t.Errorf("select item not filled from the catalog: %+v", l)
	}

	// The same packet scanned next to Toko Jauh: only it is near enough there.
	elsewhere := newMatcher(&Packet{RadiusMeters: 3000, Items: p.Items[:1]}, &point{Lat: tooFar[1], Lon: tooFar[0]}, true)
	elsewhere.add(0, codes)
	if s := elsewhere.summarize(); len(s.eligible) != 1 || s.eligible[0].m.providerID != "jauh" {
		t.Fatalf("scanning elsewhere should find the merchants there, got %+v", s.eligible)
	}

	// The coverage check has no buyer position: every merchant counts, with no distance.
	anywhere := newMatcher(&Packet{RadiusMeters: 3000, Items: p.Items[:1]}, nil, false)
	anywhere.add(0, codes)
	if s := anywhere.summarize(); len(s.eligible) != 3 || s.eligible[0].m.distance != nil {
		t.Fatalf("coverage should count all 3 merchants without distance, got %+v", s.eligible)
	}
}

func TestDeliveryStreetIsTheScanLocation(t *testing.T) {
	nd := node{LocationLabel: "Jl. Margonda Raya, Beji, Depok", Lat: -6.3625, Lon: 106.8295}
	if got := deliveryStreet("Kos Melati kamar 12", nd); got != "Kos Melati kamar 12, Jl. Margonda Raya, Beji, Depok, GPS -6.36250,106.82950" {
		t.Fatalf("got %q", got)
	}
	if got := deliveryStreet("Rumah hijau", node{Lat: 1, Lon: 2}); got != "Rumah hijau, GPS 1.00000,2.00000" {
		t.Fatalf("no area label: got %q", got)
	}
}

func TestMissingItemAndUnlocated(t *testing.T) {
	p := testPacket()
	p.Items = p.Items[:2]
	aqua := decode(t, catalogJSON("bpp1", "nogeo", "Toko Tanpa Lokasi", nil,
		[]map[string]any{res("r-aqua", "Aqua 600ml", nil), res("r-indomie", "Indomie", map[string]any{"gtin": "8998866200301"})},
		[]map[string]any{off("o-aqua", "r-aqua", 4000, 0), off("o-indomie", "r-indomie", 3500, 0)}))

	strict := newMatcher(p, testScan, false)
	strict.add(0, aqua)
	strict.add(1, aqua)
	if sum := strict.summarize(); len(sum.eligible) != 0 {
		t.Fatalf("unlocated merchant must be excluded when not allowed")
	}

	loose := newMatcher(p, testScan, true)
	loose.add(0, aqua)
	loose.add(1, aqua)
	sum := loose.summarize()
	if len(sum.eligible) != 1 || sum.eligible[0].m.distance != nil {
		t.Fatalf("want 1 eligible unlocated merchant, got %+v", sum.eligible)
	}

	onlyAqua := newMatcher(p, testScan, true)
	onlyAqua.add(1, aqua)
	sum = onlyAqua.summarize()
	if len(sum.eligible) != 0 || len(sum.missing) != 1 || sum.missing[0] != "Indomie Goreng" {
		t.Fatalf("want Indomie Goreng missing, got %+v", sum.missing)
	}
}

func TestPartialMerchantsAreCandidates(t *testing.T) {
	p := testPacket()
	near := []float64{106.8300, -6.3630} // ~80 m
	far := []float64{106.8400, -6.3700}  // ~1.4 km
	// warung (near) sells Aqua only; toko (far) sells Aqua and Chitato; no one sells Indomie.
	aqua := decode(t,
		catalogJSON("bpp1", "warung", "Warung Bu Sri", near,
			[]map[string]any{res("r-aqua", "Aqua 600ml", nil)}, []map[string]any{off("o-aqua", "r-aqua", 4000, 0)}),
		catalogJSON("bpp1", "toko", "Toko Pak Budi", far,
			[]map[string]any{res("r-aqua2", "Aqua 600ml", nil)}, []map[string]any{off("o-aqua2", "r-aqua2", 3800, 0)}))
	chitato := decode(t, catalogJSON("bpp1", "toko", "Toko Pak Budi", far,
		[]map[string]any{res("r-chitato", "Chitato Sapi", nil)}, []map[string]any{off("o-chitato", "r-chitato", 11000, 0)}))

	m := newMatcher(p, testScan, true)
	m.add(1, aqua)
	m.add(2, chitato)
	sum := m.summarize()

	if len(sum.eligible) != 0 {
		t.Fatalf("no merchant has every item, got %d eligible", len(sum.eligible))
	}
	if len(sum.candidates) != 2 {
		t.Fatalf("want both partial merchants as candidates, got %d", len(sum.candidates))
	}
	// More items beats nearer.
	first, second := sum.candidates[0], sum.candidates[1]
	if first.m.providerID != "toko" || first.covered != 2 || second.m.providerID != "warung" || second.covered != 1 {
		t.Fatalf("want toko (2 items) before warung (1 item), got %s/%d, %s/%d", first.m.providerID, first.covered, second.m.providerID, second.covered)
	}
	if len(second.missing) != 2 || second.missing[0] != "Indomie Goreng" || second.missing[1] != "Chitato" {
		t.Errorf("warung missing = %v", second.missing)
	}
	if len(sum.notStocked) != 1 || sum.notStocked[0] != "Indomie Goreng" {
		t.Errorf("notStocked = %v", sum.notStocked)
	}
	if cv := candidateView(uuid.New(), first, len(p.Items)); cv.ItemsCovered != 2 || len(cv.Lines) != 2 || len(cv.MissingItems) != 1 {
		t.Errorf("candidate view = %+v", cv)
	}
}

func TestChosenLines(t *testing.T) {
	lines := []candidateLine{
		{PacketItemIDs: []string{"i1"}, Name: "Indomie", UnitPrice: 3500, Select: clientsvc.SelectItem{ResourceID: "r1", Quantity: 1}},
		{PacketItemIDs: []string{"i2"}, Name: "Aqua", UnitPrice: 4000, Select: clientsvc.SelectItem{ResourceID: "r2", Quantity: 1}},
	}
	got, err := chosenLines(lines, []QuoteItem{{PacketItemID: "i2", Quantity: 3}}, 10000)
	if err != nil || len(got) != 1 || got[0].Name != "Aqua" || got[0].Select.Quantity != 3 {
		t.Fatalf("chosen = %+v, err %v", got, err)
	}
	if lines[1].Select.Quantity != 1 {
		t.Fatal("the candidate's own lines must not change")
	}
	var ae *apiError
	if _, err := chosenLines(lines, []QuoteItem{{PacketItemID: "i1", Quantity: 2}}, 10000); !errors.As(err, &ae) || ae.code != "BELOW_MIN_BASKET" {
		t.Fatalf("7000 under a 10000 minimum: %v", err)
	}
	if _, err := chosenLines(lines, []QuoteItem{{PacketItemID: "nope", Quantity: 1}}, 0); !errors.As(err, &ae) || ae.code != "INVALID_ITEMS" {
		t.Fatalf("unknown item: %v", err)
	}
}

func TestTextQueryNeedsEveryWordInTheProduct(t *testing.T) {
	item := PacketItem{MatchType: "TEXT_QUERY", MatchValue: "telur ayam"}
	if !resourceMatches(item, resource{Descriptor: descriptor{Name: "Telur Ayam Negeri 1kg"}}) {
		t.Error("should match")
	}
	if resourceMatches(item, resource{Descriptor: descriptor{Name: "Ayam Goreng"}}) {
		t.Error("must not match on one word")
	}
	alts := PacketItem{MatchType: "TEXT_QUERY", MatchValue: "indomie goreng | mie sedaap goreng"}
	if !resourceMatches(alts, resource{Descriptor: descriptor{Name: "Mie Sedaap Goreng 90g"}}) {
		t.Error("any alternative name should match")
	}
	if resourceMatches(alts, resource{Descriptor: descriptor{Name: "Indomie Soto"}}) {
		t.Error("an alternative still needs every one of its words")
	}
	sku := PacketItem{MatchType: "ION_SKU", MatchValue: "res-biscuit-roma-kelapa-002"}
	if !resourceMatches(sku, resource{ID: "res-biscuit-roma-kelapa-002"}) {
		t.Error("ION_SKU should match the resource id")
	}
}

func TestNormalizeIDPhone(t *testing.T) {
	for in, want := range map[string]string{
		"0812 3456 7890":   "+6281234567890",
		"+62 812-3456-789": "+628123456789",
		"6281234567890":    "+6281234567890",
	} {
		if got, ok := normalizeIDPhone(in); !ok || got != want {
			t.Errorf("%q → %q %v, want %q", in, got, ok, want)
		}
	}
	for _, bad := range []string{"", "12345", "0212345678", "+1 555 0100", "08abc"} {
		if _, ok := normalizeIDPhone(bad); ok {
			t.Errorf("%q should be rejected", bad)
		}
	}
}

func TestPricingOf(t *testing.T) {
	var contract map[string]any
	_ = json.Unmarshal([]byte(`{"consideration":[{"considerationAttributes":{"currency":"IDR","totalAmount":19580,
		"breakup":[{"title":"Indomie","type":"BASE_PRICE","amount":7000},{"title":"Aqua","type":"BASE_PRICE","amount":8000},
		{"title":"PPN 11%","type":"TAX","amount":1580},{"title":"Delivery fee","type":"DELIVERY_CHARGE","amount":3000}]}}],
		"commitments":[{"status":{"descriptor":{"code":"CLOSED"}},"resources":[{"id":"r-chitato"}]}]}`), &contract)
	p, ok := pricingOf(contract)
	if !ok || p.GrandTotal != 19580 || p.ItemsSubtotal != 15000 || p.Tax != 1580 || p.DeliveryFee != 3000 {
		t.Fatalf("pricing = %+v", p)
	}
	if c := closedResources(contract); !c["r-chitato"] || len(c) != 1 {
		t.Fatalf("closed = %v", c)
	}
}

func TestDemoPricingAndStages(t *testing.T) {
	p := testPacket()
	rc := demoCandidate(p, demoMerchantFor(p))
	if rc.covered != 3 || len(rc.lines) != 3 || rc.m.distance == nil || *rc.m.distance != 350 {
		t.Fatalf("demo merchant should stock every item at 350 m: %+v", rc)
	}
	again := demoCandidate(p, demoMerchantFor(p))
	if again.subtotal != rc.subtotal {
		t.Fatal("demo prices must be deterministic")
	}
	fee := 3000.0
	full := demoPricing(rc.lines, &fee)
	if full.Currency != "IDR" || full.ItemsSubtotal != rc.subtotal || full.DeliveryFee != 3000 || full.GrandTotal != rc.subtotal+3000 {
		t.Fatalf("pricing = %+v", full)
	}

	t0 := time.Date(2026, 11, 21, 10, 0, 0, 0, time.UTC)
	for after, want := range map[time.Duration]string{0: "PENDING", 12 * time.Second: "PACKED", 30 * time.Second: "OUT_FOR_DELIVERY", time.Minute: "DELIVERED"} {
		if got := demoFulfillment(t0, t0.Add(after)); got != want {
			t.Errorf("after %s: %s, want %s", after, got, want)
		}
	}
	if !validDemoScenario(DemoSingle) || validDemoScenario("MULTI") || validDemoScenario("single") {
		t.Error("only SINGLE is a demo scenario")
	}

	// A merchant packet's demo plays its merchant with the stored prices.
	price, img := 49950.0, "https://img/k.jpg"
	mp := &Packet{Merchant: &PacketMerchant{BppID: "pn.bpp", ProviderID: "smart-app", Name: "Smart App"},
		Items: []PacketItem{{ID: "i1", MatchType: "ION_SKU", MatchValue: "r1", DisplayName: "Keripik", Price: &price, ImageURL: &img}}}
	dm := demoMerchantFor(mp)
	mrc := demoCandidate(mp, dm)
	if dm.name != "Smart App (demo)" || mrc.subtotal != 49950 || mrc.lines[0].Image != img {
		t.Fatalf("merchant demo = %q %+v", dm.name, mrc)
	}
}

func TestProductSuggestions(t *testing.T) {
	if got := displayName("Keripik Singkong Balado (Spicy Cassava Chips)"); got != "Keripik Singkong Balado" {
		t.Errorf("displayName = %q", got)
	}
	if got := findGTIN([]byte(`{"identity":{"brand":"X","gtin":"8998866200301"}}`)); got != "8998866200301" {
		t.Errorf("findGTIN nested = %q", got)
	}
	if got := findGTIN([]byte(`{"ean13": 8992388101015}`)); got != "8992388101015" {
		t.Errorf("findGTIN number = %q", got)
	}
	if got := findGTIN([]byte(`{"crc":"TRC-arts","weight":{"unitQuantity":150}}`)); got != "" {
		t.Errorf("findGTIN none = %q", got)
	}

	cat := decode(t, catalogJSON("bpp1", "warung", "Warung", []float64{106.8300, -6.3630},
		[]map[string]any{res("r1", "Keripik Singkong Balado (Spicy)", nil)},
		[]map[string]any{off("o1", "r1", 25000, 0), off("o2", "r1", 24000, 0)})).Message.Catalogs[0]
	lat, lon := -6.3625, 106.8295
	pr, ok := productResult(cat, cat.Resources[0], &lat, &lon)
	if !ok || pr.Price != 24000 || pr.DistanceMeters <= 0 || pr.DisplayName != "Keripik Singkong Balado (Spicy)" ||
		pr.SuggestedMatch.MatchType != "ION_SKU" || pr.SuggestedMatch.MatchValue != "r1" || pr.BppID != "bpp1" || pr.ProviderID != "warung" {
		t.Fatalf("productResult = %+v", pr)
	}
	// The suggested rule finds the product again.
	item := PacketItem{MatchType: pr.SuggestedMatch.MatchType, MatchValue: pr.SuggestedMatch.MatchValue}
	if !resourceMatches(item, cat.Resources[0]) {
		t.Error("suggested match must match its own product")
	}
}

// A packet built from search is merchant-specific: the same product id at
// another provider or BPP is not the packet's product.
func TestMerchantSpecificItemsMatchOnlyTheirMerchant(t *testing.T) {
	near := []float64{106.8300, -6.3630}
	p := &Packet{RadiusMeters: 3000, Merchant: &PacketMerchant{BppID: "bpp1", ProviderID: "warung"}, Items: []PacketItem{
		{ID: "i1", MatchType: "ION_SKU", MatchValue: "r1", DisplayName: "Keripik Singkong"},
		{ID: "i2", MatchType: "ION_SKU", MatchValue: "r2", DisplayName: "Aqua 600ml"},
	}}
	resp := decode(t,
		catalogJSON("bpp1", "warung", "Warung Bu Sari", near,
			[]map[string]any{res("r1", "Keripik Singkong", nil), res("r2", "Aqua 600ml", nil)},
			[]map[string]any{off("o1", "r1", 10000, 0), off("o2", "r2", 4000, 0)}),
		catalogJSON("bpp1", "toko", "Toko Lain", near,
			[]map[string]any{res("r1", "Keripik Singkong", nil)},
			[]map[string]any{off("o3", "r1", 9000, 0)}),
		catalogJSON("bpp2", "warung", "Same id, other BPP", near,
			[]map[string]any{res("r1", "Keripik Singkong", nil)},
			[]map[string]any{off("o4", "r1", 8000, 0)}),
	)
	m := newMatcher(p, testScan, true)
	m.add(0, resp)
	m.add(1, resp)
	sum := m.summarize()
	if len(sum.eligible) != 1 {
		t.Fatalf("want only the packet's merchant, got %d merchants", len(sum.eligible))
	}
	c := sum.eligible[0]
	if c.m.bppID != "bpp1" || c.m.providerID != "warung" || c.covered != 2 || c.subtotal != 14000 {
		t.Fatalf("got %s/%s covered=%d subtotal=%v", c.m.bppID, c.m.providerID, c.covered, c.subtotal)
	}

	// Without a merchant (an older packet) an ION_SKU matches at any merchant.
	if _, _, ok := merchantProduct(&Packet{}, p.Items[0]); ok {
		t.Error("a packet without a merchant has no merchant products")
	}
	open := newMatcher(&Packet{RadiusMeters: 3000, Items: p.Items[:1]}, testScan, true)
	open.add(0, resp)
	if n := len(open.summarize().eligible); n != 3 {
		t.Errorf("plain ION_SKU: want 3 merchants, got %d", n)
	}
}

// A merchant beyond the radius is not a candidate, but the matcher remembers
// how far it is, so the buyer can be told it doesn't deliver there.
func TestMerchantOutOfRangeIsReported(t *testing.T) {
	p := &Packet{RadiusMeters: 3000, Merchant: &PacketMerchant{BppID: "bpp1", ProviderID: "warung"}, Items: []PacketItem{
		{ID: "i1", MatchType: "ION_SKU", MatchValue: "r1", DisplayName: "Keripik"},
	}}
	far := []float64{106.9500, -6.3630} // ~13 km east of testScan
	resp := decode(t, catalogJSON("bpp1", "warung", "Warung", far,
		[]map[string]any{res("r1", "Keripik", nil)}, []map[string]any{off("o1", "r1", 10000, 0)}))
	m := newMatcher(p, testScan, true)
	m.add(0, resp)
	if n := len(m.summarize().candidates); n != 0 {
		t.Fatalf("want no candidates, got %d", n)
	}
	if m.tooFar == nil || *m.tooFar < 10000 {
		t.Fatalf("tooFar = %v", m.tooFar)
	}
}
