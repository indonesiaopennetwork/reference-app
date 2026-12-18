package appsvc

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
)

func str(s string) *string { return &s }

func TestNormalize(t *testing.T) {
	in := AppInput{Name: "  Remiges  ", WebURL: str("  "), LogoURL: str(" https://x.example/logo.png ")}
	normalize(&in)
	if in.Name != "Remiges" || in.WebURL != nil || in.LogoURL == nil || *in.LogoURL != "https://x.example/logo.png" {
		t.Errorf("normalize = %+v", in)
	}
}

func TestValidate(t *testing.T) {
	apierr.Init()
	gin.SetMode(gin.TestMode)
	cases := []struct {
		name string
		in   AppInput
		ok   bool
	}{
		{"name only", AppInput{Name: "Remiges"}, true},
		{"web address", AppInput{Name: "Remiges", WebURL: str("https://demo.ion.id/tsp/remiges/cn/")}, true},
		{"no name", AppInput{WebURL: str("https://demo.ion.id/")}, false},
		{"not http", AppInput{Name: "x", WebURL: str("ftp://demo.ion.id/")}, false},
		{"not a URL", AppInput{Name: "x", LogoURL: str("logo.png")}, false},
	}
	for _, tc := range cases {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		if got := validate(c, tc.in); got != tc.ok {
			t.Errorf("%s: validate = %v, want %v (body %s)", tc.name, got, tc.ok, w.Body)
		}
		if !tc.ok && w.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", tc.name, w.Code)
		}
	}
}

func TestAppIDPattern(t *testing.T) {
	for id, want := range map[string]bool{
		"cn.bpp.ion.remiges.tech": true, "ion-ref-bap": true, "shop:prod_1": true,
		"": false, ".hidden": false, "has space": false, "a/b": false,
	} {
		if got := appIDPattern.MatchString(id); got != want {
			t.Errorf("appIDPattern(%q) = %v, want %v", id, got, want)
		}
	}
}
