package netapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/spec"
)

func TestSignerOf(t *testing.T) {
	cases := map[string]string{
		`Signature keyId="cn.bpp.ion.remiges.tech|cn-key|ed25519",algorithm="ed25519",created="1",expires="2",headers="(created) (expires) digest",signature="x"`: "cn.bpp.ion.remiges.tech",
		`Signature keyId="app.example|k1|ed25519"`: "app.example",
		`Signature keyId="no-separator"`:           "",
		`Bearer abc`:                               "",
		``:                                         "",
		`Signature keyId="unterminated|k`:          "",
	}
	for header, want := range cases {
		if got := signerOf(header); got != want {
			t.Errorf("signerOf(%q) = %q, want %q", header, got, want)
		}
	}
}

// TestSpecListsEveryAction keeps spec/ion-qr.yaml and Actions in step: an
// action the spec lacks is rejected by every adapter's schema validation.
func TestSpecListsEveryAction(t *testing.T) {
	doc := string(spec.IonQR)
	for _, action := range Actions {
		if !strings.Contains(doc, "\n  /"+action+":\n") {
			t.Errorf("spec has no path /%s", action)
		}
		if !strings.Contains(doc, "const: "+action+"\n") {
			t.Errorf("spec has no context.action const %s", action)
		}
	}
	if got, want := strings.Count(doc, "\n  /qr/"), len(Actions); got != want {
		t.Errorf("spec has %d qr paths, Actions has %d", got, want)
	}
}

const testSigner = "app.example"

func signedHeader(sub string) string {
	return `Signature keyId="` + sub + `|k1|ed25519",algorithm="ed25519",created="1",expires="2",headers="(created) (expires) digest",signature="c2ln"`
}

func body(action, bapID, message string) string {
	return `{"context":{"version":"2.0.0","action":"` + action + `","bapId":"` + bapID +
		`","bapUri":"https://app.example/bap/receiver","transactionId":"0b5b6b8e-6b8e-4b8e-8b8e-0b5b6b8e6b8e",` +
		`"messageId":"1b5b6b8e-6b8e-4b8e-8b8e-0b5b6b8e6b8e","timestamp":"2026-12-16T10:00:00Z"},"message":` + message + `}`
}

// sellerBody is body sent by a seller app (context.bppId).
func sellerBody(action, bppID, message string) string {
	return strings.Replace(strings.Replace(body(action, bppID, message), `"bapId"`, `"bppId"`, 1),
		`"bapUri":"https://app.example/bap/receiver"`, `"bppUri":"https://app.example/bpp/receiver"`, 1)
}

func TestIdentify(t *testing.T) {
	gin.SetMode(gin.TestMode)
	apierr.Init()
	lh := logharbour.NewLogger(logharbour.NewLoggerContext(logharbour.Crit), "test", &strings.Builder{})

	type apps struct {
		active bool
		err    error
	}
	cases := []struct {
		name     string
		apps     apps
		auth     string
		body     string
		want     int
		wantCode string
		reached  bool
		route    string // default qr/get_packet
		wantSide string
	}{
		{name: "ok", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: body(ActionGetPacket, testSigner, `{"packet_id":"abcdefabcdef"}`), want: http.StatusOK, reached: true, wantSide: SideBuyer},
		{name: "seller app reads a packet", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: sellerBody(ActionGetPacket, testSigner, `{"packet_id":"abcdefabcdef"}`), want: http.StatusOK, reached: true, wantSide: SideSeller},
		{name: "seller app creates a packet", route: ActionCreatePacket, apps: apps{active: true}, auth: signedHeader(testSigner),
			body: sellerBody(ActionCreatePacket, testSigner, `{}`), want: http.StatusOK, reached: true, wantSide: SideSeller},
		{name: "buyer app reports a scan", route: ActionReportScan, apps: apps{active: true}, auth: signedHeader(testSigner),
			body: body(ActionReportScan, testSigner, `{}`), want: http.StatusOK, reached: true, wantSide: SideBuyer},
		{name: "buyer app can't create a packet", route: ActionCreatePacket, apps: apps{active: true}, auth: signedHeader(testSigner),
			body: body(ActionCreatePacket, testSigner, `{}`), want: http.StatusForbidden, wantCode: apierr.ErrActionNotAllowed},
		{name: "seller app can't report a scan", route: ActionReportScan, apps: apps{active: true}, auth: signedHeader(testSigner),
			body: sellerBody(ActionReportScan, testSigner, `{}`), want: http.StatusForbidden, wantCode: apierr.ErrActionNotAllowed},
		{name: "seller signed by another app", apps: apps{active: true}, auth: signedHeader("other.example"),
			body: sellerBody(ActionGetPacket, testSigner, `{}`), want: http.StatusUnauthorized, wantCode: apierr.ErrSignerMismatch},
		{name: "both bapId and bppId", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: strings.Replace(body(ActionGetPacket, testSigner, `{}`), `"bapUri"`, `"bppId":"`+testSigner+`","bapUri"`, 1),
			want: http.StatusBadRequest, wantCode: apierr.ErrInvalidContext},
		{name: "seller action without bppId", route: ActionCreatePacket, apps: apps{active: true}, auth: signedHeader(testSigner),
			body: body(ActionCreatePacket, "", `{}`), want: http.StatusBadRequest, wantCode: apierr.ErrInvalidContext},
		{name: "first message adds the app", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: body(ActionGetPacket, testSigner, `{}`), want: http.StatusOK, reached: true, wantSide: SideBuyer},
		{name: "no signature", apps: apps{active: true}, auth: "",
			body: body(ActionGetPacket, testSigner, `{}`), want: http.StatusUnauthorized, wantCode: apierr.ErrUnauthorized},
		{name: "signed by another app", apps: apps{active: true}, auth: signedHeader("other.example"),
			body: body(ActionGetPacket, testSigner, `{}`), want: http.StatusUnauthorized, wantCode: apierr.ErrSignerMismatch},
		{name: "wrong action", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: body(ActionCreatePacket, testSigner, `{}`), want: http.StatusBadRequest, wantCode: apierr.ErrInvalidContext},
		{name: "wrong version", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: strings.Replace(body(ActionGetPacket, testSigner, `{}`), `"2.0.0"`, `"1.1.0"`, 1), want: http.StatusBadRequest, wantCode: apierr.ErrInvalidContext},
		{name: "no bapId", apps: apps{active: true}, auth: signedHeader(""),
			body: body(ActionGetPacket, "", `{}`), want: http.StatusBadRequest, wantCode: apierr.ErrInvalidContext},
		{name: "message not an object", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: body(ActionGetPacket, testSigner, `[]`), want: http.StatusBadRequest, wantCode: apierr.ErrInvalidMessage},
		{name: "no message", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: strings.Replace(body(ActionGetPacket, testSigner, `null`), `,"message":null`, ``, 1), want: http.StatusBadRequest, wantCode: apierr.ErrInvalidMessage},
		{name: "not json", apps: apps{active: true}, auth: signedHeader(testSigner),
			body: `{"context":`, want: http.StatusBadRequest, wantCode: "invalid_json"},
		{name: "default app can't use the network API", apps: apps{active: true}, auth: signedHeader("ion-ref-bap"),
			body: body(ActionGetPacket, "ion-ref-bap", `{}`), want: http.StatusForbidden, wantCode: apierr.ErrForbidden},
		{name: "blocked app", apps: apps{active: false}, auth: signedHeader(testSigner),
			body: body(ActionGetPacket, testSigner, `{}`), want: http.StatusForbidden, wantCode: apierr.ErrAppBlocked},
		{name: "app lookup fails", apps: apps{err: errors.New("db down")}, auth: signedHeader(testSigner),
			body: body(ActionGetPacket, testSigner, `{}`), want: http.StatusInternalServerError},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var addedApp string
			h := &Handler{
				cfg: &config.Config{TenantID: "ion-ref-bap"},
				lh:  lh,
				apps: func(_ *gin.Context, id string) (bool, error) {
					addedApp = id
					return tc.apps.active, tc.apps.err
				},
			}
			route := tc.route
			if route == "" {
				route = ActionGetPacket
			}
			reached, side := false, ""
			r := gin.New()
			r.POST("/"+route, h.identify(route), func(c *gin.Context) {
				reached, side = true, c.GetString(keySide)
				var m packetRef
				_ = json.Unmarshal(c.MustGet(keyMessage).([]byte), &m)
				c.JSON(http.StatusOK, gin.H{"app": c.GetString(keyApp)})
			})
			req := httptest.NewRequest(http.MethodPost, "/"+route, strings.NewReader(tc.body))
			if tc.auth != "" {
				req.Header.Set("Authorization", tc.auth)
			}
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)

			if w.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", w.Code, tc.want, w.Body.String())
			}
			if reached != tc.reached {
				t.Fatalf("handler reached = %v, want %v", reached, tc.reached)
			}
			if tc.reached {
				if addedApp != testSigner || !strings.Contains(w.Body.String(), testSigner) {
					t.Fatalf("app = %q, body %s; want %s", addedApp, w.Body.String(), testSigner)
				}
				if side != tc.wantSide {
					t.Fatalf("side = %q, want %q", side, tc.wantSide)
				}
			}
			if tc.wantCode != "" && !strings.Contains(w.Body.String(), `"errcode":"`+tc.wantCode+`"`) {
				t.Fatalf("body %s lacks errcode %s", w.Body.String(), tc.wantCode)
			}
		})
	}
}
