package server

import (
	"net/http"
	"net/http/httputil"
	"net/url"

	"github.com/gin-gonic/gin"

	"github.com/indonesiaopennetwork/ion-qr-code/internal/apierr"
)

// registerAdapterProxy passes the two onix-qr entries, /qr/seller/* and
// /qr/buyer/*, on to qr-service's ONIX adapter at target (ONIX_QR_URL)
// unchanged: same method, path, query, headers and body. onix-qr then checks
// the signature against the network registry and forwards the message to
// the network API (NETWORK_PORT), so nothing reaches that port without a
// valid signature.
//
// It exists for Cloud Run, where a service has one public port: onix-qr runs
// as a sidecar, and apps' adapters reach it at qr-service's own address.
func registerAdapterProxy(r *gin.Engine, target string) {
	u, err := url.Parse(target)
	if err != nil {
		// config.Validate already checked it.
		panic("ONIX_QR_URL: " + err.Error())
	}
	h := adapterProxy(u)
	r.Any("/qr/seller/*path", h)
	r.Any("/qr/buyer/*path", h)
}

func adapterProxy(target *url.URL) gin.HandlerFunc {
	return func(c *gin.Context) {
		p := &httputil.ReverseProxy{
			Rewrite: func(pr *httputil.ProxyRequest) {
				pr.SetURL(target)
				pr.SetXForwarded()
			},
			ErrorHandler: func(_ http.ResponseWriter, _ *http.Request, err error) {
				apierr.Send(c, http.StatusBadGateway, apierr.MsgAdapterUnreachable, apierr.ErrAdapterUnreachable, err.Error())
			},
		}
		p.ServeHTTP(c.Writer, c.Request)
	}
}
