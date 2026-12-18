package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestAdapterProxy(t *testing.T) {
	gin.SetMode(gin.TestMode)

	var gotPath, gotAuth, gotBody string
	adapter := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.RequestURI()
		gotAuth = r.Header.Get("Authorization")
		b, _ := io.ReadAll(r.Body)
		gotBody = string(b)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"status":"success"}`))
	}))
	defer adapter.Close()

	r := gin.New()
	registerAdapterProxy(r, adapter.URL)

	for _, path := range []string{"/qr/seller/qr/create_packet", "/qr/buyer/qr/get_packet?x=1"} {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"context":{}}`))
		req.Header.Set("Authorization", `Signature keyId="a|b|ed25519"`)
		w := newRecorder()
		r.ServeHTTP(w, req)

		if w.Code != http.StatusAccepted || w.Body.String() != `{"status":"success"}` {
			t.Fatalf("%s: got %d %q, want the adapter's answer as it is", path, w.Code, w.Body.String())
		}
		if gotPath != path || gotAuth != `Signature keyId="a|b|ed25519"` || gotBody != `{"context":{}}` {
			t.Fatalf("%s: adapter got path %q, auth %q, body %q", path, gotPath, gotAuth, gotBody)
		}
	}

	// Other paths are not passed on.
	w := newRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/qr/create_packet", nil))
	if w.Code != http.StatusNotFound {
		t.Fatalf("/qr/create_packet: got %d, want 404", w.Code)
	}
}

func TestAdapterProxyUnreachable(t *testing.T) {
	gin.SetMode(gin.TestMode)
	adapter := httptest.NewServer(http.NotFoundHandler())
	url := adapter.URL
	adapter.Close() // nothing listens there now

	r := gin.New()
	registerAdapterProxy(r, url)
	w := newRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/qr/buyer/qr/get_packet", strings.NewReader(`{}`)))
	if w.Code != http.StatusBadGateway || !strings.Contains(w.Body.String(), "ADAPTER_UNREACHABLE") {
		t.Fatalf("got %d %q, want 502 ADAPTER_UNREACHABLE", w.Code, w.Body.String())
	}
}

// recorder adds CloseNotify, which gin's writer asks of the underlying
// writer when httputil.ReverseProxy uses it; a real server's writer has it.
type recorder struct{ *httptest.ResponseRecorder }

func newRecorder() recorder               { return recorder{httptest.NewRecorder()} }
func (recorder) CloseNotify() <-chan bool { return make(chan bool) }
