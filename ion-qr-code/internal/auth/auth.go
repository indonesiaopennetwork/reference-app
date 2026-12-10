// Package auth protects qr-service's two non-public API surfaces:
//
//   - Packet admin APIs (create/update/list/validate/QR images) require a
//     Zitadel-issued JWT access token carrying the admin project role
//     (ion_admin by default) -- RequireAdmin.
//   - Packet reads by other services (GET /api/v1/packets/:id) require an
//     X-Service-Key from SERVICE_API_KEYS -- RequireServiceKeyOrAdmin, which
//     also lets an admin token through so the admin UI can read packets.
//
// Token verification follows bpp-application/internal/auth: the Zitadel
// OIDC application issues JWT access tokens, verified locally against
// Zitadel's JWKS (fetched once, cached and auto-refreshed by go-oidc).
package auth

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/gin-gonic/gin"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
)

// Gin context keys set by this package's middleware.
const (
	contextSubjectKey  = "auth.subject"  // set by RequireAdmin
	contextConsumerKey = "auth.consumer" // set by RequireServiceKeyOrAdmin
)

// ServiceKeyHeader is the header external services authenticate with.
const ServiceKeyHeader = "X-Service-Key"

// devAdminSubject is recorded as packet.created_by for ADMIN_DEV_TOKEN calls.
const devAdminSubject = "dev-admin"

// Zitadel puts granted project roles under this claim (for the project the
// token was requested for) and under the project-scoped variant
// urn:zitadel:iam:org:project:<projectId>:roles.
const (
	zitadelRolesClaim        = "urn:zitadel:iam:org:project:roles"
	zitadelScopedRolesPrefix = "urn:zitadel:iam:org:project:"
	zitadelScopedRolesSuffix = ":roles"
)

// Verifier validates Zitadel-issued access tokens.
type Verifier struct {
	idTokenVerifier *oidc.IDTokenVerifier
}

// NewVerifier discovers the Zitadel OIDC provider's configuration. When the
// issuer isn't reachable from inside this container as-is (e.g.
// "localhost:8090", the browser's localhost), internalURL gives the real
// address to dial while every header (Host included) still reflects the
// issuer -- the same approach as bpp-application/internal/auth.NewVerifier.
// Call once at startup; the returned Verifier is safe for concurrent use.
func NewVerifier(ctx context.Context, issuer, internalURL string) (*Verifier, error) {
	if internalURL != "" && internalURL != issuer {
		issuerURL, err := url.Parse(issuer)
		if err != nil {
			return nil, err
		}
		internalU, err := url.Parse(internalURL)
		if err != nil {
			return nil, err
		}
		from, to := issuerURL.Host, internalU.Host
		httpClient := &http.Client{
			Transport: &http.Transport{
				DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
					if addr == from {
						addr = to
					}
					return (&net.Dialer{}).DialContext(ctx, network, addr)
				},
			},
		}
		ctx = oidc.ClientContext(ctx, httpClient)
	}

	provider, err := oidc.NewProvider(ctx, issuer)
	if err != nil {
		return nil, err
	}
	// SkipClientIDCheck: this verifies a resource-server-facing access
	// token; the audience is checked against ZITADEL_PROJECT_ID instead.
	return &Verifier{
		idTokenVerifier: provider.Verifier(&oidc.Config{SkipClientIDCheck: true}),
	}, nil
}

// adminClaims is what an admin token must prove.
type adminClaims struct {
	Subject string
	Roles   map[string]struct{}
}

// verify checks the bearer token's signature, issuer, expiry and (when
// projectID is set) audience, returning its subject and granted roles.
func (v *Verifier) verify(ctx context.Context, rawToken, projectID string) (adminClaims, error) {
	token, err := v.idTokenVerifier.Verify(ctx, rawToken)
	if err != nil {
		return adminClaims{}, err
	}
	if token.Subject == "" {
		return adminClaims{}, errors.New("token has no subject claim")
	}
	if projectID != "" && !slices.Contains(token.Audience, projectID) {
		return adminClaims{}, errors.New("token audience does not include the configured project")
	}
	var raw map[string]json.RawMessage
	if err := token.Claims(&raw); err != nil {
		return adminClaims{}, err
	}
	return adminClaims{Subject: token.Subject, Roles: rolesFromClaims(raw, projectID)}, nil
}

// rolesFromClaims collects role names from Zitadel's role claims. With a
// projectID only that project's scoped claim (and the generic claim, which
// describes the audience project already checked) count.
func rolesFromClaims(claims map[string]json.RawMessage, projectID string) map[string]struct{} {
	roles := map[string]struct{}{}
	for key, value := range claims {
		switch {
		case key == zitadelRolesClaim:
		case strings.HasPrefix(key, zitadelScopedRolesPrefix) && strings.HasSuffix(key, zitadelScopedRolesSuffix):
			id := strings.TrimSuffix(strings.TrimPrefix(key, zitadelScopedRolesPrefix), zitadelScopedRolesSuffix)
			if projectID != "" && id != projectID {
				continue
			}
		default:
			continue
		}
		var grants map[string]json.RawMessage
		if err := json.Unmarshal(value, &grants); err != nil {
			continue
		}
		for role := range grants {
			roles[role] = struct{}{}
		}
	}
	return roles
}

// Authenticator bundles the admin and service-key checks.
type Authenticator struct {
	verifier  *Verifier // nil when only ADMIN_DEV_TOKEN is configured
	projectID string
	adminRole string
	devToken  string
	// serviceKeys maps sha256(key) -> consumer name, so the raw keys aren't
	// kept around and every comparison is over fixed-length digests.
	serviceKeys map[[sha256.Size]byte]string
}

// NewAuthenticator builds the middleware factory. verifier may be nil when
// cfg.AdminDevToken is the only admin credential (non-production only;
// config.validate enforces that).
func NewAuthenticator(cfg *config.Config, verifier *Verifier) *Authenticator {
	a := &Authenticator{
		verifier:    verifier,
		projectID:   cfg.ZitadelProjectID,
		adminRole:   cfg.AdminRole,
		devToken:    cfg.AdminDevToken,
		serviceKeys: make(map[[sha256.Size]byte]string, len(cfg.ServiceAPIKeys)),
	}
	for name, key := range cfg.ServiceAPIKeys {
		a.serviceKeys[sha256.Sum256([]byte(key))] = name
	}
	return a
}

// RequireAdmin is Gin middleware: the request must carry a valid admin
// bearer token. 401 when the token is missing or invalid, 403 when it is
// valid but lacks the admin role.
func (a *Authenticator) RequireAdmin() gin.HandlerFunc {
	return func(c *gin.Context) {
		subject, status := a.authenticateAdmin(c)
		if status != http.StatusOK {
			abortAuth(c, status)
			return
		}
		c.Set(contextSubjectKey, subject)
		c.Next()
	}
}

// RequireServiceKeyOrAdmin is Gin middleware for service-to-service reads:
// a known X-Service-Key, or failing that a valid admin bearer token.
func (a *Authenticator) RequireServiceKeyOrAdmin() gin.HandlerFunc {
	return func(c *gin.Context) {
		if key := c.GetHeader(ServiceKeyHeader); key != "" {
			name, ok := a.matchServiceKey(key)
			if !ok {
				abortAuth(c, http.StatusUnauthorized)
				return
			}
			c.Set(contextConsumerKey, name)
			c.Next()
			return
		}
		subject, status := a.authenticateAdmin(c)
		if status != http.StatusOK {
			abortAuth(c, status)
			return
		}
		c.Set(contextSubjectKey, subject)
		c.Set(contextConsumerKey, "admin:"+subject)
		c.Next()
	}
}

// authenticateAdmin returns the admin's subject and http.StatusOK, or the
// 401/403 status to reject with.
func (a *Authenticator) authenticateAdmin(c *gin.Context) (string, int) {
	raw := bearerToken(c.GetHeader("Authorization"))
	if raw == "" {
		return "", http.StatusUnauthorized
	}
	if a.devToken != "" && subtle.ConstantTimeCompare([]byte(raw), []byte(a.devToken)) == 1 {
		return devAdminSubject, http.StatusOK
	}
	if a.verifier == nil {
		return "", http.StatusUnauthorized
	}
	claims, err := a.verifier.verify(c.Request.Context(), raw, a.projectID)
	if err != nil {
		return "", http.StatusUnauthorized
	}
	if _, ok := claims.Roles[a.adminRole]; !ok {
		return "", http.StatusForbidden
	}
	return claims.Subject, http.StatusOK
}

// matchServiceKey compares the presented key's digest against every
// configured digest without short-circuiting, so timing reveals nothing
// about which (if any) key matched.
func (a *Authenticator) matchServiceKey(key string) (string, bool) {
	sum := sha256.Sum256([]byte(key))
	var matched string
	for digest, name := range a.serviceKeys {
		if subtle.ConstantTimeCompare(sum[:], digest[:]) == 1 {
			matched = name
		}
	}
	return matched, matched != ""
}

func abortAuth(c *gin.Context, status int) {
	if status == http.StatusForbidden {
		apierr.Abort(c, status, apierr.MsgForbidden, apierr.ErrForbidden)
		return
	}
	c.Header("WWW-Authenticate", `Bearer realm="qr-service"`)
	apierr.Abort(c, http.StatusUnauthorized, apierr.MsgUnauthorized, apierr.ErrUnauthorized)
}

// SubjectFromContext returns the authenticated admin's subject, set by
// RequireAdmin. Only call from a handler mounted behind RequireAdmin.
func SubjectFromContext(c *gin.Context) string {
	return c.MustGet(contextSubjectKey).(string)
}

// ConsumerFromContext names who passed RequireServiceKeyOrAdmin (the
// SERVICE_API_KEYS name, or "admin:<subject>"), for logs.
func ConsumerFromContext(c *gin.Context) string {
	return c.GetString(contextConsumerKey)
}

func bearerToken(header string) string {
	const prefix = "Bearer "
	if !strings.HasPrefix(header, prefix) {
		return ""
	}
	return strings.TrimSpace(strings.TrimPrefix(header, prefix))
}
