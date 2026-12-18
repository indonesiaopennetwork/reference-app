package clientsvc

import (
	"fmt"
	"strings"
)

// maxDiscoverResourceIDs caps how many resource ids one discover may ask
// for. A QR packet holds far fewer; the cap keeps the JSONPath expression
// small.
const maxDiscoverResourceIDs = 50

// maxResourceIDLen matches ION QR's limit on a packet item's match_value.
const maxResourceIDLen = 200

// discoverIntent builds message.intent for a discover: textSearch from the
// search term and provider name, spatial when given, and a JSONPath filter
// on resource ids when given. textSearch is left out when it is empty and
// ids are given, so the filter alone picks the resources (the shape ION QR's
// partner guide documents).
func discoverIntent(req *ClientDiscoverRequest) map[string]any {
	text := req.TextSearch
	if req.ProviderName != "" {
		text = text + " " + req.ProviderName
	}
	text = strings.TrimSpace(text)

	intent := map[string]any{}
	if text != "" || len(req.ResourceIDs) == 0 {
		intent["textSearch"] = text
	}
	if len(req.ResourceIDs) > 0 {
		intent["filters"] = map[string]any{
			"type":       "jsonpath",
			"expression": resourceIDFilter(req.ResourceIDs),
		}
	}
	if len(req.Spatial) > 0 {
		intent["spatial"] = req.Spatial
	}
	return intent
}

// resourceIDFilter returns a JSONPath (RFC 9535) expression selecting the
// resources whose id is one of ids: $[?(@.id == 'a' || @.id == 'b')].
func resourceIDFilter(ids []string) string {
	parts := make([]string, len(ids))
	for i, id := range ids {
		parts[i] = "@.id == '" + jsonPathEscape(id) + "'"
	}
	return "$[?(" + strings.Join(parts, " || ") + ")]"
}

// jsonPathEscape escapes s for a single-quoted RFC 9535 string literal.
// Control characters never reach here (parseResourceIDs refuses them).
func jsonPathEscape(s string) string {
	return strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(s)
}

// parseResourceIDs checks the resource_id query values: trimmed, none
// empty, none longer than maxResourceIDLen, no control characters, at most
// maxDiscoverResourceIDs, duplicates dropped. On a bad value it returns a
// message for a 400.
func parseResourceIDs(values []string) ([]string, string) {
	if len(values) > maxDiscoverResourceIDs {
		return nil, fmt.Sprintf("at most %d resource_id values are allowed", maxDiscoverResourceIDs)
	}
	seen := make(map[string]bool, len(values))
	ids := make([]string, 0, len(values))
	for _, v := range values {
		id := strings.TrimSpace(v)
		if id == "" {
			return nil, "resource_id must not be empty"
		}
		if len(id) > maxResourceIDLen {
			return nil, fmt.Sprintf("resource_id must be at most %d characters", maxResourceIDLen)
		}
		if strings.IndexFunc(id, func(r rune) bool { return r < 0x20 || r == 0x7f }) >= 0 {
			return nil, "resource_id must not contain control characters"
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	return ids, ""
}
