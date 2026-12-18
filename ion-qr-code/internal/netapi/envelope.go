// Package netapi is qr-service's network API: the qr/* messages seller and
// buyer apps send, the same way they send every other message on the ION
// network.
//
//   - Seller apps (BPPs) create, change, publish, pause, retire and delete
//     packets for their own merchants, list them and get their QR images.
//     They send through their onix-bpp to onix-qr's seller entry
//     (/qr/seller), which checks the signer is context.bppId.
//   - Buyer apps (BAPs) read any packet and report scans and orders. They
//     send through their onix-bap to onix-qr's buyer entry (/qr/buyer),
//     which checks the signer is context.bapId.
//
// An app never calls qr-service directly. onix-qr looks the signer up in the
// network registry (DeDi), verifies the signature, checks the signer is the
// app the context names, validates the message against the QR spec
// (spec/ion-qr.yaml) and only then forwards it here, on the separate
// NETWORK_PORT listener. There are no API keys: an app is its network
// subscriber ID.
//
// Request body (JSON, as for every Beckn v2 message):
//
//	{"context": {"version": "2.0.0", "action": "qr/create_packet",
//	             "bppId": "<subscriber id>", "bppUri": "...",
//	             "transactionId": "<uuid>", "messageId": "<uuid>",
//	             "timestamp": "<RFC 3339>"},
//	 "message": {...the action's fields...}}
//
// A buyer app's context names bapId and bapUri instead.
//
// Responses use qr-service's alya envelope, as its REST API does:
// {"status": "success", "data": {...}} or {"status": "error", "messages": [...]}.
package netapi

import (
	"encoding/json"
	"strings"
)

// ProtocolVersion is the Beckn version every network message must carry.
const ProtocolVersion = "2.0.0"

// Actions: context.action, and the path the adapter forwards to (POST
// /{action}). spec/ion-qr.yaml defines the same list.
const (
	ActionCreatePacket  = "qr/create_packet"
	ActionUpdatePacket  = "qr/update_packet"
	ActionPublishPacket = "qr/publish_packet"
	ActionPausePacket   = "qr/pause_packet"
	ActionRetirePacket  = "qr/retire_packet"
	ActionDeletePacket  = "qr/delete_packet"
	ActionGetPacket     = "qr/get_packet"
	ActionListPackets   = "qr/list_packets"
	ActionGetQRImage    = "qr/get_qr_image"
	ActionReportScan    = "qr/report_scan"
	ActionReportOrder   = "qr/report_order"
)

// Actions lists every network action.
var Actions = []string{
	ActionCreatePacket, ActionUpdatePacket, ActionPublishPacket, ActionPausePacket,
	ActionRetirePacket, ActionDeletePacket, ActionGetPacket, ActionListPackets,
	ActionGetQRImage, ActionReportScan, ActionReportOrder,
}

// Who may send each action. qr/get_packet is open to both sides.
var (
	sellerOnly = map[string]bool{
		ActionCreatePacket: true, ActionUpdatePacket: true, ActionPublishPacket: true,
		ActionPausePacket: true, ActionRetirePacket: true, ActionDeletePacket: true,
		ActionListPackets: true, ActionGetQRImage: true,
	}
	buyerOnly = map[string]bool{ActionReportScan: true, ActionReportOrder: true}
)

// Sides of the network an app sends from.
const (
	SideSeller = "seller" // context.bppId, through onix-bpp
	SideBuyer  = "buyer"  // context.bapId, through onix-bap
)

// maxSubscriberIDLen bounds the app's subscriber ID (it becomes bap_tenants.id).
const maxSubscriberIDLen = 255

// Context is the part of the Beckn v2 context qr-service reads.
type Context struct {
	Version       string `json:"version"`
	Action        string `json:"action"`
	BapID         string `json:"bapId"`
	BapURI        string `json:"bapUri"`
	BppID         string `json:"bppId"`
	BppURI        string `json:"bppUri"`
	TransactionID string `json:"transactionId"`
	MessageID     string `json:"messageId"`
	Timestamp     string `json:"timestamp"`
}

// Request is a network message.
type Request struct {
	Context Context         `json:"context"`
	Message json.RawMessage `json:"message"`
}

// signerOf returns the subscriber ID in a Beckn Authorization header's
// keyId ("{subscriberId}|{uniqueKeyId}|{algorithm}"), or "" when there is
// none. The adapter has already verified the signature; qr-service only
// reads who signed.
func signerOf(authHeader string) string {
	const marker = `keyId="`
	i := strings.Index(authHeader, marker)
	if i < 0 {
		return ""
	}
	rest := authHeader[i+len(marker):]
	end := strings.IndexByte(rest, '"')
	if end < 0 {
		return ""
	}
	sub, _, ok := strings.Cut(rest[:end], "|")
	if !ok {
		return ""
	}
	return strings.TrimSpace(sub)
}

// isObject reports whether raw is a JSON object.
func isObject(raw json.RawMessage) bool {
	s := strings.TrimSpace(string(raw))
	return strings.HasPrefix(s, "{")
}
