package coverage

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestCheck(t *testing.T) {
	var got map[string]json.RawMessage
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.Header.Get("X-Service-Key") != "k1" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"invalid X-Service-Key","code":"UNAUTHORIZED"}`))
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = w.Write([]byte(`{"eligible_providers":[{"bpp_id":"bpp1","provider_id":"warung","provider_name":"Warung","distance_meters":350}],"missing_items":[]}`))
	}))
	defer srv.Close()

	items := []Item{
		{MatchType: "TEXT_QUERY", MatchValue: "keripik", DisplayName: "Keripik"},
		{MatchType: "TEXT_QUERY", MatchValue: "chitato", DisplayName: "Chitato"},
	}
	c := NewClient(srv.URL, "k1", 2*time.Second)
	if !c.Configured() {
		t.Fatal("a client with a URL is configured")
	}
	res, err := c.Check(context.Background(), nil, items)
	if err != nil {
		t.Fatal(err)
	}
	if !res.Covered() || res.EligibleProviders[0].ProviderID != "warung" || res.EligibleProviders[0].DistanceMeters != 350 {
		t.Fatalf("result = %+v", res)
	}
	// Packets have no location: only the items are sent.
	var sent []Item
	_ = json.Unmarshal(got["items"], &sent)
	if len(got) != 1 || len(sent) != 2 || sent[1].MatchValue != "chitato" {
		t.Fatalf("request = %s", got)
	}

	// A refused call (wrong key, buyer-app error) is "unavailable", never a partial result.
	if _, err := NewClient(srv.URL, "wrong", 2*time.Second).Check(context.Background(), nil, items); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("want ErrUnavailable, got %v", err)
	}
}

func TestCheck_NotConfigured(t *testing.T) {
	if _, err := NewClient("", "", time.Second).Check(context.Background(), nil, nil); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("want ErrNotConfigured, got %v", err)
	}
}
