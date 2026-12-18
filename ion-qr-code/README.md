# ion-qr-code — `qr-service`

ION hyperlocal QR packets: an admin defines a **packet** (a curated basket of items), prints its QR
code, and buyers who scan it land in the ION app or web app with the packet pre-loaded. A packet has
no location: the same QR can be scanned anywhere, and the buyer app looks for merchants within the
packet's `radius_meters` of the scanning phone and delivers there. This repo is the `qr-service` component of the
*ION QR Code Architecture & API Specification v3.2*.

**Scope.** `qr-service` owns packet definitions, QR images and scan telemetry only. It never prices
orders, holds Beckn state or handles payments. Resolve/checkout (`bap-application`), the BPP
changes and the frontend live elsewhere.

| | |
|---|---|
| Stack | Go 1.25, [alya](https://github.com/remiges-tech/alya) (gin), logharbour, pgx/v5, sqlc, tern |
| Ports | `8088` (console, scans, QR links) · `8089` (`onix-qr`, the network API's ONIX adapter, built from [`../onix-qr`](../onix-qr)) |
| Database | `qr_db` (`bap_tenants`, `packet`, `packet_item`, `packet_scan`, `order_report`) |
| Apps | One service for every app. The default app (`TENANT_ID`, the ION QR console) uses the admin API; seller and buyer apps use the [network API](#network-api-seller-and-buyer-apps) through their ONIX adapter |

## Quick start

```sh
task up            # Postgres :5442 + migrations + qr-service :8088 + onix-qr :8089 (docker compose)
task logs
```

`onix-qr` (reference-app's [`onix-qr`](../onix-qr) folder, next to onix-bap and onix-bpp) needs no
keys: its answers aren't signed, and the throwaway key it makes at start exists only because onix
won't start without a key manager.

The compose stack has no Zitadel, so admin calls use the dev token `dev-admin-token`, and
`REQUIRE_COVERAGE_FOR_ACTIVATION=false` lets packets activate without a coverage check (with a
warning). Use `postman/qr-service.postman_collection.json`, or curl:

```sh
ADMIN='Authorization: Bearer dev-admin-token'

# 1. Create (always DRAFT)
curl -s localhost:8088/api/v1/packets -H "$ADMIN" -H 'Content-Type: application/json' -d '{
  "data": {
    "title": "Kos Melati - Paket Malam",
    "radius_meters": 3000,
    "min_basket_value": 15000,
    "merchant": {"bpp_id": "pn.bpp.ion.remiges.tech", "provider_id": "smart-app", "name": "smart-app"},
    "items": [
      {"match_type": "ION_SKU", "match_value": "res-keripik-balado", "display_name": "Keripik Singkong Balado (Spicy Cassava Chips)",
       "image_url": "https://example.com/keripik.jpg", "price": 49950}
    ]
  }
}'
# A packet holds one merchant's products: with "merchant" set, every item is
# that merchant's product (ION_SKU = its Beckn resource id).
# -> data.packet.id e.g. "k8x2m9pq7r4w", data.packet.version 1, data.warnings [...]

# 2. Activate
curl -s localhost:8088/api/v1/packets/k8x2m9pq7r4w/validate -H "$ADMIN" -d '{"data":{"version":1}}'

# 3. QR image (encodes http://localhost:8088/p/k8x2m9pq7r4w)
curl -s localhost:8088/api/v1/packets/k8x2m9pq7r4w/qr.png -H "$ADMIN" -o packet.png

# 4. Scan it
curl -si localhost:8088/p/k8x2m9pq7r4w        # the scan page: one button per buyer app
curl -si "localhost:8088/p/k8x2m9pq7r4w/open?app=ion-ref-bap"   # 302 -> {web}/?packet_id=..

# 5. Another service reads the packet
curl -s localhost:8088/api/v1/packets/k8x2m9pq7r4w -H 'X-Service-Key: <service key from SERVICE_API_KEYS>'
```

Run on the host instead: `task db`, copy `cmd/server/.env.example` to `cmd/server/.env`, then `task run`.

**Secret scanning.** Run `task hooks:install` once per clone (or `git config core.hooksPath .githooks`).
The pre-commit hook then runs [gitleaks](https://github.com/gitleaks/gitleaks) on the staged changes and
blocks a commit that contains a secret; it uses a local `gitleaks` if installed, otherwise Docker. The
*Secret scan* GitHub workflow runs the same check on every push and pull request. Rules: `.gitleaks.toml`
(the default rules, plus an allowlist for the documented `dev-…` credentials). Keep real values in the
git-ignored `.env` files.

## API

JSON APIs use the alya envelope: requests are `{"data": {...}}`, responses
`{"status": "success"|"error", "data": ..., "messages": [{"msgid", "errcode", "field", "vals"}]}`.
Full contract: swag annotations on the handlers (`task docs:api` writes `docs/api/qr-service.yaml`).

| Method & path | Auth | Notes |
|---|---|---|
| `POST /api/v1/packets` | admin | Create as `DRAFT`; coverage preview → `warnings` (never fails on the coverage check) |
| `GET /api/v1/packets?status=&page=&limit=` | admin | Newest first, no items |
| `GET /api/v1/packets/:id` | `X-Service-Key` or admin | Packet + items, any status (callers check `ACTIVE`) |
| `PUT /api/v1/packets/:id` | admin | Full replace, `data.version` optimistic lock; coverage edits on `ACTIVE` → `DRAFT` |
| `POST /api/v1/packets/:id/validate` | admin | `DRAFT`/`PAUSED` → `ACTIVE` after the merchant coverage check |
| `POST /api/v1/packets/:id/pause` | admin | `ACTIVE` → `PAUSED` |
| `POST /api/v1/packets/:id/retire` | admin | → `RETIRED` (terminal) |
| `DELETE /api/v1/packets/:id?version=` | admin | Removes a non-`ACTIVE` packet with its items and scans (`ACTIVE` → 409 `PACKET_ACTIVE`, pause first) |
| `GET /api/v1/packets/:id/qr.png?size=&download=` | admin | Raw PNG, EC level H, 128–2048 px |
| `GET /api/v1/packets/:id/qr.svg?download=` | admin | Raw SVG |
| `GET /api/v1/orders?app_id=&packet_id=&status=&page=&limit=` | admin | QR orders reported by every buyer app, newest first |
| `GET /api/v1/apps` | admin | Every app (default, buyer, seller), with `on_scan_page` |
| `POST /api/v1/apps` | admin | Add an app by its network subscriber ID: `{id, name, web_url, logo_url}` |
| `PUT /api/v1/apps/:id` | admin | Set `name`, `web_url` (its QR page), `logo_url`, `active` (false blocks it); the default app is set by `TENANT_*` (409 `DEFAULT_APP`) |
| `POST /api/v1/scans` | public | Idempotent on `client_scan_key`; 201 new / 200 duplicate; bots ignored |
| `GET /p/:id` | public | Logs a `REDIRECT` scan and shows the **scan page**: title, merchant, one button per buyer app (active, with a web address), the last pick first; HTML for inactive |
| `GET /p/:id/open?app=&scan=` | public | The buyer's pick: noted on the scan, remembered in a cookie, 302 to `{web_url}?packet_id=&scan_id=` |
| `GET /.well-known/apple-app-site-association`, `/.well-known/assetlinks.json` | public | Raw JSON, 404 until configured |
| `GET /spec/ion-qr.yaml` | public | OpenAPI spec of the network API (ONIX adapters load it to validate `qr/*` messages) |
| `GET /health`, `GET /ready` | public | Liveness / DB readiness |

**Errors** (`errcode`): `PACKET_NOT_FOUND` 404 · `VERSION_CONFLICT`, `PACKET_RETIRED`,
`INVALID_STATUS_TRANSITION`, `PACKET_ACTIVE`, `PACKET_NOT_ACTIVE`, `SCAN_KEY_CONFLICT` 409 · `COVERAGE_INCOMPLETE` 422
(data = coverage report) · `COVERAGE_NOT_CONFIGURED`, `COVERAGE_UNAVAILABLE` 503 · `RATE_LIMITED` 429
(`Retry-After`) · `UNAUTHORIZED` 401 · `FORBIDDEN` 403 · validation 400 (`invalid_json`,
`invalid_request`, `missing`, `DUPLICATE_ITEM`, `INVALID_GTIN`, `INVALID_AMOUNT`).

### Packet lifecycle

```
create ─► DRAFT ──validate──► ACTIVE ──pause──► PAUSED ──validate──► ACTIVE
            │                   │  (edit location/radius/items/min basket ⇒ back to DRAFT)
            └──────── retire ───┴──────────────── retire ──► RETIRED (terminal)
```

## Network API (seller and buyer apps)

Apps call qr-service the way they call any other ION service: as signed Beckn messages through
their own ONIX adapter. They need no qr-service key. An app is known by its network identity
(subscriber ID + signing key in the DeDi registry):

```
seller app ─► its onix-bpp ──signed as bppId──► onix-qr /qr/seller ─┐
                                                 (DeDi key lookup,   ├─► qr-service :8099 (internal)
buyer app  ─► its onix-bap ──signed as bapId──►  signature, schema)  │   (checks the signer, runs
                                                 onix-qr /qr/buyer ──┘    the action)
```

- Each message is `{"context": {...}, "message": {...}}`, posted to `{caller}/qr/<action>` on the
  app's own adapter. A seller app's `context` names `bppId` and `bppUri`, a buyer app's `bapId` and
  `bapUri`; both need `version` `2.0.0`, `action`, `transactionId`, `messageId` and `timestamp`.
  The answer comes back in the same HTTP response, in the alya envelope, unsigned.
- Seller apps: `qr/create_packet`, `qr/update_packet`, `qr/publish_packet`, `qr/pause_packet`,
  `qr/retire_packet`, `qr/delete_packet`, `qr/get_packet` (own packets), `qr/list_packets`,
  `qr/get_qr_image`. Buyer apps: `qr/get_packet` (any packet). Full contract: [`spec/ion-qr.yaml`](spec/ion-qr.yaml); the partner guide is
  `qr-call-flow/ion-qr-network-api.openapi.yaml`.
- A seller app makes packets for its own merchants: `merchant.provider_id` and `name`, and items
  `{catalog_id, resource_id, name, image_url}` from its published catalog (stored as `ION_SKU`
  items with `catalog_id`). Prices are never stored; buyer apps get them live with `discover`.
  Create saves a DRAFT, publish makes it ACTIVE at once and update keeps the status: there is no
  coverage check on this path (the console's admin API keeps its own).
- Packets belong to the seller app that created them (`context.bppId`): only it can change them or
  get their QR image. Every buyer app can read every packet (any QR opens in any buyer app).
- An app appears in `bap_tenants` on its first signed message. An ION admin can block it by setting
  `is_active = false`; its messages are then refused with `APP_BLOCKED`.
- The service also accepts `qr/report_scan` and `qr/report_order` from buyer apps (orders show in
  `GET /api/v1/orders`). They are kept in the code but left out of the partner guide: buyer apps
  are not asked to call them.
- Each app's adapter routes its `qr/*` actions to onix-qr (`targetType: url`,
  `{onix-qr}/qr/seller` from onix-bpp, `{onix-qr}/qr/buyer` from onix-bap) and loads
  `/spec/ion-qr.yaml` as an auxiliary schema, the same way it loads `ion-additional.yaml`.
  reference-app's local config does both: bpp-application's "QR Packets" tab uses the seller path,
  and bap-application the buyer path when `QR_VIA_ADAPTER=true`.

`NETWORK_PORT` (8099 in compose, not published) turns the internal listener on. It must only be
reachable by onix-qr, because it trusts the adapter's signature check.

`ONIX_QR_URL` (compose: `http://onix-qr:8089`; Cloud Run: `http://localhost:8089`, the sidecar)
makes qr-service pass `/qr/seller/*` and `/qr/buyer/*` on its public port to onix-qr unchanged, so
apps' adapters reach onix-qr at qr-service's own address. Cloud Run publishes one port per
service; locally onix-qr's own `:8089` works too. Blank: no such paths.

Errors: `INVALID_CONTEXT` 400 · `UNAUTHORIZED`, `SIGNER_MISMATCH` 401 · `ACTION_NOT_ALLOWED`,
`MERCHANT_MISMATCH`, `APP_BLOCKED`, `NOT_PACKET_OWNER` 403, plus the packet errors above. A message the adapter rejects comes back
as a Beckn NACK (e.g. `SCH_FIELD_NOT_ALLOWED`).

## Security

- **Admin:** Zitadel JWT access token verified locally against Zitadel's JWKS (same approach as
  `bpp-application`), plus the `ADMIN_ROLE` (`ion_admin`) project role from
  `urn:zitadel:iam:org:project[:<id>]:roles`. Set `ZITADEL_PROJECT_ID` to require it in `aud` and
  ignore roles from other projects. `ADMIN_DEV_TOKEN` is refused when `APP_ENV=production`.
- **Service keys:** `SERVICE_API_KEYS=name:key,...`; keys are kept as SHA-256 digests and compared in
  constant time; ≥ 32 chars required in production. A key never unlocks admin routes.
- **Scans:** 2 KB body cap, 30 req/min/IP + 500 req/min/packet, bot/preview User-Agents ignored,
  client IP stored only as a daily-rotating-salt HMAC-SHA256 (`IP_HASH_SECRET`), nulled after 90 days.
  `/p/:id` stops *logging* above 60/min/IP but always redirects. Rate limits are per process
  (in memory): with N replicas the ceiling is N × limit.
- **Client IP:** only proxies in `TRUSTED_PROXIES` may set `X-Forwarded-For`.
- **Network API:** onix-qr verifies every message's signature against the sender's key in the DeDi
  registry; qr-service then requires the signer to equal `context.bapId` and refuses the default
  app's ID. Its listener (`NETWORK_PORT`) has no other auth, so keep it private to onix-qr.
- **Packet IDs:** 12 chars of CSPRNG `[a-z0-9]` (~62 bits), collision-retried.

## Merchant coverage

Before a packet goes `ACTIVE`, `/validate` checks that some merchant on the network stocks every
item (create/update run the same check as a best-effort preview, capped at 10 s). Packets have no
location, so this confirms the products exist at all; whether a merchant is near enough is decided
per scan, around the buyer's phone.

qr-service has no Beckn identity, so the buyer app does the check: qr-service sends the packet's
items to `COVERAGE_BAP_URL` (`POST /api/v1/qr/coverage` on reference-app's
bap-application, `X-Service-Key: COVERAGE_BAP_KEY`). The buyer app, a network participant, runs the
Beckn `discover` -> `on_discover` exchange through its ONIX adapter, applies the same matching as
its QR checkout, and returns the merchants that stock every item (`eligible_providers`) or the
items none can supply (`missing_items`). Activation and scanning therefore agree on which
merchants serve a packet. `COVERAGE_BAP_TIMEOUT` (75 s) bounds the check.

Without a configured or reachable buyer app, packets still save as `DRAFT` and `/validate`
returns `503 COVERAGE_NOT_CONFIGURED` / `COVERAGE_UNAVAILABLE` (or activates with a warning when
`REQUIRE_COVERAGE_FOR_ACTIVATION=false`). The buyer picks items and quantities, and the minimum
order is enforced, at checkout in the buyer app.

## Configuration

All env vars are documented in [`internal/config/config.go`](internal/config/config.go) and
[`cmd/server/.env.example`](cmd/server/.env.example).

## Development

```
cmd/server/            main: config, logharbour, pgxpool, tenant seed, routes, graceful shutdown
internal/server/       route wiring (alya service), health
internal/packetsvc/    packet CRUD + status transitions (handler / service / types / apidoc)
internal/scansvc/      POST /api/v1/scans + shared idempotent scan recorder
internal/netapi/       network API for seller and buyer apps (behind onix-qr, NETWORK_PORT)
internal/ordersvc/     order reports + GET /api/v1/orders
internal/redirectsvc/  GET /p/:id (scan page), /p/:id/open, /.well-known/* (raw gin)
internal/appsvc/       /api/v1/apps: the console's Apps page (scan page listing, blocking)
internal/qrimage/      PNG/SVG rendering + image endpoints (raw gin)
internal/coverage/     merchant coverage client (asks the buyer app)
internal/auth/         Zitadel admin JWT + X-Service-Key middleware
internal/apierr/       alya error envelope msgids/errcodes
internal/{idgen,botfilter,ratelimit,iphash,janitor}/
db/migrations/         tern migrations     db/queries/  sqlc queries     db/sqlc/  generated
spec/                  ion-qr.yaml, the network API spec (served at /spec/ion-qr.yaml)
```

```sh
task test          # unit tests
task vet           # go vet + gofmt
task sqlc          # regenerate db/sqlc (sqlc runs in Docker)
task migrate       # tern against PG* env / tern.conf defaults (localhost:5442)
task docs:api      # swagger yaml
```
