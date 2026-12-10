package auth

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
)

func init() { gin.SetMode(gin.TestMode) }

func TestRolesFromClaims(t *testing.T) {
	claims := map[string]json.RawMessage{
		"sub":                                  json.RawMessage(`"u1"`),
		"urn:zitadel:iam:org:project:roles":    json.RawMessage(`{"ion_admin":{"o1":"ion.example"}}`),
		"urn:zitadel:iam:org:project:p2:roles": json.RawMessage(`{"other_admin":{"o1":"x"}}`),
		"urn:zitadel:iam:org:project:p1:roles": json.RawMessage(`{"viewer":{"o1":"x"}}`),
	}
	all := rolesFromClaims(claims, "")
	for _, r := range []string{"ion_admin", "other_admin", "viewer"} {
		if _, ok := all[r]; !ok {
			t.Errorf("missing role %s without project scoping", r)
		}
	}
	scoped := rolesFromClaims(claims, "p1")
	if _, ok := scoped["other_admin"]; ok {
		t.Error("a role from another project must be ignored when ZITADEL_PROJECT_ID is set")
	}
	if _, ok := scoped["viewer"]; !ok {
		t.Error("role from the configured project must count")
	}
}

func serve(mw gin.HandlerFunc, header, value string) int {
	r := gin.New()
	r.GET("/x", mw, func(c *gin.Context) { c.String(http.StatusOK, ConsumerFromContext(c)) })
	req := httptest.NewRequest(http.MethodGet, "/x", nil)
	if header != "" {
		req.Header.Set(header, value)
	}
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec.Code
}

func TestServiceKeyAndDevToken(t *testing.T) {
	a := NewAuthenticator(&config.Config{
		AdminRole:      "ion_admin",
		AdminDevToken:  "dev-token",
		ServiceAPIKeys: map[string]string{"bap": "dev-service-key-one-0001", "partner": "dev-service-key-two-0001"},
	}, nil)

	read := a.RequireServiceKeyOrAdmin()
	if code := serve(read, ServiceKeyHeader, "dev-service-key-two-0001"); code != http.StatusOK {
		t.Fatalf("valid service key: %d", code)
	}
	if code := serve(read, ServiceKeyHeader, "wrong"); code != http.StatusUnauthorized {
		t.Fatalf("wrong service key: %d", code)
	}
	if code := serve(read, "", ""); code != http.StatusUnauthorized {
		t.Fatalf("no credentials: %d", code)
	}
	if code := serve(read, "Authorization", "Bearer dev-token"); code != http.StatusOK {
		t.Fatalf("admin token on read route: %d", code)
	}

	admin := a.RequireAdmin()
	if code := serve(admin, "Authorization", "Bearer dev-token"); code != http.StatusOK {
		t.Fatalf("dev token: %d", code)
	}
	if code := serve(admin, ServiceKeyHeader, "dev-service-key-one-0001"); code != http.StatusUnauthorized {
		t.Fatalf("service key must not unlock admin routes: %d", code)
	}
	if code := serve(admin, "Authorization", "Bearer nope"); code != http.StatusUnauthorized {
		t.Fatalf("bad token: %d", code)
	}
}
