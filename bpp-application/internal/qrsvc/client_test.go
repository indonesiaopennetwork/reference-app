package qrsvc

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

// fakeOnixBpp stands in for onix-bpp's bppTxnCaller: it records the qr/*
// message and answers with reply.
func fakeOnixBpp(t *testing.T, status int, reply string, got *map[string]any, path *string) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*path = r.URL.Path
		_ = json.NewDecoder(r.Body).Decode(got)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(reply))
	}))
}

func TestCallSendsSellerContext(t *testing.T) {
	var got map[string]any
	var path string
	srv := fakeOnixBpp(t, http.StatusOK, `{"status":"success","data":{"id":"abcdefabcdef","status":"DRAFT","version":1},"messages":null}`, &got, &path)
	defer srv.Close()

	c := newClient(srv.URL+"/bpp/caller/", "pn.example", "http://onix-bpp:8082/bpp/receiver")
	var p Packet
	if err := c.call(context.Background(), actionGet, map[string]any{"packet_id": "abcdefabcdef"}, &p); err != nil {
		t.Fatal(err)
	}
	if p.ID != "abcdefabcdef" || p.Version != 1 {
		t.Errorf("packet = %+v", p)
	}
	if path != "/bpp/caller/qr/get_packet" {
		t.Errorf("path = %q", path)
	}
	ctx, _ := got["context"].(map[string]any)
	if ctx["action"] != "qr/get_packet" || ctx["version"] != "2.0.0" || ctx["bppId"] != "pn.example" ||
		ctx["bppUri"] != "http://onix-bpp:8082/bpp/receiver" || ctx["bapId"] != nil || ctx["transactionId"] == "" || ctx["messageId"] == "" {
		t.Errorf("context = %v", ctx)
	}
}

func TestCallRefusals(t *testing.T) {
	cases := []struct {
		name       string
		status     int
		reply      string
		wantStatus int
		wantCode   string
	}{
		{"QR service error", http.StatusConflict,
			`{"status":"error","data":null,"messages":[{"msgid":1004,"errcode":"VERSION_CONFLICT"}]}`, http.StatusConflict, "VERSION_CONFLICT"},
		{"adapter NACK", http.StatusBadRequest,
			`{"message":{"status":"NACK","error":{"code":"SCH_REQUIRED_FIELD_MISSING","message":"property \"catalog_id\" is missing"}}}`,
			http.StatusBadRequest, "SCH_REQUIRED_FIELD_MISSING"},
		{"server error", http.StatusInternalServerError,
			`{"status":"error","data":null,"messages":[{"msgid":1013,"errcode":"database_error"}]}`, http.StatusBadGateway, "database_error"},
		{"not JSON", http.StatusBadGateway, `<html>`, http.StatusBadGateway, "QR_SERVICE_UNREACHABLE"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var got map[string]any
			var path string
			srv := fakeOnixBpp(t, tc.status, tc.reply, &got, &path)
			defer srv.Close()
			err := newClient(srv.URL, "pn.example", "").call(context.Background(), actionPublish, map[string]any{}, nil)
			var ce *callError
			if !errors.As(err, &ce) || ce.Status != tc.wantStatus || ce.Code != tc.wantCode {
				t.Fatalf("err = %#v, want %d %s", err, tc.wantStatus, tc.wantCode)
			}
		})
	}

	err := newClient("", "pn.example", "").call(context.Background(), actionGet, map[string]any{}, nil)
	var ce *callError
	if !errors.As(err, &ce) || ce.Code != "QR_NOT_CONFIGURED" {
		t.Fatalf("no caller URL: err = %v", err)
	}
}

func TestWebURL(t *testing.T) {
	for in, want := range map[string]string{
		"https://img.example/a.jpg": "https://img.example/a.jpg",
		" http://img.example/a ":    "http://img.example/a",
		"/catalog-files/a.jpg":      "",
		"data:image/png;base64,xx":  "",
		"":                          "",
	} {
		if got := webURL(in); got != want {
			t.Errorf("webURL(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestCallRecordsChangesOnly(t *testing.T) {
	var got map[string]any
	var path string
	srv := fakeOnixBpp(t, http.StatusOK, `{"status":"success","data":{"packet":{"id":"abcdefabcdef","version":1}},"messages":null}`, &got, &path)
	defer srv.Close()

	c := newClient(srv.URL+"/bpp/caller", "pn.example", "")
	var rec []sent
	c.record = func(_ context.Context, m sent) { rec = append(rec, m) }

	if err := c.call(context.Background(), actionGet, map[string]any{"packet_id": "abcdefabcdef"}, nil); err != nil {
		t.Fatal(err)
	}
	if len(rec) != 0 {
		t.Fatalf("a read was recorded: %+v", rec)
	}
	if err := c.call(context.Background(), actionCreate, map[string]any{"title": "x"}, nil); err != nil {
		t.Fatal(err)
	}
	if len(rec) != 1 {
		t.Fatalf("recorded %d messages, want 1", len(rec))
	}
	m := rec[0]
	ctx, _ := got["context"].(map[string]any)
	if m.Action != actionCreate || m.Err != nil || m.URL != srv.URL+"/bpp/caller/qr/create_packet" ||
		m.TransactionID.String() != ctx["transactionId"] || m.MessageID.String() != ctx["messageId"] ||
		!json.Valid(m.Request) || !json.Valid(m.Response) {
		t.Errorf("recorded %+v", m)
	}
}

func TestCallRecordsRefusal(t *testing.T) {
	var got map[string]any
	var path string
	srv := fakeOnixBpp(t, http.StatusConflict, `{"status":"error","data":null,"messages":[{"msgid":1004,"errcode":"VERSION_CONFLICT"}]}`, &got, &path)
	defer srv.Close()

	c := newClient(srv.URL, "pn.example", "")
	var rec []sent
	c.record = func(_ context.Context, m sent) { rec = append(rec, m) }
	err := c.call(context.Background(), actionPublish, map[string]any{"packet_id": "abcdefabcdef", "version": 1}, nil)
	var ce *callError
	if !errors.As(err, &ce) || len(rec) != 1 || !errors.As(rec[0].Err, &ce) || ce.Code != "VERSION_CONFLICT" {
		t.Errorf("err = %v, recorded %+v", err, rec)
	}
}
