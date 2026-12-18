// Package apierr holds the msgids/errcodes every qr-service JSON API uses in
// the alya wscutils error envelope, plus helpers to send them with the right
// HTTP status. wscutils.SendErrorResponse always replies 400, so non-400
// errors are written with c.JSON and the same envelope.
package apierr

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/go-playground/validator/v10"
	"github.com/remiges-tech/alya/wscutils"
)

// Message IDs (wscutils "msgid").
const (
	MsgInvalidJSON         = 1001
	MsgValidation          = 1002
	MsgNotFound            = 1003
	MsgVersionConflict     = 1004
	MsgInvalidTransition   = 1005
	MsgPacketNotActive     = 1006
	MsgCoverageUnavailable = 1007
	MsgCoverageIncomplete  = 1008
	MsgRateLimited         = 1009
	MsgUnauthorized        = 1010
	MsgForbidden           = 1011
	MsgScanKeyConflict     = 1012
	MsgInternal            = 1013
	MsgNetworkRequest      = 1014
	MsgAppBlocked          = 1015
	MsgAppConflict         = 1016
	MsgAdapterUnreachable  = 1017
)

// Error codes (wscutils "errcode"). Domain codes follow the spec's
// UPPER_SNAKE style; validation codes reuse alya's.
const (
	ErrRouteNotFound         = "ROUTE_NOT_FOUND"
	ErrPacketNotFound        = "PACKET_NOT_FOUND"
	ErrVersionConflict       = "VERSION_CONFLICT"
	ErrInvalidTransition     = "INVALID_STATUS_TRANSITION"
	ErrPacketRetired         = "PACKET_RETIRED"
	ErrPacketNotActive       = "PACKET_NOT_ACTIVE"
	ErrPacketActive          = "PACKET_ACTIVE"
	ErrCoverageUnavailable   = "COVERAGE_UNAVAILABLE"
	ErrCoverageNotConfigured = "COVERAGE_NOT_CONFIGURED"
	ErrCoverageIncomplete    = "COVERAGE_INCOMPLETE"
	ErrRateLimited           = "RATE_LIMITED"
	ErrUnauthorized          = "UNAUTHORIZED"
	ErrForbidden             = "FORBIDDEN"
	ErrScanKeyConflict       = "SCAN_KEY_CONFLICT"
	// Buyer apps (network API, internal/netapi).
	ErrNotPacketOwner = "NOT_PACKET_OWNER" // 403: another app's packet
	ErrInvalidContext = "INVALID_CONTEXT"  // 400: bad or missing Beckn context
	ErrSignerMismatch = "SIGNER_MISMATCH"  // 401: signed by someone other than the app in the context
	ErrAppBlocked     = "APP_BLOCKED"      // 403: the app is deactivated in qr-service
	ErrInvalidMessage = "INVALID_MESSAGE"  // 400: message missing or not an object
	// Seller apps (network API).
	ErrActionNotAllowed = "ACTION_NOT_ALLOWED" // 403: a seller action from a buyer app, or the other way round
	ErrMerchantMismatch = "MERCHANT_MISMATCH"  // 403: merchant.bpp_id isn't the signing seller app
	// Apps (the console's Apps page, internal/appsvc).
	ErrAppNotFound = "APP_NOT_FOUND" // 404
	ErrAppExists   = "APP_EXISTS"    // 409: an app with that id exists already
	ErrDefaultApp  = "DEFAULT_APP"   // 409: the default app is set by qr-service's settings
	// The adapter proxy (ONIX_QR_URL).
	ErrAdapterUnreachable = "ADAPTER_UNREACHABLE" // 502: onix-qr didn't answer
)

// Init configures alya's validation-tag mapping. Call once at startup,
// before any handler runs.
func Init() {
	wscutils.SetDefaultMsgID(MsgValidation)
	wscutils.SetDefaultErrCode(wscutils.ERRCODE_INVALID_REQUEST)
	wscutils.SetMsgIDInvalidJSON(MsgInvalidJSON)
	wscutils.SetErrCodeInvalidJSON(wscutils.ErrcodeInvalidJson)
	wscutils.SetValidationTagToMsgIDMap(map[string]int{})
	wscutils.SetValidationTagToErrCodeMap(map[string]string{
		"required": wscutils.ErrcodeMissing,
	})
}

// ValidationVals reports a failed validator rule's parameter (e.g. "100" for
// min=100) as the message vals, for wscutils.WscValidate.
func ValidationVals(err validator.FieldError) []string {
	if p := err.Param(); p != "" {
		return []string{err.Tag(), p}
	}
	return []string{err.Tag()}
}

// Send writes a single-message error envelope with the given HTTP status.
func Send(c *gin.Context, status, msgID int, errCode string, vals ...string) {
	SendWithData(c, status, nil, wscutils.BuildErrorMessage(msgID, errCode, "", vals...))
}

// SendField is Send with the offending request field named.
func SendField(c *gin.Context, status, msgID int, errCode, field string, vals ...string) {
	SendWithData(c, status, nil, wscutils.BuildErrorMessage(msgID, errCode, field, vals...))
}

// SendWithData writes an error envelope that also carries data (e.g. the
// coverage report behind COVERAGE_INCOMPLETE).
func SendWithData(c *gin.Context, status int, data any, msgs ...wscutils.ErrorMessage) {
	resp := wscutils.NewResponse(wscutils.ErrorStatus, data, msgs)
	if status == http.StatusBadRequest {
		wscutils.SendErrorResponse(c, resp)
		return
	}
	c.JSON(status, resp)
}

// Abort is Send for middleware: it also stops the handler chain.
func Abort(c *gin.Context, status, msgID int, errCode string, vals ...string) {
	Send(c, status, msgID, errCode, vals...)
	c.Abort()
}

// Internal reports an unexpected server-side failure without leaking details.
func Internal(c *gin.Context) {
	Send(c, http.StatusInternalServerError, MsgInternal, wscutils.ErrcodeDatabaseError)
}
