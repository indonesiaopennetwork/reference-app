package scansvc

// The types in this file only describe requests/responses for the swag API
// docs (`task docs:api`); no code uses them.

// CreateScanEnvelope is POST /api/v1/scans' request body.
type CreateScanEnvelope struct {
	Data CreateScanRequest `json:"data" binding:"required"`
}

// ScanSuccess is POST /api/v1/scans' success envelope.
type ScanSuccess struct {
	Status   string           `json:"status" binding:"required" enums:"success" example:"success"`
	Data     ScanResponse     `json:"data" binding:"required"`
	Messages []map[string]any `json:"messages" extensions:"x-nullable"`
}
