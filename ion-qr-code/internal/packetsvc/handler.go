package packetsvc

import (
	"context"
	"errors"
	"math"
	"net/http"
	"regexp"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/remiges-tech/alya/service"
	"github.com/remiges-tech/alya/wscutils"
	"github.com/remiges-tech/logharbour/logharbour"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/auth"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/config"
	"github.com/indonesiaopennetwork/ion-qr-code/internal/coverage"
)

// maxBodyBytes caps admin request bodies (50 items fit easily).
const maxBodyBytes = 64 << 10

// packetIDPattern matches packet.id's CHECK constraint.
var packetIDPattern = regexp.MustCompile(`^[a-z0-9]{12,16}$`)

// ValidPacketID reports whether id is a well-formed packet ID.
func ValidPacketID(id string) bool {
	return packetIDPattern.MatchString(id)
}

// Handler serves the packet admin and service-read APIs.
type Handler struct {
	svc *Service
	lh  *logharbour.Logger
	// owner is the console's own app (TENANT_ID): the console creates and
	// edits that app's packets. It sees every app's packets and can pause,
	// resume, retire or delete any of them; seller apps edit theirs through
	// the network API (internal/netapi).
	owner string
}

func NewHandler(pool *pgxpool.Pool, cfg *config.Config, lh *logharbour.Logger, cov *coverage.Client) *Handler {
	return &Handler{svc: NewService(pool, cfg, lh, cov), lh: lh, owner: cfg.TenantID}
}

// ---------------------------------------------------------------------------
// POST /api/v1/packets
// ---------------------------------------------------------------------------

// HandleCreate creates a packet as DRAFT.
//
//	@Summary		Create packet
//	@ID			createPacket
//	@Description	Creates a packet (always DRAFT) with a fresh 12-char CSPRNG id. When COVERAGE_BAP_URL is set, the buyer app previews merchant coverage (whether some merchant on the network stocks every item; 10s budget) and it is reported in data.coverage/data.warnings; an unreachable or unset coverage check never fails the create, it only adds a warning. Activate with POST /api/v1/packets/{id}/validate.
//	@Tags			packets
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			body	body		CreatePacketEnvelope		true	"alya request envelope"
//	@Success		201		{object}	PacketWriteSuccess			"Created"
//	@Failure		400		{object}	server.WscErrorResponse			"Invalid JSON (invalid_json), field validation (invalid_request/missing), DUPLICATE_ITEM, INVALID_GTIN, INVALID_AMOUNT"
//	@Failure		401		{object}	server.WscErrorResponse			"UNAUTHORIZED"
//	@Failure		403		{object}	server.WscErrorResponse			"FORBIDDEN: token lacks the admin role"
//	@Router			/api/v1/packets [post]
func (h *Handler) HandleCreate(c *gin.Context, _ *service.Service) {
	var req CreatePacketRequest
	if !bindAndValidate(c, &req) {
		return
	}
	resp, err := h.svc.Create(c.Request.Context(), h.owner, auth.SubjectFromContext(c), req.PacketInput)
	if err != nil {
		h.writeError(c, err)
		return
	}
	c.JSON(http.StatusCreated, wscutils.NewSuccessResponse(resp))
}

// ---------------------------------------------------------------------------
// GET /api/v1/packets
// ---------------------------------------------------------------------------

// HandleList lists every app's packets.
//
//	@Summary		List packets
//	@ID			listPackets
//	@Description	Every app's packets (the console's own and seller apps'), newest first, without items. Optional status filter. editable is false on packets another app made.
//	@Tags			packets
//	@Produce		json
//	@Security		BearerAuth
//	@Param			status	query		string	false	"Filter by status"	Enums(DRAFT, ACTIVE, PAUSED, RETIRED)
//	@Param			page	query		int		false	"1-based page"		default(1)
//	@Param			limit	query		int		false	"Page size (max 100)"	default(20)
//	@Success		200		{object}	PacketListSuccess
//	@Failure		400		{object}	server.WscErrorResponse	"Bad status/page/limit (invalid_request)"
//	@Failure		401		{object}	server.WscErrorResponse	"UNAUTHORIZED"
//	@Failure		403		{object}	server.WscErrorResponse	"FORBIDDEN"
//	@Router			/api/v1/packets [get]
func (h *Handler) HandleList(c *gin.Context, _ *service.Service) {
	var status *string
	if s := c.Query("status"); s != "" {
		switch s {
		case StatusDraft, StatusActive, StatusPaused, StatusRetired:
			status = &s
		default:
			apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, wscutils.ERRCODE_INVALID_REQUEST, "status", s)
			return
		}
	}
	page, ok := queryInt(c, "page", 1, 1, 1_000_000)
	if !ok {
		return
	}
	limit, ok := queryInt(c, "limit", defaultPageSize, 1, maxPageSize)
	if !ok {
		return
	}
	resp, err := h.svc.ListAll(c.Request.Context(), status, page, limit)
	if err != nil {
		h.writeError(c, err)
		return
	}
	for i := range resp.Packets {
		h.markEditable(&resp.Packets[i])
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(resp))
}

// ---------------------------------------------------------------------------
// GET /api/v1/packets/:id
// ---------------------------------------------------------------------------

// HandleGet returns one packet with its items. Mounted behind
// X-Service-Key (other services) or an admin token (admin UI).
//
//	@Summary		Get packet
//	@ID			getPacket
//	@Description	Returns the packet with items, whatever its status (callers such as bap-application must check status == ACTIVE themselves). Authenticate with X-Service-Key (SERVICE_API_KEYS) or an admin bearer token.
//	@Tags			packets
//	@Produce		json
//	@Security		ServiceKey
//	@Security		BearerAuth
//	@Param			id	path		string	true	"Packet id"
//	@Success		200	{object}	PacketSuccess
//	@Failure		401	{object}	server.WscErrorResponse	"UNAUTHORIZED: missing/unknown X-Service-Key and no valid admin token"
//	@Failure		404	{object}	server.WscErrorResponse	"PACKET_NOT_FOUND"
//	@Router			/api/v1/packets/{id} [get]
func (h *Handler) HandleGet(c *gin.Context, _ *service.Service) {
	id, ok := packetIDParam(c)
	if !ok {
		return
	}
	resp, err := h.svc.Get(c.Request.Context(), id)
	if err != nil {
		h.writeError(c, err)
		return
	}
	h.markEditable(&resp)
	h.lh.WithModule("packetsvc").Debug0().LogActivity("packet read", map[string]any{
		"packet_id": id, "consumer": auth.ConsumerFromContext(c),
	})
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(resp))
}

// ---------------------------------------------------------------------------
// PUT /api/v1/packets/:id
// ---------------------------------------------------------------------------

// HandleUpdate replaces a packet (optimistic locking on version).
//
//	@Summary		Update packet
//	@ID			updatePacket
//	@Description	Replaces all fields and items when data.version matches the stored version (then version+1). Changing location, radius or items on an ACTIVE packet moves it back to DRAFT (re-validate to re-activate); other edits keep the status. RETIRED packets can't be edited, nor can packets another app made (403 NOT_PACKET_OWNER).
//	@Tags			packets
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			id		path		string					true	"Packet id"
//	@Param			body	body		UpdatePacketEnvelope	true	"alya request envelope"
//	@Success		200		{object}	PacketWriteSuccess
//	@Failure		400		{object}	server.WscErrorResponse	"Validation errors (as for create)"
//	@Failure		401		{object}	server.WscErrorResponse	"UNAUTHORIZED"
//	@Failure		403		{object}	server.WscErrorResponse	"FORBIDDEN"
//	@Failure		404		{object}	server.WscErrorResponse	"PACKET_NOT_FOUND"
//	@Failure		409		{object}	server.WscErrorResponse	"VERSION_CONFLICT or PACKET_RETIRED"
//	@Router			/api/v1/packets/{id} [put]
func (h *Handler) HandleUpdate(c *gin.Context, _ *service.Service) {
	id, ok := packetIDParam(c)
	if !ok {
		return
	}
	var req UpdatePacketRequest
	if !bindAndValidate(c, &req) {
		return
	}
	resp, err := h.svc.Update(c.Request.Context(), h.owner, auth.SubjectFromContext(c), id, req.Version, req.PacketInput)
	if err != nil {
		h.writeError(c, err)
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(resp))
}

// ---------------------------------------------------------------------------
// POST /api/v1/packets/:id/{validate,pause,retire}
// ---------------------------------------------------------------------------

// HandleValidate checks merchant coverage and activates the packet. A
// seller app's packet is activated without the check, as when that app
// publishes it: the seller vouches for its own catalog.
//
//	@Summary		Validate & activate packet
//	@ID			validatePacket
//	@Description	DRAFT or PAUSED -> ACTIVE. Asks the buyer app (COVERAGE_BAP_URL, a Beckn discover through its ONIX adapter) for merchants that stock every item; at least one must. Packets have no location, so this checks the products exist on the network (the buyer app searches within radius_meters of each scanning buyer). If the check is not configured or unreachable the call fails with 503 and a clear reason (or, with REQUIRE_COVERAGE_FOR_ACTIVATION=false, activates with a warning). A packet a seller app made is activated without the check.
//	@Tags			packets
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			id		path		string				true	"Packet id"
//	@Param			body	body		VersionEnvelope		true	"alya request envelope"
//	@Success		200		{object}	PacketWriteSuccess
//	@Failure		401		{object}	server.WscErrorResponse			"UNAUTHORIZED"
//	@Failure		403		{object}	server.WscErrorResponse			"FORBIDDEN"
//	@Failure		404		{object}	server.WscErrorResponse			"PACKET_NOT_FOUND"
//	@Failure		409		{object}	server.WscErrorResponse			"VERSION_CONFLICT, PACKET_RETIRED, INVALID_STATUS_TRANSITION"
//	@Failure		422		{object}	CoverageErrorResponse		"COVERAGE_INCOMPLETE; data is the coverage report"
//	@Failure		503		{object}	server.WscErrorResponse			"COVERAGE_NOT_CONFIGURED or COVERAGE_UNAVAILABLE"
//	@Router			/api/v1/packets/{id}/validate [post]
func (h *Handler) HandleValidate(c *gin.Context, _ *service.Service) {
	h.handleTransition(c, func(ctx context.Context, app, subject, id string, version int32) (PacketWriteResponse, error) {
		if app != h.owner {
			return h.svc.Publish(ctx, app, subject, id, version)
		}
		return h.svc.Validate(ctx, app, subject, id, version)
	})
}

// HandlePause pauses an ACTIVE packet.
//
//	@Summary		Pause packet
//	@ID			pausePacket
//	@Description	ACTIVE -> PAUSED. Scans of a paused packet land on the "temporarily unavailable" page and POST /api/v1/scans rejects them. Re-activate with /validate.
//	@Tags			packets
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			id		path		string				true	"Packet id"
//	@Param			body	body		VersionEnvelope		true	"alya request envelope"
//	@Success		200		{object}	PacketWriteSuccess
//	@Failure		404		{object}	server.WscErrorResponse	"PACKET_NOT_FOUND"
//	@Failure		409		{object}	server.WscErrorResponse	"VERSION_CONFLICT, PACKET_RETIRED, INVALID_STATUS_TRANSITION"
//	@Router			/api/v1/packets/{id}/pause [post]
func (h *Handler) HandlePause(c *gin.Context, _ *service.Service) {
	h.handleTransition(c, h.svc.Pause)
}

// HandleRetire retires a packet permanently.
//
//	@Summary		Retire packet
//	@ID			retirePacket
//	@Description	DRAFT/ACTIVE/PAUSED -> RETIRED (terminal). Retired packets can't be edited or re-activated; their QR codes land on the "no longer available" page.
//	@Tags			packets
//	@Accept			json
//	@Produce		json
//	@Security		BearerAuth
//	@Param			id		path		string				true	"Packet id"
//	@Param			body	body		VersionEnvelope		true	"alya request envelope"
//	@Success		200		{object}	PacketWriteSuccess
//	@Failure		404		{object}	server.WscErrorResponse	"PACKET_NOT_FOUND"
//	@Failure		409		{object}	server.WscErrorResponse	"VERSION_CONFLICT, PACKET_RETIRED"
//	@Router			/api/v1/packets/{id}/retire [post]
func (h *Handler) HandleRetire(c *gin.Context, _ *service.Service) {
	h.handleTransition(c, h.svc.Retire)
}

// HandleDelete deletes a packet.
//
//	@Summary		Delete packet
//	@ID			deletePacket
//	@Description	Removes a DRAFT, PAUSED or RETIRED packet with its items and scan history; its QR code then answers 404. An ACTIVE packet must be paused first (409 PACKET_ACTIVE). version is the caller's last-read version (optimistic lock).
//	@Tags			packets
//	@Produce		json
//	@Security		BearerAuth
//	@Param			id		path		string	true	"Packet id"
//	@Param			version	query		int		true	"Last-read version"
//	@Success		200		{object}	DeleteSuccess
//	@Failure		404		{object}	server.WscErrorResponse	"PACKET_NOT_FOUND"
//	@Failure		409		{object}	server.WscErrorResponse	"VERSION_CONFLICT, PACKET_ACTIVE"
//	@Router			/api/v1/packets/{id} [delete]
func (h *Handler) HandleDelete(c *gin.Context, _ *service.Service) {
	id, ok := packetIDParam(c)
	if !ok {
		return
	}
	version, ok := queryInt(c, "version", 0, 1, math.MaxInt32)
	if !ok {
		return
	}
	if version == 0 {
		apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, wscutils.ErrcodeMissing, "version")
		return
	}
	app, ok := h.appOf(c, id)
	if !ok {
		return
	}
	if err := h.svc.Delete(c.Request.Context(), app, auth.SubjectFromContext(c), id, int32(version)); err != nil {
		h.writeError(c, err)
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(DeleteResponse{ID: id, Deleted: true}))
}

// transitionFunc is a Service status action (Validate, Pause, Retire).
type transitionFunc func(ctx context.Context, owner, subject, id string, version int32) (PacketWriteResponse, error)

// handleTransition runs fn on the packet as the app that made it: the
// console changes the status of any app's packet.
func (h *Handler) handleTransition(c *gin.Context, fn transitionFunc) {
	id, ok := packetIDParam(c)
	if !ok {
		return
	}
	var req VersionRequest
	if !bindAndValidate(c, &req) {
		return
	}
	app, ok := h.appOf(c, id)
	if !ok {
		return
	}
	resp, err := fn(c.Request.Context(), app, auth.SubjectFromContext(c), id, req.Version)
	if err != nil {
		h.writeError(c, err)
		return
	}
	wscutils.SendSuccessResponse(c, wscutils.NewSuccessResponse(resp))
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

// bindAndValidate reads the alya {"data": ...} envelope into req and runs
// struct-tag validation, writing the 400 itself on failure.
func bindAndValidate[T any](c *gin.Context, req *T) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBodyBytes)
	if err := wscutils.BindJSON(c, req); err != nil {
		return false // BindJSON already replied 400 invalid_json
	}
	if errs := wscutils.WscValidate(*req, apierr.ValidationVals); len(errs) > 0 {
		wscutils.SendErrorResponse(c, wscutils.NewResponse(wscutils.ErrorStatus, nil, errs))
		return false
	}
	return true
}

// packetIDParam reads :id, answering 404 for malformed ids without a DB hit.
func packetIDParam(c *gin.Context) (string, bool) {
	id := c.Param("id")
	if !ValidPacketID(id) {
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrPacketNotFound)
		return "", false
	}
	return id, true
}

func queryInt(c *gin.Context, name string, def, lo, hi int) (int, bool) {
	raw := c.Query(name)
	if raw == "" {
		return def, true
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < lo || v > hi {
		apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, wscutils.ERRCODE_INVALID_REQUEST, name, raw)
		return 0, false
	}
	return v, true
}

// appOf returns the app that made packet id, answering the error itself.
func (h *Handler) appOf(c *gin.Context, id string) (string, bool) {
	app, err := h.svc.AppOf(c.Request.Context(), id)
	if err != nil {
		h.writeError(c, err)
		return "", false
	}
	return app, true
}

// markEditable tells the console whether it may edit p: only its own
// app's packets.
func (h *Handler) markEditable(p *PacketResponse) {
	own := p.TenantID == h.owner
	p.Editable = &own
}

// writeError maps service errors to HTTP responses.
func (h *Handler) writeError(c *gin.Context, err error) {
	WriteError(c, h.lh, err)
}

// WriteError maps a Service error to its HTTP response (the alya error
// envelope), logging unexpected ones. Shared with the network API.
func WriteError(c *gin.Context, lh *logharbour.Logger, err error) {
	var (
		inputErr    *InputError
		coverageErr *CoverageError
		unavailErr  *CoverageUnavailableError
	)
	switch {
	case errors.As(err, &inputErr):
		apierr.SendField(c, http.StatusBadRequest, apierr.MsgValidation, inputErr.Code, inputErr.Field, inputErr.Vals...)
	case errors.Is(err, ErrNotOwner):
		apierr.Send(c, http.StatusForbidden, apierr.MsgForbidden, apierr.ErrNotPacketOwner)
	case errors.Is(err, ErrNotFound):
		apierr.Send(c, http.StatusNotFound, apierr.MsgNotFound, apierr.ErrPacketNotFound)
	case errors.Is(err, ErrVersionConflict):
		apierr.Send(c, http.StatusConflict, apierr.MsgVersionConflict, apierr.ErrVersionConflict)
	case errors.Is(err, ErrRetired):
		apierr.Send(c, http.StatusConflict, apierr.MsgInvalidTransition, apierr.ErrPacketRetired)
	case errors.Is(err, ErrPacketActive):
		apierr.Send(c, http.StatusConflict, apierr.MsgInvalidTransition, apierr.ErrPacketActive)
	case errors.Is(err, ErrInvalidTransition):
		apierr.Send(c, http.StatusConflict, apierr.MsgInvalidTransition, apierr.ErrInvalidTransition)
	case errors.As(err, &coverageErr):
		apierr.SendWithData(c, http.StatusUnprocessableEntity, coverageErr.Coverage,
			wscutils.BuildErrorMessage(apierr.MsgCoverageIncomplete, apierr.ErrCoverageIncomplete, "items", coverageErr.Coverage.MissingItems...))
	case errors.As(err, &unavailErr):
		code, reason := apierr.ErrCoverageUnavailable, "the buyer app's coverage check is unreachable or timed out; packet left unchanged"
		if errors.Is(unavailErr.Err, coverage.ErrNotConfigured) {
			code, reason = apierr.ErrCoverageNotConfigured, "COVERAGE_BAP_URL is not configured; merchant coverage can't be verified, packet left as DRAFT"
		}
		apierr.Send(c, http.StatusServiceUnavailable, apierr.MsgCoverageUnavailable, code, reason)
	default:
		lh.WithModule("packetsvc").Err().Error(err).Log("packet request failed")
		apierr.Internal(c)
	}
}
