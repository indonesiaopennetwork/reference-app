package server

// The types in this file only describe requests/responses for the swag API
// docs (`task docs:api`); no code uses them. Keep them in step with the
// handlers they describe (here, and in the *svc packages, whose annotations
// refer to these types as server.<Type>).

// WscMessage mirrors alya wscutils.ErrorMessage.
type WscMessage struct {
	MsgID   int      `json:"msgid" binding:"required" example:"1003"`
	ErrCode string   `json:"errcode" binding:"required" example:"PACKET_NOT_FOUND"`
	Field   string   `json:"field,omitempty"`
	Vals    []string `json:"vals,omitempty"`
}

// WscErrorResponse mirrors the alya wscutils.Response error envelope.
type WscErrorResponse struct {
	Status string `json:"status" binding:"required" enums:"error" example:"error"`
	// Null except for COVERAGE_INCOMPLETE (the coverage report).
	Data     any          `json:"data" swaggertype:"object" extensions:"x-nullable"`
	Messages []WscMessage `json:"messages" binding:"required"`
}

// HealthData is the data of GET /health and GET /ready.
type HealthData struct {
	Status string `json:"status" binding:"required" example:"ok"`
}

// RootData is the data of GET /.
type RootData struct {
	Service string `json:"service" binding:"required" example:"qr-service"`
	Message string `json:"message" binding:"required"`
	Health  string `json:"health" binding:"required" example:"/health"`
}

// RootResponse is GET /'s alya success envelope.
type RootResponse struct {
	Status   string       `json:"status" binding:"required" enums:"success" example:"success"`
	Data     RootData     `json:"data" binding:"required"`
	Messages []WscMessage `json:"messages" extensions:"x-nullable"`
}

// HealthResponse is GET /health's alya success envelope.
type HealthResponse struct {
	Status   string       `json:"status" binding:"required" enums:"success" example:"success"`
	Data     HealthData   `json:"data" binding:"required"`
	Messages []WscMessage `json:"messages" extensions:"x-nullable"`
}
