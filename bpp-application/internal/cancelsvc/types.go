package cancelsvc

import (
	"encoding/json"

	"github.com/ion/winroom/bpp/internal/preview"
)

type BecknContext struct {
	Version       string `json:"version"`
	Action        string `json:"action"`
	Timestamp     string `json:"timestamp"`
	MessageID     string `json:"messageId"`
	TransactionID string `json:"transactionId"`
	BapID         string `json:"bapId"`
	BapURI        string `json:"bapUri"`
	BppID         string `json:"bppId"`
	BppURI        string `json:"bppUri"`
	TTL           string `json:"ttl,omitempty"`
	NetworkID     string `json:"networkId"`
	// Try true asks for a preview: the result comes back in the callback
	// (with try true) and nothing changes. Absent or false is a commit.
	Try *bool `json:"try,omitempty"`
	// RequestDigest, on a commit, is the digest of the preview callback body
	// the buyer accepted (see internal/preview).
	RequestDigest *preview.RequestDigest `json:"requestDigest,omitempty"`
}

type CancelRequest struct {
	Context BecknContext  `json:"context"`
	Message CancelMessage `json:"message"`
}

type CancelMessage struct {
	Contract json.RawMessage `json:"contract"`
}

type OnCancelRequest struct {
	Context BecknContext    `json:"context"`
	Message OnCancelMessage `json:"message"`
}

type OnCancelMessage struct {
	Contract json.RawMessage `json:"contract"`
}

type BecknACK struct {
	Context BecknContext `json:"context"`
	Message ACKMessage   `json:"message"`
}

type ACKMessage struct {
	ACK   ACKStatus  `json:"ack"`
	Error *NACKError `json:"error,omitempty"`
}

// NACKError says why a request was refused (Beckn Error: code and message).
type NACKError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type ACKStatus struct {
	Status string `json:"status"`
}
