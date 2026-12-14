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
| Port | `8088` |
| Database | `qr_db` (`bap_tenants`, `packet`, `packet_item`, `packet_scan`) |
| Tenancy | Phase 0 single tenant (`TENANT_ID`, seeded at startup) |

## Quick start

```sh
task up            # Postgres :5442 + migrations + qr-service :8088 (docker compose)
task logs
```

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
curl -si localhost:8088/p/k8x2m9pq7r4w        # 302 -> {web}/?packet_id=..&scan_id=..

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
| `POST /api/v1/scans` | public | Idempotent on `client_scan_key`; 201 new / 200 duplicate; bots ignored |
| `GET /p/:id` | public | Logs `REDIRECT` scan, 302 to `{web_base_url}/?packet_id=&scan_id=`; HTML for inactive |
| `GET /.well-known/apple-app-site-association`, `/.well-known/assetlinks.json` | public | Raw JSON, 404 until configured |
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
internal/redirectsvc/  GET /p/:id, /.well-known/* (raw gin)
internal/qrimage/      PNG/SVG rendering + image endpoints (raw gin)
internal/coverage/     merchant coverage client (asks the buyer app)
internal/auth/         Zitadel admin JWT + X-Service-Key middleware
internal/apierr/       alya error envelope msgids/errcodes
internal/{idgen,botfilter,ratelimit,iphash,janitor}/
db/migrations/         tern migrations     db/queries/  sqlc queries     db/sqlc/  generated
```

```sh
task test          # unit tests
task vet           # go vet + gofmt
task sqlc          # regenerate db/sqlc (sqlc runs in Docker)
task migrate       # tern against PG* env / tern.conf defaults (localhost:5442)
task docs:api      # swagger yaml
```
