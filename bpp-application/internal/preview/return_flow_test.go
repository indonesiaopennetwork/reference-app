package preview_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/ion/winroom/bpp/internal/preview"
)

// releaseTwoReturn is the order with a Release 2 return added: a new
// performance with performancePurpose RETURN, relatedPerformanceId and
// commitmentAllocations. As in the ION example, the commitment keeps its
// quantity: only the allocation says what comes back.
func releaseTwoReturn(b *bpp, related string, units float64) map[string]any {
	req, _ := deepCopy(b.contract)
	attrs := map[string]any{
		"performancePurpose": "RETURN",
		"commitmentAllocations": []any{map[string]any{
			"commitmentId": "commitment-cake", "resourceId": "item-cake",
			"quantity": map[string]any{"unitQuantity": units, "unitCode": "EA"},
		}},
	}
	if related != "" {
		attrs["relatedPerformanceId"] = related
	}
	req["performance"] = append(req["performance"].([]any), map[string]any{
		"id": "PERF-RETURN-01", "commitmentIds": []any{"commitment-cake"},
		"status":                map[string]any{"code": "RETURN_REQUESTED"},
		"performanceAttributes": attrs,
	})
	return req
}

// A partial Release 2 return refunds only the allocated unit: 49,950 paid for
// it, less the 10% restocking fee (4,995) = 44,955.
func TestReleaseTwoPartialReturnRefundsTheAllocatedQuantity(t *testing.T) {
	b := newBPP(t, true)
	before := b.state()
	req := releaseTwoReturn(b, "f1", 1)

	_, _, _ = b.send("update", &yes, "", req)
	raw := b.callback()
	cb := parse(t, raw)
	if !strings.Contains(fmt.Sprint(cb.Message.Contract["performance"]), "Return_Approved") {
		t.Fatalf("the Release 2 return was not approved: %s", raw)
	}
	if r := paymentRefund(cb.Message.Contract); r != 44955 {
		t.Errorf("preview refund %v, want 44955 (one unit)", r)
	}
	if after := b.state(); after != before {
		t.Fatalf("the return preview changed the order")
	}

	if _, code, _ := b.send("update", &no, preview.Digest(raw), req); code != http.StatusOK {
		t.Fatalf("return commit: HTTP %d", code)
	}
	cb = parse(t, b.callback())
	if r := paymentRefund(cb.Message.Contract); r != 44955 {
		t.Errorf("committed refund %v, want 44955", r)
	}
	if s := b.status(); s != "ACTIVE" {
		t.Errorf("contract status %s after returning 1 of 2, want ACTIVE", s)
	}
}

// A Release 2 return must name the delivered forward performance it returns;
// otherwise it is answered Return_Rejected and nothing is refunded.
func TestReleaseTwoReturnWithABadRelatedPerformanceIsRejected(t *testing.T) {
	for name, c := range map[string]struct {
		delivered bool
		related   string
	}{
		"missing":       {true, ""},
		"unknown":       {true, "PERF-NOPE"},
		"not delivered": {false, "f1"},
	} {
		t.Run(name, func(t *testing.T) {
			b := newBPP(t, c.delivered)
			before := b.state()
			req := releaseTwoReturn(b, c.related, 1)

			_, _, _ = b.send("update", &yes, "", req)
			raw := b.callback()
			cb := parse(t, raw)
			if !strings.Contains(string(raw), "Return_Rejected") || strings.Contains(string(raw), "Return_Approved") {
				t.Fatalf("want Return_Rejected: %s", raw)
			}
			if r := paymentRefund(cb.Message.Contract); r != 0 {
				t.Errorf("refund %v on a rejected return", r)
			}
			if after := b.state(); after != before {
				t.Fatalf("a rejected return preview changed the order")
			}
			// The rejection can be committed: it records the refusal only.
			if _, code, _ := b.send("update", &no, preview.Digest(raw), req); code != http.StatusOK {
				t.Fatalf("commit of the rejection: HTTP %d", code)
			}
			cb = parse(t, b.callback())
			if r := paymentRefund(cb.Message.Contract); r != 0 || b.status() != "ACTIVE" {
				t.Errorf("after the rejection: refund %v, status %s", r, b.status())
			}
		})
	}
}
