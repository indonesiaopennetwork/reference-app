package clientsvc

import (
	"encoding/json"
	"strings"

	"github.com/ion/winroom/bap/internal/dokusvc"
)

// customerFromInit reads the buyer back from the init request this BAP sent
// (beckn_message_log.request_payload), for DOKU Checkout's customer object.
// Init put the billing form there (patchBuyerParticipant,
// patchPerformanceDelivery): name/email/phone on the buyer participant's
// person, the address on each performance's deliveryDetails, and kelurahan/
// kecamatan on the END stop's ionAddressAttributes. Our own request is used,
// not the seller's on_init echo, which a seller may trim or change.
//
// Returns nil when the payload can't be read or carries no name, email or
// phone: the checkout then goes ahead without a customer.
func customerFromInit(payload json.RawMessage, bapID string) *dokusvc.Customer {
	var req struct {
		Message struct {
			Contract struct {
				Participants []struct {
					ID         string `json:"id"`
					Attributes struct {
						Person struct {
							Name      string `json:"name"`
							Email     string `json:"email"`
							Telephone string `json:"telephone"`
						} `json:"person"`
					} `json:"participantAttributes"`
				} `json:"participants"`
				Performance []struct {
					Attributes struct {
						DeliveryDetails *struct {
							Address initAddress `json:"address"`
							Contact struct {
								Name  string `json:"name"`
								Phone string `json:"phone"`
							} `json:"contact"`
						} `json:"deliveryDetails"`
						Stops []struct {
							Type     string `json:"type"`
							Location *struct {
								ION struct {
									DesaKelurahan string `json:"desaKelurahan"`
									Kelurahan     string `json:"kelurahan"` // release 1 name
									Kecamatan     string `json:"kecamatan"`
								} `json:"ionAddressAttributes"`
							} `json:"location"`
						} `json:"stops"`
					} `json:"performanceAttributes"`
				} `json:"performance"`
			} `json:"contract"`
		} `json:"message"`
	}
	if len(payload) == 0 || json.Unmarshal(payload, &req) != nil {
		return nil
	}
	contract := req.Message.Contract

	c := &dokusvc.Customer{}
	for _, p := range contract.Participants {
		if p.ID == "buyer-"+bapID {
			c.Name = p.Attributes.Person.Name
			c.Email = p.Attributes.Person.Email
			c.Phone = p.Attributes.Person.Telephone
			break
		}
	}

	for _, perf := range contract.Performance {
		dd := perf.Attributes.DeliveryDetails
		if dd == nil {
			continue
		}
		c.Name = firstNonEmpty(c.Name, dd.Contact.Name)
		c.Phone = firstNonEmpty(c.Phone, dd.Contact.Phone)

		var kelurahan, kecamatan string
		for _, st := range perf.Attributes.Stops {
			if st.Type == "END" && st.Location != nil {
				kelurahan, kecamatan = firstNonEmpty(st.Location.ION.DesaKelurahan, st.Location.ION.Kelurahan), st.Location.ION.Kecamatan
				break
			}
		}
		a := dd.Address
		c.Address = joinNonEmpty(", ", a.StreetAddress, a.ExtendedAddress, kelurahan, kecamatan)
		c.City = a.AddressLocality
		c.State = a.AddressRegion
		c.Postcode = a.PostalCode
		c.Country = a.AddressCountry
		break
	}

	c.Name, c.Email, c.Phone = strings.TrimSpace(c.Name), strings.TrimSpace(c.Email), strings.TrimSpace(c.Phone)
	if c.Name == "" && c.Email == "" && c.Phone == "" {
		return nil
	}
	return c
}

// initAddress is the Beckn (schema.org PostalAddress) address Init sends.
type initAddress struct {
	StreetAddress   string `json:"streetAddress"`
	ExtendedAddress string `json:"extendedAddress"`
	AddressLocality string `json:"addressLocality"`
	AddressRegion   string `json:"addressRegion"`
	PostalCode      string `json:"postalCode"`
	AddressCountry  string `json:"addressCountry"`
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func joinNonEmpty(sep string, parts ...string) string {
	var out []string
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, sep)
}
