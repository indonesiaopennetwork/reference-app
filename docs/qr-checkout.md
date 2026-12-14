# QR packet checkout

A buyer scans a QR code and orders a ready-made basket from the nearest
merchant, with no login and no browsing. A packet has no location of its own:
the same printed QR works anywhere. The buyer page reads the phone's location,
merchants are searched within the packet's radius of it, and the order is
delivered there. The QR codes and their baskets ("packets") come from the
`qr-service` in the [ion-qr-code](https://github.com/indonesiaopennetwork/ion-qr-code)
repo. Everything after the scan is a normal Beckn order placed by this BAP.

It's part of the BAP, not a separate app. The checkout is a buyer journey: it
reuses the BAP's discover, select, init and confirm, its transactions and its
on_* webhooks. The BPP needs no changes. To a seller, a QR order is an ordinary
order.

## Built on Beckn

Every exchange between network participants goes over Beckn through the ONIX adapter:

| Exchange | Beckn |
|---|---|
| Finding merchants (resolve), and qr-service's coverage check before activating a packet | `discover` → `on_discover` through onix-bap (`QR_DISCOVER_METHOD=POST`, the default) |
| Quote | `select` → `on_select` |
| Checkout | `init` → `on_init` |
| Place order | `PAYMENT_MODE=doku`: DOKU Checkout, then `confirm` → `on_confirm` from DOKU's notification. `direct`: `confirm` at once with a mock payment (same as the shop) |
| Order page: check status, cancel, rate, get help | `status`, `cancel`, `rate`, `support` and their `on_*` answers |

qr-service has no Beckn identity: it asks the BAP (`POST /api/v1/qr/coverage`), which runs the discover. Calls inside the BAP (browser → BAP, BAP → its qr-service) are not Beckn exchanges. The demo sends no Beckn messages (the BAP plays the merchant). The console's simulator shows each order's Beckn messages (**Beckn messages** on a Live activity row).

## Flow

```
phone camera ──► qr-service GET /p/{id} ──302──► bap-frontend /?packet_id=…&scan_id=…
                 (records the scan)                │  browser location, or a pin the buyer places
                                                   ▼
bap-application /api/v1/qr ─ resolve ─► qr-service GET /api/v1/packets/{id}  (X-Service-Key)
                            │          discover around the buyer (S_DWITHIN packet radius)
                            │          → merchants selling any of the items: most items first, then nearest;
                            │          the scan location is stored as the delivery point
                            │          (the buyer picks a merchant, then which items and how many)
                            ├ quote ───► Beckn select of the chosen items → wait for on_select (the binding price)
                            ├ checkout ► Beckn init (name, phone, scan location + house/room/landmark) → on_init
                            └ place ───► Beckn confirm → on_confirm
```

| Step | Endpoint | Notes |
|---|---|---|
| Show packet | `GET /api/v1/qr/packets/:id` | Public view; the page shows it while resolve runs |
| Resolve | `POST /api/v1/qr/resolve` | Body includes the buyer's `lat`/`lon` (required) and `area_label` (the area name the page looked up). `FAST_CHECKOUT` (one merchant: straight to choosing items), `SELECT_MERCHANT` (ranked list) or `NO_MERCHANT` (with the reason). Each merchant's lines are priced for one unit. Returns the guest token |
| Quote | `POST /api/v1/qr/quote` | Body: `candidate_id` and `items` (`packet_item_id`, `quantity`): what the buyer chose. Their subtotal must reach the packet's minimum basket (`422 BELOW_MIN_BASKET`). Select + wait for on_select. An item the seller marks `CLOSED` gives `409 QUOTE_UNAVAILABLE` |
| Checkout | `POST /api/v1/qr/checkout` | Init + wait for on_init. Delivery goes to the scan location stored at resolve; the buyer only adds `unit_label` (house / room / landmark, required for delivery, `400 UNIT_REQUIRED`). The seller gets `"{unit_label}, {area}, GPS lat,lon"` as the street address. A different total gives `409 QUOTE_CHANGED`, which the buyer must accept |
| Place order | `POST /api/v1/qr/orders/:id/place` | Body `expected_amount` (the on_init total the buyer agreed to; else `409 QUOTE_CHANGED`). `PAYMENT_MODE=direct` (and demo orders): sends confirm. `PAYMENT_MODE=doku`: the order becomes `AWAITING_PAYMENT` and the answer has `payment_url` (DOKU's page); placing it again retries the payment. `502 PAYMENT_UNAVAILABLE` if DOKU can't be reached |
| Track | `GET /api/v1/qr/orders/:transaction_id` | State and the seller's fulfilment status |
| After the order | `POST /api/v1/qr/orders/:id/status`, `/cancel` (`reason_code`), `/rate` (`rating` 1–5, `feedback`), `/support` (`description`) | Beckn `status` / `cancel` / `rate` / `support`. Cancel follows the seller's cancellation policy (`409 CANCEL_NOT_ALLOWED`) |
| Beckn trail | `GET /api/v1/qr/orders/:id/beckn` | The order's logged Beckn messages (login required) |
| Basket product search (console) | `GET /api/v1/qr/products?q=` | Beckn discover across the network (the console sends no location: the radius only matters when a buyer scans; optional `lat`/`lon`/`radius_meters` narrow it); each result carries the item it becomes: that merchant's own product (`ION_SKU`, match_value = the resource id, display_name = the full product name). `bpp_id` + `provider_id` limit results to one merchant: once the first product is picked, the console searches only that merchant. Login required |
| Coverage for qr-service | `POST /api/v1/qr/coverage` | `X-Service-Key: QR_COVERAGE_KEY`; body: `items`. Beckn discover with no area + the same item matching as resolve: some merchant on the network must stock every item |
| Console | `/api/v1/qr/admin/packets/*`, `GET /api/v1/qr/packet-orders/:packet_id` | Login required; forwarded to qr-service's admin API |

Every call after resolve needs the `X-QR-Guest-Token` header, so only the phone
that scanned can move that checkout on. A logged-in buyer's orders are also
recorded against them and appear in the shop's order history.

The swag annotations on `internal/qrsvc/handler.go` hold the full contract
(`task docs:api`).

## Pages (bap-frontend)

| Path | What |
|---|---|
| `/?packet_id=…&scan_id=…` or `/qr/{packet_id}` | Buyer checkout, mobile-first, no login, English / Bahasa Indonesia. Browser only (no app). Uses the browser's location when it is shared and precise (within 150 m); a rougher fix (common on laptops and indoors) opens a map with the pin there for the buyer to adjust, and with no location at all (blocked, unavailable, or an `http://` page) the buyer places the pin (search or tap). That spot is both where shops are searched and where the order is delivered; checkout only adds house / room / landmark, so the delivery address can't differ from the searched area. **Change** next to the location moves the pin and searches again (until checkout is done). The confirmed spot and the checkout are kept for the tab (sessionStorage), so a reload or *Start over* doesn't ask again |
| `/qr-admin` | Packet console: create, edit, validate, pause, retire, delete (qr-service `DELETE /api/v1/packets/:id`; a live packet is paused first); QR PNG/SVG; printable A4 poster; each packet's orders, with where each buyer scanned (the delivery point, linked to the map), the merchant's distance and the house / room details. |
| `/qr-admin/{id}/simulate` | Scan simulator: the real buyer page in a phone frame, opened by direct link or through the QR redirect, with "New scan", live order activity and the QR to scan with a real phone. **Buyer location** places the simulated phone on a map (passed as `?at=lat,lon`, which the buyer page honours only inside the console's own frame); the QR-redirect mode uses the browser's real location. |
| | The console A view of the shop itself: the **QR Packets** button in the shop header switches to it without a reload, under the same header, login, cart and orders |

## Data (bap DB, migrations 017–019)

- `qr_candidates`: each merchant option resolve found, with the select items ready to send and, in `node`, the packet's rules and the buyer's scan location (the delivery point).
- `qr_orders`: one per checkout, keyed by the Beckn `transaction_id`. States: `QUOTED → INIT_SENT → AWAITING_CONFIRM → CONFIRM_SENT → CONFIRMED`, or `FAILED`. `lines` holds what the buyer chose.

## Matching rules

- Packets are merchant-specific. qr-service stores the merchant on the packet (`merchant`: `bpp_id`, `provider_id`, `name`; migration 005) and each item as that merchant's product: `ION_SKU` with the resource id, the full name, `image_url` and the `price` when picked. qr-service refuses other match types in a merchant packet. A scan runs one discover per item (by its name without a bracketed translation) and accepts only the packet merchant's resource with that id, so the buyer sees only that merchant (when it is within the radius). Coverage sends the merchant too, so activation checks that merchant stocks every item.
- A merchant packet's scan searches the whole network (no `S_DWITHIN`) and measures the merchant's distance itself. When nothing can be ordered, `reason` says why: `OUT_OF_RANGE` (the merchant is farther than `radius_meters`; `merchant_distance_meters` says how far, and the buyer page offers **Change location**) or `MERCHANT_UNAVAILABLE` (it doesn't have the items now). Older packets keep `NO_ELIGIBLE_MERCHANT`. A merchant whose catalog states no location counts as in range while `QR_ALLOW_UNLOCATED_MERCHANTS` is on (the default).
- The rules below apply to packets saved before that change; the console no longer creates them.
- `TEXT_QUERY`: every word of one of its names appears in the product's name or descriptions. Alternative names are separated by `|` (`indomie goreng|mie sedaap goreng`): any one matching is enough, and each name runs its own discover. Discover also matches provider names, but a packet item has to name the product itself.
- `GTIN`: the resource id or descriptor code is the barcode, or any string value in `resourceAttributes` equals it.
- `ION_SKU` without a merchant: the resource id, descriptor code or offer id.
- Each merchant uses its cheapest priced offer per item. Merchants must sit within the packet's radius of the buyer and sell at least one item; shops with more of the items rank first, and each shows the items it lacks. (Activation is stricter: some merchant on the network must stock every item.) The minimum basket applies to what the buyer chooses, at quote.
- Ranking: merchants with a location come first, then nearest, then cheapest.
- Prices are in IDR; offers in another currency are ignored.

## Configuration (bap-application)

| Env | Default (compose) | |
|---|---|---|
| `QR_SERVICE_URL` | `http://host.docker.internal:8088` | Empty turns the QR routes off (503 `QR_NOT_CONFIGURED`) |
| `QR_SERVICE_KEY` | `dev-service-key-bap-application-0001` | One of qr-service's `SERVICE_API_KEYS` |
| `QR_ADMIN_TOKEN` | `dev-admin-token` | Empty forwards the user's own login, which then needs qr-service's `ion_admin` role |
| `QR_ALLOW_UNLOCATED_MERCHANTS` | `true` | Lets merchants with no `availableAt` location serve, ranked last |
| `QR_DISCOVER_METHOD` | `POST` | `POST`: Beckn discover through onix-bap. `GET`: the direct, adapter-less shortcut (local testing only) |
| `QR_COVERAGE_KEY` | `dev-service-key-qr-service-0001` (compose) | qr-service's key for `/api/v1/qr/coverage` (its `COVERAGE_BAP_KEY`); empty turns the endpoint off |
| `QR_DEMO_ENABLED` | `true` (compose); off by default | Scan-simulator demo (`demo_scenario: SINGLE`, the only one): the BAP plays the packet's merchant itself ("<name> (demo)", at the prices stored on the packet's items), with no Beckn calls. Order states and live activity stay real; demo orders are tagged DEMO and never reach a seller. Keep it off in production |

## Run it locally

1. Start qr-service from the ion-qr-code repo: `task up` (port 8088). Its `TENANT_WEB_BASE_URL` default `http://localhost:3000` is this frontend, so a scan lands here.
2. Start this stack as usual. The compose defaults already point bap at qr-service.
3. Open <http://localhost:3000/qr-admin>, log in, create a packet whose items match products in discovery, then **Validate against discovery**.
4. Use **Simulate scan**, or scan the printed QR (for a phone, set qr-service's `PUBLIC_BASE_URL` / `TENANT_WEB_BASE_URL` to your PC's LAN IP).

## Not done yet

- **Payment.** Follows the BAP's `PAYMENT_MODE`, like the shop. `doku`: **Place order** opens DOKU Checkout; DOKU sends the buyer back to `/?packet_id=…&qr_payment=<transaction id>` (the QR page, not the shop), and the order is confirmed when DOKU's notification reports the payment (`internal/dokunotifysvc`). The order page shows waiting / failed (retry) / paid while it polls. `direct`: confirm goes out at once with a mock payment. Demo orders never pay.
- **Seller locations.** bpp-frontend's catalog publish sends no `availableAt` geo, so distances show as unknown and the radius can't exclude those merchants (see `QR_ALLOW_UNLOCATED_MERCHANTS`).
- **Self pickup** goes to the seller as a delivery whose address reads "Self pickup at …". The select message only offers the `DELIVERY` performance mode.
- **Timing.** Quote and checkout wait for on_select / on_init for up to 60s inside one request, which fits nginx's 90s proxy timeout only when the adapters are warm.
- `DISCOVER_METHOD=POST` uses the async discover through onix-bap, once per packet item (once per name for items with alternative names).
- **Map and area-name services.** The buyer page (area name at the scan location) and the simulator's location picker call public, key-less services straight from the browser: Photon reverse geocoding / search (`photon.komoot.io`, `bap-frontend/src/qr/geo.js`) and OpenStreetMap tiles (`tile.openstreetmap.org`, `LocationPicker.jsx`). Both are fair-use only; production traffic needs a paid or self-hosted provider.
- **Location trust.** The scan location comes from the buyer's browser. It keeps honest buyers' delivery address consistent with where merchants were searched, but a determined buyer can fake browser location (e.g. developer tools); the courier still goes to the GPS point in the address.
- **Location needs HTTPS.** Browsers only share location on `https://` pages (and `localhost`). On a plain-`http://` LAN address (phone testing) the page goes straight to the map pin.
