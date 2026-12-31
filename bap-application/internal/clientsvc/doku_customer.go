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
// person, and the address, contact and kelurahan/kecamatan on the delivery
// performance's END stop (its location.address and ionAddressAttributes;
// deliveryDetails is no longer sent). Our own request is used,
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
						Stops []struct {
							Type    string `json:"type"`
							Contact struct {
								Name  string `json:"name"`
								Phone string `json:"phone"`
							} `json:"contact"`
							Location *struct {
								Address initAddress `json:"address"`
								ION     struct {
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

delivery:
	for _, perf := range contract.Performance {
		for _, st := range perf.Attributes.Stops {
			if st.Type != "END" || st.Location == nil {
				continue
			}
			c.Name = firstNonEmpty(c.Name, st.Contact.Name)
			c.Phone = firstNonEmpty(c.Phone, st.Contact.Phone)
			a, ion := st.Location.Address, st.Location.ION
			c.Address = joinNonEmpty(", ", a.StreetAddress, a.ExtendedAddress, firstNonEmpty(ion.DesaKelurahan, ion.Kelurahan), ion.Kecamatan)
			c.City = a.AddressLocality
			c.State = a.AddressRegion
			c.Postcode = a.PostalCode
			c.Country = a.AddressCountry
			break delivery
		}
	}

	c.Name, c.Email, c.Phone = strings.TrimSpace(c.Name), strings.TrimSpace(c.Email), strings.TrimSpace(c.Phone)
	if c.Name == "" && c.Email == "" && c.Phone == "" {
		return nil
	}
	return c
}

// initAddress is the Beckn (schema.org PostalAddress) address Init sends
// in the END stop.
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
