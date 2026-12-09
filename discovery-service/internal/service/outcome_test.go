package service

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/remiges-tushar/discovery-service/internal/beckn"
)

func TestNewNackError_ReadsTheCatalogAndResourceIndex(t *testing.T) {
	cases := []struct {
		path         string
		catalog, res int
		field        string
	}{
		{"message.catalogs[2].resources[0].resourceAttributes.fashion/textileType", 2, 0, "fashion/textileType"},
		{"message.catalogs[11].provider.descriptor", 11, -1, "message.catalogs[11].provider.descriptor"},
		{"context.bapUri", -1, -1, "context.bapUri"},
		{"", -1, -1, ""},
	}
	for _, c := range cases {
		e := NewNackError(400, "X", "m", c.path)
		if e.CatalogIndex != c.catalog || e.ResourceIndex != c.res || fieldOf(c.path) != c.field {
			t.Errorf("%q: catalog %d resource %d field %q", c.path, e.CatalogIndex, e.ResourceIndex, fieldOf(c.path))
		}
	}
}

// scriptedDispatcher NACKs the catalog with any id in reject (one at a
// time, the first it finds, as ONIX does) and records every payload.
type scriptedDispatcher struct {
	mu       sync.Mutex
	reject   map[string]bool
	payloads []beckn.OnDiscoverRequest
}

func (d *scriptedDispatcher) Deliver(_ context.Context, _ string, p beckn.OnDiscoverRequest) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.payloads = append(d.payloads, p)
	for i, c := range p.Message.Catalogs {
		if d.reject[c.ID] {
			return NewNackError(400, "SCH_INVALID_ENUM", "value is not one of the allowed values",
				fmt.Sprintf("message.catalogs[%d].resources[0].resourceAttributes.fashion/productionTechnique", i))
		}
	}
	return nil
}

type fixedStore []beckn.Catalog

func (s fixedStore) Catalogs() []beckn.Catalog { return s }

func catalog(id, provider, resource string) beckn.Catalog {
	return beckn.Catalog{ID: id, BppID: id + "-bpp", Provider: beckn.Provider{Descriptor: beckn.Descriptor{Name: provider}},
		Resources: []beckn.Resource{{ID: resource}}}
}

func runAsync(t *testing.T, d OnDiscoverDispatcher, store CatalogStore, msgID string) (*DiscoverService, DeliveryOutcome) {
	t.Helper()
	svc := NewDiscoverService(d, newTestRunner(t), time.Second, testLogger(), "own", "https://own", store)
	svc.ProcessAsync(beckn.DiscoverRequest{Context: beckn.Context{TransactionID: "t-" + msgID, MessageID: msgID, BapURI: "https://bap"}})
	o, ok := svc.Outcome(context.Background(), msgID, 2*time.Second)
	if !ok || !o.Done {
		t.Fatalf("outcome = %+v, ok %v", o, ok)
	}
	return svc, o
}

func TestProcessAsync_DropsTheRejectedCatalogAndResends(t *testing.T) {
	d := &scriptedDispatcher{reject: map[string]bool{"gtech/catalog-gtech-testing": true}}
	store := fixedStore{catalog("ours/kemeja", "Ayu", "kemeja-1"), catalog("gtech/catalog-gtech-testing", "Toko Gtech Testing", "0999-SKE0002"), catalog("gtech/aloyoga", "Alo", "0888")}

	_, o := runAsync(t, d, store, "m1")

	if !o.Delivered || o.Error != nil {
		t.Fatalf("outcome = %+v, want delivered", o)
	}
	if len(o.Dropped) != 1 {
		t.Fatalf("dropped = %+v, want 1", o.Dropped)
	}
	got := o.Dropped[0]
	if got.CatalogID != "gtech/catalog-gtech-testing" || got.ProviderName != "Toko Gtech Testing" || got.ResourceID != "0999-SKE0002" ||
		got.Field != "fashion/productionTechnique" || got.Code != "SCH_INVALID_ENUM" || got.BppID != "gtech/catalog-gtech-testing-bpp" {
		t.Fatalf("dropped[0] = %+v", got)
	}
	if len(d.payloads) != 2 {
		t.Fatalf("attempts = %d, want 2", len(d.payloads))
	}
	var ids []string
	for _, c := range d.payloads[1].Message.Catalogs {
		ids = append(ids, c.ID)
	}
	if fmt.Sprint(ids) != "[ours/kemeja gtech/aloyoga]" {
		t.Fatalf("resent catalogs = %v", ids)
	}
	// The store itself is untouched: the next search tries the catalog again.
	if len(store.Catalogs()) != 3 {
		t.Fatal("catalog store was modified")
	}
}

func TestProcessAsync_MapsEachNackToTheCatalogItWasSent(t *testing.T) {
	// After the first drop the catalogs are re-numbered; the second NACK's
	// index must be read against the smaller, resent list.
	d := &scriptedDispatcher{reject: map[string]bool{"a": true, "c": true}}
	_, o := runAsync(t, d, fixedStore{catalog("a", "A", "ra"), catalog("b", "B", "rb"), catalog("c", "C", "rc")}, "m2")
	if !o.Delivered || len(o.Dropped) != 2 || o.Dropped[0].CatalogID != "a" || o.Dropped[1].CatalogID != "c" {
		t.Fatalf("outcome = %+v", o)
	}
}

func TestProcessAsync_StopsAfterMaxCatalogDrops(t *testing.T) {
	reject := map[string]bool{}
	var store fixedStore
	for i := 0; i < maxCatalogDrops+1; i++ {
		id := fmt.Sprintf("bad-%d", i)
		reject[id] = true
		store = append(store, catalog(id, "P", "r"))
	}
	_, o := runAsync(t, &scriptedDispatcher{reject: reject}, store, "m3")
	if o.Delivered || len(o.Dropped) != maxCatalogDrops || o.Error == nil || o.Error.Code != "SCH_INVALID_ENUM" {
		t.Fatalf("outcome = %+v", o)
	}
}

func TestProcessAsync_NonCatalogNackIsNotRetried(t *testing.T) {
	d := &fakeDispatcher{delivered: make(chan beckn.OnDiscoverRequest, 4), err: NewNackError(401, "AUT_SIGNATURE_INVALID", "bad signature", "")}
	_, o := runAsync(t, d, fixedStore{catalog("a", "A", "r")}, "m4")
	if o.Delivered || len(o.Dropped) != 0 || o.Error == nil || o.Error.Code != "AUT_SIGNATURE_INVALID" || len(d.delivered) != 1 {
		t.Fatalf("outcome = %+v, attempts %d", o, len(d.delivered))
	}
}

func TestOutcome_UnknownMessageID(t *testing.T) {
	svc := NewDiscoverService(newFakeDispatcher(), newTestRunner(t), time.Second, testLogger(), "own", "https://own", fixedStore{})
	if _, ok := svc.Outcome(context.Background(), "nope", 10*time.Millisecond); ok {
		t.Fatal("expected no outcome for an unknown messageId")
	}
}

func TestOutcomeStore_ExpiresOldOutcomes(t *testing.T) {
	s := NewOutcomeStore(time.Minute)
	now := time.Now()
	s.now = func() time.Time { return now }
	s.begin("old", "t")
	s.finish(DeliveryOutcome{MessageID: "old", Delivered: true})
	now = now.Add(2 * time.Minute)
	s.begin("new", "t") // sweeps expired entries
	if _, ok := s.Get(context.Background(), "old", 0); ok {
		t.Fatal("expired outcome still returned")
	}
}
