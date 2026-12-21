package clientsvc

import (
	"encoding/json"
	"testing"
)

// deliveredOrder is previewOrder delivered, with returns allowed for 7 days.
const deliveredOrder = `{
  "id": "contract-1", "status": {"code": "ACTIVE"},
  "commitments": [{
    "id": "commitment-cake", "status": {"descriptor": {"code": "ACTIVE"}},
    "resources": [{"id": "item-cake", "quantity": {"unitCode": "EA", "unitQuantity": 2}}],
    "offer": {"id": "offer-cake", "offerAttributes": {"policies": {"returns": {"allowed": true, "window": "P7D"}}}},
    "commitmentAttributes": {"quantity": {"unitCode": "EA", "unitQuantity": 2}}
  }],
  "performance": [{"id": "f1", "commitmentIds": ["commitment-cake"], "status": {"code": "Delivered"}}]
}`

// A return goes out the Release 2 way: a new performance with
// performancePurpose RETURN, relatedPerformanceId naming the delivered
// performance and commitmentAllocations saying how many come back -- the
// commitment itself keeps its quantity. type RETURN stays for older BPPs.
func TestAReturnCarriesTheReleaseTwoFields(t *testing.T) {
	f := newPreviewFlow(t)
	if _, err := f.pool.Exec(f.ctx, `
		INSERT INTO contract_snapshots (transaction_id, action, contract_id, contract)
		VALUES ($1, 'on_status', 'contract-1', $2)`, f.txID, []byte(deliveredOrder)); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.ReturnItems(f.ctx, &ClientReturnItemsRequest{TransactionID: f.txID.String(),
		Items: []CancelItem{{CommitmentID: "commitment-cake", Quantity: 1}}}); err != nil {
		t.Fatal(err)
	}
	req := f.last()
	if req.Context.Action != "update" || req.Context.Try == nil || !*req.Context.Try {
		t.Fatalf("sent %s try %v, want an update preview", req.Context.Action, req.Context.Try)
	}
	var c struct {
		Commitments []struct {
			Resources []struct {
				Quantity struct {
					UnitQuantity float64 `json:"unitQuantity"`
				} `json:"quantity"`
			} `json:"resources"`
		} `json:"commitments"`
		Performance []struct {
			ID                    string         `json:"id"`
			PerformanceAttributes map[string]any `json:"performanceAttributes"`
		} `json:"performance"`
	}
	if err := json.Unmarshal(req.Message.Contract, &c); err != nil {
		t.Fatal(err)
	}
	if len(c.Performance) != 2 {
		t.Fatalf("performances %d, want the delivery and the return", len(c.Performance))
	}
	a := c.Performance[1].PerformanceAttributes
	if a["performancePurpose"] != "RETURN" || a["type"] != "RETURN" || a["relatedPerformanceId"] != "f1" {
		t.Errorf("return attributes %v, want performancePurpose and type RETURN, relatedPerformanceId f1", a)
	}
	allocs, _ := json.Marshal(a["commitmentAllocations"])
	if want := `[{"commitmentId":"commitment-cake","quantity":{"unitCode":"EA","unitQuantity":1},"resourceId":"item-cake"}]`; string(allocs) != want {
		t.Errorf("commitmentAllocations %s, want %s", allocs, want)
	}
	if q := c.Commitments[0].Resources[0].Quantity.UnitQuantity; q != 2 {
		t.Errorf("commitment quantity %v, want 2 (unchanged)", q)
	}
}
