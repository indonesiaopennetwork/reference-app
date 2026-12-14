package qrsvc

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/ion/winroom/bap/internal/config"
)

// TestAdminConsoleKey covers the packet console's access-key login
// (QR_CONSOLE_KEY): the key replaces a Zitadel login, and bap then calls
// qr-service with QR_ADMIN_TOKEN.
func TestAdminConsoleKey(t *testing.T) {
	gin.SetMode(gin.TestMode)

	var gotAuth string
	qr := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"success","data":[]}`))
	}))
	defer qr.Close()

	for _, tc := range []struct {
		name       string
		consoleKey string // QR_CONSOLE_KEY
		adminToken string // QR_ADMIN_TOKEN
		sent       string // X-QR-Console-Key
		wantStatus int
		wantCode   string
	}{
		{"right key", "console-key", "admin-token", "console-key", http.StatusOK, ""},
		{"wrong key", "console-key", "admin-token", "nope", http.StatusUnauthorized, "INVALID_CONSOLE_KEY"},
		{"key mode off", "", "admin-token", "console-key", http.StatusUnauthorized, "INVALID_CONSOLE_KEY"},
		{"no key, no login", "console-key", "admin-token", "", http.StatusUnauthorized, "LOGIN_REQUIRED"},
		{"key without admin token", "console-key", "", "console-key", http.StatusServiceUnavailable, "QR_ADMIN_TOKEN_REQUIRED"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			gotAuth = ""
			cfg := &config.Config{QRServiceURL: qr.URL, QRConsoleKey: tc.consoleKey, QRAdminToken: tc.adminToken}
			h := &Handler{svc: &Service{cfg: cfg, qr: newQRClient(qr.URL, "")}}

			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/qr/admin/packets", nil)
			if tc.sent != "" {
				c.Request.Header.Set(ConsoleKeyHeader, tc.sent)
			}
			c.Params = gin.Params{{Key: "path", Value: "/packets"}}
			h.HandleAdmin(c)

			if w.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body %s)", w.Code, tc.wantStatus, w.Body.String())
			}
			if tc.wantCode != "" {
				var resp ErrorResponse
				if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
					t.Fatal(err)
				}
				if resp.Code != tc.wantCode {
					t.Errorf("code = %q, want %q", resp.Code, tc.wantCode)
				}
				if gotAuth != "" {
					t.Errorf("qr-service was called on a rejected request")
				}
				return
			}
			if gotAuth != "Bearer "+tc.adminToken {
				t.Errorf("qr-service got Authorization %q, want the admin token", gotAuth)
			}
		})
	}
}

// TestConsoleKeyOnOtherConsoleRoutes: product search and an order's Beckn
// log are console routes too, so the access key opens them like admin/*.
// Past the auth check each handler rejects its input before any network or
// database call (QUERY_TOO_SHORT, INVALID_TRANSACTION), which shows the key
// got through.
func TestConsoleKeyOnOtherConsoleRoutes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	routes := []struct {
		name     string
		url      string
		params   gin.Params
		call     func(*Handler, *gin.Context)
		passCode string
	}{
		{"products", "/api/v1/qr/products?q=x", nil, (*Handler).HandleProducts, "QUERY_TOO_SHORT"},
		{"beckn", "/api/v1/qr/orders/not-a-uuid/beckn", gin.Params{{Key: "id", Value: "not-a-uuid"}}, (*Handler).HandleBecknMessages, "INVALID_TRANSACTION"},
	}
	for _, r := range routes {
		for _, tc := range []struct {
			sent     string
			wantCode string
		}{
			{"console-key", r.passCode},
			{"nope", "INVALID_CONSOLE_KEY"},
			{"", "LOGIN_REQUIRED"},
		} {
			t.Run(r.name+"/"+tc.wantCode, func(t *testing.T) {
				cfg := &config.Config{QRConsoleKey: "console-key", QRAdminToken: "admin-token"}
				h := &Handler{svc: &Service{cfg: cfg, qr: newQRClient("", "")}}
				w := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(w)
				c.Request = httptest.NewRequest(http.MethodGet, r.url, nil)
				if tc.sent != "" {
					c.Request.Header.Set(ConsoleKeyHeader, tc.sent)
				}
				c.Params = r.params
				r.call(h, c)
				var resp ErrorResponse
				if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
					t.Fatalf("%d %s: %v", w.Code, w.Body.String(), err)
				}
				if resp.Code != tc.wantCode {
					t.Errorf("code = %q, want %q (status %d)", resp.Code, tc.wantCode, w.Code)
				}
			})
		}
	}
}
