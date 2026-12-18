// Package appsvc serves the ION console's Apps page (admin only): every app
// qr-service knows. That is the default app (TENANT_ID, the console's own)
// and each buyer or seller app, which is added the first time it sends a
// signed network message, or by the console before that.
//
// The console gives a buyer app a name, a logo and a web address (its QR
// page). An active app with a web address is offered on the scan page
// (internal/redirectsvc), which opens {web_url}?packet_id=..&scan_id=..
// Blocking an app (active = false) takes it off the scan page, refuses its
// network messages and, for a seller app, makes its QR codes unavailable.
//
//	GET  /api/v1/apps       every app
//	POST /api/v1/apps       add an app by its network subscriber ID
//	PUT  /api/v1/apps/:id   change its name, web address, logo or active flag
package appsvc

import (
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/alya/service"
	"github.com/remiges-tech/alya/wscutils"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/auth"
)

// maxBodyBytes caps request bodies.
const maxBodyBytes = 16 << 10

// appIDPattern is a network subscriber ID, such as cn.bpp.ion.remiges.tech.
var appIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$`)

// App is one app as the console shows it.
type App struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// WebURL is the app's QR page: the scan page opens it with
	// ?packet_id=..&scan_id=.. Null: the app isn't on the scan page.
	WebURL  *string `json:"web_url"`
	LogoURL *string `json:"logo_url"`
	Active  bool    `json:"active"`
	// Default is the console's own app (TENANT_ID). qr-service's settings
	// (TENANT_NAME, TENANT_WEB_BASE_URL) set it at every start, so the
	// console can't change it.
	Default bool `json:"default"`
	// OnScanPage: buyers see the app on the scan page (active, with a web
	// address).
	OnScanPage bool      `json:"on_scan_page"`
	CreatedAt  time.Time `json:"created_at"`
}

// AppList is GET /api/v1/apps.
type AppList struct {
	Apps []App `json:"apps"`
}

// AppInput is what the console sets on an app. An empty web_url or
// logo_url clears it.
type AppInput struct {
	Name    string  `json:"name" validate:"required,max=100"`
	WebURL  *string `json:"web_url" validate:"omitempty,max=500,http_url"`
	LogoURL *string `json:"logo_url" validate:"omitempty,max=2000,http_url"`
}

// CreateAppRequest is POST /api/v1/apps.
type CreateAppRequest struct {
	// ID is the app's network subscriber ID: the bapId (buyer app) or bppId
	// (seller app) its signed messages carry.
	ID string `json:"id" validate:"required,max=255"`
	AppInput
}

// UpdateAppRequest is PUT /api/v1/apps/:id.
type UpdateAppRequest struct {
	AppInput
	Active *bool `json:"active" validate:"required"`
}

// Handler serves /api/v1/apps.
type Handler struct {
	pool *pgxpool.Pool
	lh   *logharbour.Logger
	// defaultApp is TENANT_ID: set from config at every start.
	defaultApp string
}

func NewHandler(pool *pgxpool.Pool, lh *logharbour.Logger, defaultApp string) *Handler {
	return &Handler{pool: pool, lh: lh, defaultApp: defaultApp}
}

// HandleList returns every app, oldest first.
//
//	@Summary		List apps
//	@ID			listApps
//	@Description	Every app qr-service knows: the default app, buyer apps and seller apps. on_scan_page says whether buyers see the app on the scan page.
//	@Tags			apps
//	@Produce		json
//	@Security		BearerAuth
//	@Success		200	{object}	AppList
//	@Failure		401	{object}	server.WscErrorResponse	"UNAUTHORIZED"
//	@Failure		403	{object}	server.WscErrorResponse	"FORBIDDEN"
//	@Router			/api/v1/apps [get]
func (h *Handler) HandleList(c *gin.Context, _ *service.Service) {
	rows, err := sqlc.New(h.pool).ListApps(c.Request.Context())
	if err != nil {
		h.fail(c, err)
		return
	}
	out := AppList{Apps: make([]App, 0, len(rows))}
	for _, r := range rows {
		out.Apps = append(out.Apps, h.toApp(r))
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(out))
}

// HandleCreate adds an app before it has sent any message.
//
//	@Summary		Add app
//	@ID			createApp
//	@Description	Adds an app by its network subscriber ID, active. With a web_url it is on the scan page at once.
//	@Tags			apps
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Success		201	{object}	App
//	@Failure		400	{object}	server.WscErrorResponse	"Field validation (invalid_request/missing)"
//	@Failure		409	{object}	server.WscErrorResponse	"APP_EXISTS"
//	@Router			/api/v1/apps [post]
func (h *Handler) HandleCreate(c *gin.Context, _ *service.Service) {
	var req CreateAppRequest
	if !bind(c, &req) {
		return
	}
	req.ID = strings.TrimSpace(req.ID)
	normalize(&req.AppInput)
	if !validate(c, req) {
		return
	}
	if !appIDPattern.MatchString(req.ID) {
		apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, wscutils.ERRCODE_INVALID_REQUEST, "id", req.ID)
		return
	}
	row, err := sqlc.New(h.pool).InsertApp(c.Request.Context(), sqlc.InsertAppParams{
		ID: req.ID, Name: req.Name, WebBaseUrl: req.WebURL, LogoUrl: req.LogoURL,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		apierr.SendField(c, http.StatusConflict, apierr.MsgAppConflict, apierr.ErrAppExists, "id", req.ID)
		return
	}
	if err != nil {
		h.fail(c, err)
		return
	}
	h.lh.WithModule("appsvc").LogActivity("app added", map[string]any{
		"app": row.ID, "by": auth.SubjectFromContext(c), "on_scan_page": onScanPage(row),
	})
	c.JSON(http.StatusCreated, wscutils.NewSuccessResponse(h.toApp(row)))
}

// HandleUpdate changes an app's name, web address, logo or active flag.
//
//	@Summary		Update app
//	@ID			updateApp
//	@Description	Replaces name, web_url and logo_url (null or "" clears them) and sets active. active = false blocks the app. The default app is set by qr-service's settings and can't be changed here (409 DEFAULT_APP).
//	@Tags			apps
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			id	path		string	true	"App subscriber ID"
//	@Success		200	{object}	App
//	@Failure		400	{object}	server.WscErrorResponse	"Field validation (invalid_request/missing)"
//	@Failure		404	{object}	server.WscErrorResponse	"APP_NOT_FOUND"
//	@Failure		409	{object}	server.WscErrorResponse	"DEFAULT_APP"
//	@Router			/api/v1/apps/{id} [put]
func (h *Handler) HandleUpdate(c *gin.Context, _ *service.Service) {
	id := c.Param("id")
	var req UpdateAppRequest
	if !bind(c, &req) {
		return
	}
	normalize(&req.AppInput)
	if !validate(c, req) {
		return
	}
	if id == h.defaultApp {
		apierr.Send(c, http.StatusConflict, apierr.MsgAppConflict, apierr.ErrDefaultApp)
		return
	}
	row, err := sqlc.New(h.pool).UpdateApp(c.Request.Context(), sqlc.UpdateAppParams{
		ID: id, Name: req.Name, WebBaseUrl: req.WebURL, LogoUrl: req.LogoURL, IsActive: *req.Active,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrAppNotFound)
		return
	}
	if err != nil {
		h.fail(c, err)
		return
	}
	h.lh.WithModule("appsvc").LogActivity("app updated", map[string]any{
		"app": row.ID, "by": auth.SubjectFromContext(c), "active": row.IsActive, "on_scan_page": onScanPage(row),
	})
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(h.toApp(row)))
}

func (h *Handler) toApp(r sqlc.BapTenant) App {
	return App{
		ID:         r.ID,
		Name:       r.Name,
		WebURL:     blankToNil(r.WebBaseUrl),
		LogoURL:    blankToNil(r.LogoUrl),
		Active:     r.IsActive,
		Default:    r.ID == h.defaultApp,
		OnScanPage: onScanPage(r),
		CreatedAt:  r.CreatedAt,
	}
}

// onScanPage matches ListScanPageApps: active, with a web address.
func onScanPage(r sqlc.BapTenant) bool {
	return r.IsActive && blankToNil(r.WebBaseUrl) != nil
}

// normalize trims the input and turns blank URLs into "none".
func normalize(in *AppInput) {
	in.Name = strings.TrimSpace(in.Name)
	in.WebURL = trimToNil(in.WebURL)
	in.LogoURL = trimToNil(in.LogoURL)
}

func trimToNil(s *string) *string {
	if s == nil {
		return nil
	}
	v := strings.TrimSpace(*s)
	if v == "" {
		return nil
	}
	return &v
}

func blankToNil(s *string) *string {
	if s == nil || *s == "" {
		return nil
	}
	return s
}

// bind reads the alya {"data": ...} envelope into req, replying 400 itself
// on bad JSON.
func bind[T any](c *gin.Context, req *T) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBodyBytes)
	return wscutils.BindJSON(c, req) == nil
}

// validate runs the struct-tag rules, replying 400 itself on failure.
func validate[T any](c *gin.Context, req T) bool {
	if errs := wscutils.WscValidate(req, apierr.ValidationVals); len(errs) > 0 {
		wscutils.SendErrorResponse(c, wscutils.NewResponse(wscutils.ErrorStatus, nil, errs))
		return false
	}
	return true
}

func (h *Handler) fail(c *gin.Context, err error) {
	h.lh.WithModule("appsvc").Err().Error(err).Log("app request failed")
	apierr.Internal(c)
}
