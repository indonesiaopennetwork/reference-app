package packetsvc

import (
	"github.com/indonesiaopennetwork/ion-qr-code/internal/coverage"
)

// The types in this file only describe requests/responses for the swag API
// docs (`task docs:api`); no code uses them. Keep them in step with the
// handlers and with alya's wscutils envelope ({"data": ...} in,
// {"status", "data", "messages"} out).

// CreatePacketEnvelope is POST /api/v1/packets' request body.
type CreatePacketEnvelope struct {
	Data CreatePacketRequest `json:"data" binding:"required"`
}

// UpdatePacketEnvelope is PUT /api/v1/packets/{id}'s request body.
type UpdatePacketEnvelope struct {
	Data UpdatePacketRequest `json:"data" binding:"required"`
}

// VersionEnvelope is the request body of validate/pause/retire.
type VersionEnvelope struct {
	Data VersionRequest `json:"data" binding:"required"`
}

// PacketSuccess is GET /api/v1/packets/{id}'s success envelope.
type PacketSuccess struct {
	Status   string           `json:"status" binding:"required" enums:"success" example:"success"`
	Data     PacketResponse   `json:"data" binding:"required"`
	Messages []map[string]any `json:"messages" extensions:"x-nullable"`
}

// PacketWriteSuccess is the success envelope of create/update/status actions.
type PacketWriteSuccess struct {
	Status   string              `json:"status" binding:"required" enums:"success" example:"success"`
	Data     PacketWriteResponse `json:"data" binding:"required"`
	Messages []map[string]any    `json:"messages" extensions:"x-nullable"`
}

// PacketListSuccess is GET /api/v1/packets' success envelope.
type PacketListSuccess struct {
	Status   string             `json:"status" binding:"required" enums:"success" example:"success"`
	Data     PacketListResponse `json:"data" binding:"required"`
	Messages []map[string]any   `json:"messages" extensions:"x-nullable"`
}

// CoverageErrorResponse is the 422 COVERAGE_INCOMPLETE envelope: an error
// whose data carries the coverage report.
type CoverageErrorResponse struct {
	Status   string           `json:"status" binding:"required" enums:"error" example:"error"`
	Data     coverage.Result  `json:"data" binding:"required"`
	Messages []map[string]any `json:"messages" binding:"required"`
}

// DeleteSuccess is DELETE /api/v1/packets/:id's success envelope.
type DeleteSuccess struct {
	Status   string           `json:"status" binding:"required" enums:"success" example:"success"`
	Data     DeleteResponse   `json:"data" binding:"required"`
	Messages []map[string]any `json:"messages" extensions:"x-nullable"`
}
