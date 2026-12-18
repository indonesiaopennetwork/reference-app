package qrsvc

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// fakeOnixBap stands in for onix-bap's bapTxnCaller: it records the qr/*
// message and answers with reply (qr-service's answer, or an adapter NACK).
func fakeOnixBap(t *testing.T, status int, reply string, got *map[string]any, path *string) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*path = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(got)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(reply))
	}))
}

func TestNetworkGetPacket(t *testing.T) {
	var got map[string]any
	var path string
	srv := fakeOnixBap(t, http.StatusOK,
		`{"status":"success","data":{"id":"7ejvdt65chhr","status":"ACTIVE","version":3,`+
			`"merchant":{"bpp_id":"pn.example","provider_id":"p1","name":"Toko"},`+
			`"items":[{"catalog_id":"cat-a","resource_id":"res-1","name":"Keripik","image_url":"https://img.example/1.jpg"},`+
			`{"resource_id":"res-2","name":"Teh"}]},"messages":null}`, &got, &path)
	defer srv.Close()

	c := newQRClient("http://qr-service:8088", "").viaNetwork(srv.URL+"/bap/caller/", "cn.example", "https://cn.example/bap/receiver")
	p, err := c.getPacket(context.Background(), "7ejvdt65chhr")
	if err != nil {
		t.Fatal(err)
	}
	if p.ID != "7ejvdt65chhr" {
		t.Errorf("packet = %+v", p)
	}
	// Network items become the merchant's own products.
	if len(p.Items) != 2 {
		t.Fatalf("items = %+v", p.Items)
	}
	if it := p.Items[0]; it.MatchType != "ION_SKU" || it.MatchValue != "res-1" || it.DisplayName != "Keripik" ||
		it.ID != "cat-a|res-1" || *it.CatalogID != "cat-a" || *it.ImageURL != "https://img.example/1.jpg" || it.SortOrder != 0 || it.ResourceID != "" {
		t.Errorf("item 0 = %+v", it)
	}
	if it := p.Items[1]; it.ID != "res-2" || it.MatchValue != "res-2" || it.SortOrder != 1 {
		t.Errorf("item 1 = %+v", it)
	}
	if path != "/bap/caller/qr/get_packet" {
		t.Errorf("path = %q", path)
	}
	ctx, _ := got["context"].(map[string]any)
	msg, _ := got["message"].(map[string]any)
	if ctx["action"] != "qr/get_packet" || ctx["version"] != "2.0.0" || ctx["bapId"] != "cn.example" ||
		ctx["bapUri"] != "https://cn.example/bap/receiver" || ctx["transactionId"] == "" || ctx["messageId"] == "" || ctx["timestamp"] == "" {
		t.Errorf("context = %v", ctx)
	}
	if msg["packet_id"] != "7ejvdt65chhr" {
		t.Errorf("message = %v", msg)
	}
}

func TestNetworkErrors(t *testing.T) {
	cases := []struct {
		name    string
		status  int
		reply   string
		wantErr error
		wantIn  string
	}{
		{"not found", http.StatusNotFound,
			`{"status":"error","data":null,"messages":[{"msgid":1003,"errcode":"PACKET_NOT_FOUND"}]}`, errPacketNotFound, ""},
		{"adapter NACK", http.StatusUnauthorized,
			`{"message":{"status":"NACK","error":{"code":"AUT_SIGNATURE_INVALID","message":"bad signature"}}}`, errQRServiceDown, "AUT_SIGNATURE_INVALID"},
		{"not json", http.StatusBadGateway, `<html>`, errQRServiceDown, "unreadable"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var got map[string]any
			var path string
			srv := fakeOnixBap(t, tc.status, tc.reply, &got, &path)
			defer srv.Close()
			c := newQRClient("http://qr-service:8088", "").viaNetwork(srv.URL, "cn.example", "https://cn.example")
			_, err := c.getPacket(context.Background(), "7ejvdt65chhr")
			if !errors.Is(err, tc.wantErr) || !strings.Contains(err.Error(), tc.wantIn) {
				t.Fatalf("err = %v, want %v containing %q", err, tc.wantErr, tc.wantIn)
			}
		})
	}
}

func TestNetworkReports(t *testing.T) {
	var got map[string]any
	var path string
	srv := fakeOnixBap(t, http.StatusCreated,
		`{"status":"success","data":{"scan_id":"0b5b6b8e-6b8e-4b8e-8b8e-0b5b6b8e6b8e","recorded":true,"duplicate":false}}`, &got, &path)
	defer srv.Close()
	c := newQRClient("http://qr-service:8088", "").viaNetwork(srv.URL, "cn.example", "https://cn.example")

	id, err := c.recordScan(context.Background(), "7ejvdt65chhr", "scan-key-123", "Mozilla/5.0", "203.0.113.7")
	if err != nil || id == nil || *id != "0b5b6b8e-6b8e-4b8e-8b8e-0b5b6b8e6b8e" {
		t.Fatalf("recordScan = %v, %v", id, err)
	}
	msg, _ := got["message"].(map[string]any)
	if path != "/qr/report_scan" || msg["scan_source"] != "DIRECT_RESOLVE" || msg["client_ip"] != "203.0.113.7" || msg["user_agent"] != "Mozilla/5.0" {
		t.Errorf("scan report %s %v", path, msg)
	}

	if !c.reportsOrders() {
		t.Fatal("reportsOrders = false through the network")
	}
	total := 38300.0
	if err := c.reportOrder(context.Background(), orderReport{OrderID: "txn-1", PacketID: "7ejvdt65chhr", Status: reportPlaced, Total: &total}); err != nil {
		t.Fatal(err)
	}
	msg, _ = got["message"].(map[string]any)
	if path != "/qr/report_order" || msg["order_id"] != "txn-1" || msg["status"] != "PLACED" || msg["total"] != 38300.0 {
		t.Errorf("order report %s %v", path, msg)
	}

	if newQRClient("http://qr-service:8088", "k").reportsOrders() {
		t.Error("direct client reports orders")
	}
}
