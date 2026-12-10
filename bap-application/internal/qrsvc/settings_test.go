package qrsvc

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/ion/winroom/bap/internal/config"
)

func TestSettingsEnabledFollowsQRServiceURL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tc := range []struct {
		url  string
		want bool
	}{{"", false}, {"http://qr-service:8088", true}} {
		h := &Handler{svc: &Service{cfg: &config.Config{}, qr: newQRClient(tc.url, "")}}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/qr/settings", nil)
		h.HandleSettings(c)
		var got SettingsResponse
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.Enabled != tc.want {
			t.Errorf("QR_SERVICE_URL=%q: enabled = %v, want %v", tc.url, got.Enabled, tc.want)
		}
	}
}
