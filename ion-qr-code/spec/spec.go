// Package spec embeds the QR network spec (ion-qr.yaml), which qr-service
// serves at GET /spec/ion-qr.yaml so buyer apps' ONIX adapters can load it
// as an auxiliary spec. qr-service's own adapter (onix-qr) bakes the same
// file into its image.
package spec

import _ "embed"

// IonQR is spec/ion-qr.yaml.
//
//go:embed ion-qr.yaml
var IonQR []byte
