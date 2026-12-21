package redirectsvc

import (
	"context"
	"html/template"
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/indonesiaopennetwork/ion-qr-code/db/sqlc"
)

// lastAppCookie remembers the app the buyer last picked on a scan page, so
// the next scan page lists it first.
const lastAppCookie = "ionqr_app"

// scanView is what the scan page shows: the packet's title, merchant and
// number of products, and one button per buyer app.
type scanView struct {
	Title    string
	Merchant string
	Products int
	Apps     []scanApp
}

type scanApp struct {
	Name     string
	Host     string // the app's web address, shortened
	Logo     string // "" without a logo: the page shows Initial
	Initial  string
	Href     string // /p/{id}/open?app=..&scan=.., relative to /p/{id}
	LastUsed bool   // the buyer's last pick: listed first
}

// scanPage loads packet id's scan page. scanID ("" when the scan wasn't
// stored) rides along to the app; lastApp (the buyer's last pick, or "")
// is listed first.
func (h *Handler) scanPage(ctx context.Context, id, scanID, lastApp string) (scanView, error) {
	q := sqlc.New(h.pool)
	p, err := q.GetPacketByID(ctx, id)
	if err != nil {
		return scanView{}, err
	}
	items, err := q.ListPacketItems(ctx, id)
	if err != nil {
		return scanView{}, err
	}
	apps, err := q.ListScanPageApps(ctx)
	if err != nil {
		return scanView{}, err
	}

	v := scanView{Title: p.Title, Merchant: merchantName(p), Products: len(items)}
	for _, a := range apps {
		web := deref(a.WebBaseUrl)
		if _, err := openURL(web, id, ""); err != nil {
			continue // an address the page couldn't open
		}
		link := url.Values{"app": {a.ID}}
		if scanID != "" {
			link.Set("scan", scanID)
		}
		app := scanApp{
			Name:     a.Name,
			Host:     shortHost(web),
			Logo:     webImage(a.LogoUrl),
			Initial:  initial(a.Name),
			Href:     id + "/open?" + link.Encode(),
			LastUsed: a.ID == lastApp,
		}
		if app.LastUsed {
			v.Apps = append([]scanApp{app}, v.Apps...)
		} else {
			v.Apps = append(v.Apps, app)
		}
	}
	return v, nil
}

// merchantName is the packet's merchant as buyers know it.
func merchantName(p sqlc.Packet) string {
	if p.MerchantName != nil && *p.MerchantName != "" {
		return *p.MerchantName
	}
	return deref(p.MerchantProviderID)
}

// webImage keeps only http(s) picture addresses.
func webImage(s *string) string {
	if s == nil {
		return ""
	}
	u, err := url.Parse(*s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	return *s
}

// shortHost is web's host without "www.", such as shop.example.com.
func shortHost(web string) string {
	u, err := url.Parse(web)
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(u.Host, "www.")
}

// initial is name's first letter or digit, upper-cased.
func initial(name string) string {
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return string(unicode.ToUpper(r))
		}
	}
	if r, _ := utf8.DecodeRuneInString(name); r != utf8.RuneError {
		return string(r)
	}
	return "?"
}

// scanTemplate is the scan page, in the QRION identity: light, phone-first,
// in English with the key lines in Indonesian too, as on the other pages
// here.
var scanTemplate = template.Must(template.New("scan").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>{{.Title}} · QRION</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#F6F8FB;color:#0B1426;-webkit-text-size-adjust:100%}
main{max-width:480px;margin:0 auto;padding:24px 16px 40px}
.brand{margin:0 0 20px;font-size:22px;font-weight:900;letter-spacing:-.02em;line-height:1;color:#0D2746}
.brand span{color:#05C356}
.kicker{margin:0;font-size:14px;color:#4A5A74}
h1{margin:4px 0 4px;font-size:24px;line-height:1.25}
.count{margin:0;font-size:14px;color:#4A5A74}
h2{margin:28px 0 2px;font-size:17px}
.id{margin:0 0 12px;font-size:13px;color:#4A5A74}
ul{list-style:none;margin:0;padding:0}
.card{background:#fff;border:1px solid #E3E8F0;border-radius:16px;overflow:hidden}
.apps{display:grid;gap:10px}
.app{display:flex;align-items:center;gap:12px;min-height:72px;padding:14px;background:#fff;border:1px solid #E3E8F0;border-radius:16px;color:inherit;text-decoration:none}
.app:hover,.app:focus-visible{border-color:#006E36;outline:none}
.logo{width:44px;height:44px;flex:none;border-radius:12px;object-fit:cover}
.initial{display:grid;place-items:center;background:#E8F6EE;color:#00542A;font-size:18px;font-weight:700}
.who{min-width:0}
.name{display:block;font-weight:600}
.host{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:#4A5A74}
.last{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;background:#E8F6EE;color:#00542A;font-size:11px;font-weight:700;vertical-align:1px}
.go{margin-left:auto;padding-left:8px;font-size:14px;font-weight:700;color:#006E36;white-space:nowrap}
.empty{padding:20px;text-align:center;font-size:14px;color:#4A5A74}
.empty p{margin:4px 0}
footer{margin-top:32px;text-align:center;font-size:12px;color:#4A5A74}
.tagline{margin:0 0 4px;font-size:13px;font-weight:600;color:#12A150}
</style></head>
<body><main>
<p class="brand" aria-label="QRION">QR<span>ION</span></p>
{{with .Merchant}}<p class="kicker">{{.}}</p>{{end}}
<h1>{{.Title}}</h1>
<p class="count">{{.Products}} {{if eq .Products 1}}product{{else}}products{{end}}</p>
<h2>Choose an app to order</h2>
<p class="id" lang="id">Pilih aplikasi untuk memesan</p>
{{if .Apps}}<ul class="apps">
{{range .Apps}}<li><a class="app" href="{{.Href}}">{{if .Logo}}<img class="logo" src="{{.Logo}}" alt="" referrerpolicy="no-referrer">{{else}}<span class="logo initial" aria-hidden="true">{{.Initial}}</span>{{end}}<span class="who"><span class="name">{{.Name}}{{if .LastUsed}}<span class="last">Last used</span>{{end}}</span>{{with .Host}}<span class="host">{{.}}</span>{{end}}</span><span class="go">Open</span></a></li>
{{end}}</ul>{{else}}<div class="card empty"><p>No app can take orders for this QR code yet.</p><p lang="id">Belum ada aplikasi yang dapat menerima pesanan untuk kode QR ini.</p></div>{{end}}
<footer><p class="tagline" lang="id">Aplikasi Anda. Pilihan Anda.</p>Indonesia Open Network</footer>
</main></body></html>`))
