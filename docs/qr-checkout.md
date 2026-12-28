# QR packet checkout

A buyer scans a QR code and orders a merchant's hamper ("packet"), with no
login, no browsing and no location prompt. The page opens straight on the
hamper; the buyer sets quantities, chooses delivery to an address or pickup at
an airport collection center, and pays. The QR codes and their packets come
from the `qr-service` in the [ion-qr-code](https://github.com/indonesiaopennetwork/ion-qr-code)
repo. Everything after the scan is a normal Beckn order placed by this BAP.

It's part of the BAP, not a separate app. The checkout is a buyer journey: it
reuses the BAP's discover, select, init and confirm, its transactions and its
on_* webhooks. To a seller, a QR order is an ordinary order; the only BPP
addition is the postal-zone delivery fee (see [Delivery fee](#delivery-fee)).

## Built on Beckn

Every exchange between network participants goes over Beckn through the ONIX adapter:

| Exchange | Beckn |
|---|---|
| Finding the packet's merchant (resolve), and qr-service's coverage check before activating a packet | `discover` → `on_discover` through onix-bap (`QR_DISCOVER_METHOD=POST`, the default) |
| Quote, with the buyer's fulfillment choice | `select` (with `performance`: mode and postal code or collection center) → `on_select` |
| Checkout | `init` → `on_init` |
| Place order | `confirm` → `on_confirm`, with a mock settlement of the method the buyer chose on the page (no payment gateway) |
| Order page: check status, cancel, rate, get help | `status`, `cancel`, `rate`, `support` and their `on_*` answers |

qr-service has no Beckn identity: it asks the BAP (`POST /api/v1/qr/coverage`), which runs the discover. Calls inside the BAP (browser → BAP, BAP → its qr-service) are not Beckn exchanges. The demo sends no Beckn messages (the BAP plays the merchant). The console's simulator shows each order's Beckn messages (**Beckn messages** on a Live activity row).

## Flow

The buyer page has three steps: **Hamper → Fulfillment → Pay now**.

```
phone camera ──► qr-service GET /p/{id} (scan page, records the scan) ──Oleh-oleh──► ION QR app /order?packet_id={id}&scan_id=…
                                                   │
1 Hamper       packet GET /api/v1/qr/packets/{id} ─┤ shown at once: the packet's items, pictures and prices
               resolve (background, no location) ──┤ discover the packet's merchant → its live prices replace the packet's
               Continue ───────────────────────────┤ no request: straight to step 2
2 Fulfillment  Deliver (address + postal code)  or  Pick up (collection center)
               Continue to payment ─► quote ─────► Beckn select with the choice → on_select (delivery fee priced here)
                                   └► checkout ──► Beckn init (name, phone, address or center) → on_init
3 Pay now      review ─► payment screen (QRIS or VA) ─► Simulate payment ─► place ─► confirm → on_confirm
```

Nothing on the page waits on the network before step 2's **Continue to payment**. The packet and the page settings (with the collection centers) load first; resolve runs in the background while the buyer builds the hamper.

| Step | Endpoint | Notes |
|---|---|---|
| Page settings | `GET /api/v1/qr/settings` | The demo flag, and `pickup_points` (the collection centers) |
| Show packet | `GET /api/v1/qr/packets/:id` | Public view. A merchant packet's hamper is shown from it straight away |
| Resolve | `POST /api/v1/qr/resolve` | `lat`/`lon` are optional (both or neither, else `400 INVALID_LOCATION`). The buyer page sends none: a merchant packet's merchant is found wherever it is, with no radius check. With a location, merchants are searched within the packet's `radius_meters`. `FAST_CHECKOUT` (one merchant), `SELECT_MERCHANT` (ranked list, older packets) or `NO_MERCHANT` (with the reason). Returns the guest token |
| Quote | `POST /api/v1/qr/quote` | Body: `candidate_id`, `items` (`packet_item_id`, `quantity`) and `fulfillment`: `{mode: DELIVERY_TO_QR_NODE, postal_code}` or `{mode: SELF_PICKUP, pickup_point_id}`. The subtotal must reach the packet's minimum basket (`422 BELOW_MIN_BASKET`). Sends select with that performance and waits for on_select, which carries the delivery fee. `400 INVALID_POSTAL_CODE` / `PICKUP_POINT_REQUIRED` / `INVALID_FULFILLMENT_MODE`; an item the seller marks `CLOSED` gives `409 QUOTE_UNAVAILABLE` |
| Checkout | `POST /api/v1/qr/checkout` | Init + wait for on_init. Delivery: `unit_label` (the address, required, `400 UNIT_REQUIRED`) and a 5-digit `postal_code`. Pickup: `pickup_point_id`; the center's address goes to the seller as the delivery point. The choice must match the quote's (`409 FULFILLMENT_CHANGED`: quote again). A different total gives `409 QUOTE_CHANGED`, which the buyer must accept |
| Place order | `POST /api/v1/qr/orders/:id/place` | Body `expected_amount` (the on_init total the buyer agreed to; else `409 QUOTE_CHANGED`) and `payment_method`: `QRIS` (default) or `VIRTUAL_ACCOUNT_BCA` / `_BANK_MANDIRI` / `_BNI` / `_BRI` (`400 INVALID_PAYMENT_METHOD`). Never DOKU: confirm goes out at once with a mock payment of that method (stated as `QRIS` or `VIRTUAL_ACCOUNT` in the settlement), whatever `PAYMENT_MODE` is. Demo orders send no confirm |
| Track | `GET /api/v1/qr/orders/:transaction_id` | State and the seller's fulfilment status |
| After the order | `POST /api/v1/qr/orders/:id/status`, `/cancel` (`reason_code`), `/rate` (`rating` 1–5, `feedback`), `/support` (`description`) | Beckn `status` / `cancel` / `rate` / `support`. Cancel follows the seller's cancellation policy (`409 CANCEL_NOT_ALLOWED`) |
| Beckn trail | `GET /api/v1/qr/orders/:id/beckn` | The order's logged Beckn messages (login required) |
| Basket product search (console) | `GET /api/v1/qr/products?q=` | Beckn discover across the network (optional `lat`/`lon`/`radius_meters` narrow it); each result carries the item it becomes: that merchant's own product (`ION_SKU`, match_value = the resource id, display_name = the full product name). `bpp_id` + `provider_id` limit results to one merchant: once the first product is picked, the console searches only that merchant. Login required |
| Coverage for qr-service | `POST /api/v1/qr/coverage` | `X-Service-Key: QR_COVERAGE_KEY`; body: `items`. Beckn discover with no area + the same item matching as resolve: some merchant on the network must stock every item |
| Console | `/api/v1/qr/admin/packets/*`, `GET /api/v1/qr/packet-orders/:packet_id` | Login required; forwarded to qr-service's admin API |

Every call after resolve needs the `X-QR-Guest-Token` header, so only the phone
that scanned can move that checkout on. A logged-in buyer's orders are also
recorded against them and appear in the shop's order history.

The swag annotations on `internal/qrsvc/handler.go` hold the full contract
(`task docs:api`).

## Delivery fee

The fee is priced at quote, from the buyer's fulfillment choice:

- **Pick up:** no delivery fee. The select's performance mode is `SELF_PICKUP`, and the seller adds no delivery line.
- **Deliver:** the seller's base delivery fee (its offer's `deliveryFee`) plus a surcharge by how far apart the postal codes are. The seller (bpp-application `internal/selectsvc/deliveryzone.go`) compares the buyer's postal code with its own, by leading digits:

| Postal codes share | Surcharge | Example from 16424 (Depok) |
|---|---|---|
| All 5 digits | Rp 0 | 16424 |
| First 3 | Rp 5.000 | 16411 |
| First 2 | Rp 15.000 | 16912 |
| First 1 | Rp 30.000 | 12940 |
| None | Rp 50.000 | 80361 (Bali) |

The seller's own postal code is its published location's (`provider_locations.address_postal_code`), else the BPP's `DELIVERY_ORIGIN_POSTAL_CODE`. A select with no valid postal code (the shop's own checkout) adds no surcharge. Demo orders price the same zones in the BAP (`internal/qrsvc/deliveryzone.go`, from 16424). The surcharge amounts are placeholders.

## Pickup points

The collection centers are fixed in the BAP (`internal/qrsvc/pickup.go`) and reach the page through `GET /api/v1/qr/settings`:

| ID | Name | Where | Postal code | Hours |
|---|---|---|---|---|
| `BALI_DPS` | Bali Airport Collection Center | Ngurah Rai, Badung, Bali | 80361 | Daily 06:00–22:00 |
| `JAKARTA_CGK` | Jakarta Airport Collection Center | Soekarno–Hatta Terminal 3, Tangerang, Banten | 15126 | Daily 05:00–23:00 |

Addresses and hours are demo placeholders. Adding a center means adding an entry to that file.

## Pages

Oleh-oleh, ION QR's own no-login checkout, and the packet console are one
app, the **ION QR app** (oleh-oleh-frontend): <http://localhost:3005> locally,
qr.ion.id in the cloud. Oleh-oleh is not part of the reference buyer app
(bap-frontend); its orders still go over the network through this BAP.

- **Oleh-oleh** is the public page `/order?packet_id=…&scan_id=…`
  (`src/order/`): no login, no access key.
- **The console** is every other page. It has no login: it asks for the
  shared access key (the BAP's `QR_CONSOLE_KEY`, `dev-console-key` locally).
  It shows every app's packets; seller apps make theirs in their own app.

Both call the BAP's `/api/v1/qr/*` (the app's nginx forwards `/api/` to the
BAP).

A scan first opens qr-service's scan page (`/p/{id}`), which lists the buyer
apps on the console's **Apps** page and sends the buyer to the one they pick.
Locally it lists two:

- **Oleh-oleh** (qr-service's default app, `TENANT_WEB_BASE_URL`): the
  no-login checkout below, at `http://<LAN-IP>:3005/order`.
- **ION Reference BAP** (`cn.bpp.ion.remiges.tech`): the buyer app's own
  shop, with web address `http://<LAN-IP>:3000/packet`. It shows the packet's
  products as a guest; the login comes at checkout. Add it on the Apps page
  if it isn't listed.

`scripts/lan-login.ps1` (run it again when the PC's Wi-Fi IP changes) points
both at the PC's LAN IP and lets a phone log in too: see
[Phone on the same Wi-Fi](#phone-on-the-same-wi-fi).

| Path | What |
|---|---|
| ION QR app `/order?packet_id=…&scan_id=…` | Oleh-oleh's checkout (`oleh-oleh-frontend/src/order/QrBuyer.jsx`), mobile-first, light theme, no login, English / Bahasa Indonesia. Browser only (no app), and it never asks for the phone's location. **Hamper**: each product with Add, then a − / + quantity, and a floating bar with the total and **Continue** (a note shows how much more the minimum basket needs). **Fulfillment**: Deliver (address and postal code) or Pick up (a collection center), plus name and WhatsApp / phone. **Pay now**: the hamper, the fee (or "Pickup: Free"), the total and one button. Then the order page. The checkout is kept for the tab (sessionStorage), so a reload resumes it |
| ION QR app `/packets` | Packet console: create, edit, validate, pause, retire, delete (qr-service `DELETE /api/v1/packets/:id`; a live packet is paused first); QR PNG/SVG; printable A4 poster; each packet's orders, with the delivery address or collection center. |
| ION QR app `/simulator`, `/simulator/{id}` | Scan simulator: pick a packet from the list, then the real Oleh-oleh page (`/order`) in a phone frame. Choose who sells (the real network, or the demo merchant) and how the phone opens it (direct link, or through the QR redirect). "New scan" reloads the frame with a new `sim=`, and the buyer page starts a fresh checkout. Below: live order activity (with each order's Beckn messages) and the QR to scan with a real phone. |
| bap-frontend `/qr-admin`, `/?packet_id=…`, `/qr/{packet_id}` | Old addresses: forward to the ION QR app (its console, or Oleh-oleh's `/order`). |
| bap-frontend `/packet?packet_id=…&scan_id=…` | The reference buyer app's QR page (`src/App.jsx`, its usual dark shop). No login needed to look: it loads the packet, finds its products with one discover by resource id (`GET /api/v1/discover?resource_id=…&resource_id=…`, sent as a JSONPath `intent.filters`) and opens on the cart, with every product once; the buyer changes quantities or removes items there. Checkout asks for the login: the landing page gets `next=buyer`, the packet and the cart (`cart=<resource id>:<qty>,…`), and sends the buyer back to this page, where the cart is filled again with live prices and checkout carries on (Beckn select). Orders placed here are ordinary buyer-app orders; they are not yet reported to qr-service. |

## Data (bap DB, migrations 019–022)

- `qr_candidates`: each merchant option resolve found, with the select items ready to send and, in `node`, the packet's rules (and the scan location, when one was sent).
- `qr_orders`: one per checkout, keyed by the Beckn `transaction_id`. States: `QUOTED → INIT_SENT → AWAITING_CONFIRM → CONFIRM_SENT → CONFIRMED`, or `FAILED`. `lines` holds what the buyer chose; `quoted_fulfillment` (migration 022) the choice the quote was priced for, which checkout must match.

## Matching rules

- Packets are merchant-specific. qr-service stores the merchant on the packet (`merchant`: `bpp_id`, `provider_id`, `name`; migration 005) and each item as that merchant's product: `ION_SKU` with the resource id, the full name, `image_url` and the `price` when picked. qr-service refuses other match types in a merchant packet. A scan runs one discover per item (by its name without a bracketed translation) and accepts only the packet merchant's resource with that id. Coverage sends the merchant too, so activation checks that merchant stocks every item.
- A merchant packet's scan searches the whole network (no `S_DWITHIN`). With no buyer location (the buyer page) the radius doesn't apply. With one, the merchant must be within `radius_meters` (`OUT_OF_RANGE`, with `merchant_distance_meters`). `MERCHANT_UNAVAILABLE`: it doesn't have the items now. Older packets keep `NO_ELIGIBLE_MERCHANT`. A merchant whose catalog states no location counts as in range while `QR_ALLOW_UNLOCATED_MERCHANTS` is on (the default).
- The rules below apply to packets saved before merchant packets; the console no longer creates them. Such a packet shows "Finding a merchant…" until resolve answers, since the buyer has to pick a shop first.
- `TEXT_QUERY`: every word of one of its names appears in the product's name or descriptions. Alternative names are separated by `|` (`indomie goreng|mie sedaap goreng`): any one matching is enough, and each name runs its own discover. Discover also matches provider names, but a packet item has to name the product itself.
- `GTIN`: the resource id or descriptor code is the barcode, or any string value in `resourceAttributes` equals it.
- `ION_SKU` without a merchant: the resource id, descriptor code or offer id.
- Each merchant uses its cheapest priced offer per item. Shops with more of the items rank first, and each shows the items it lacks. (Activation is stricter: some merchant on the network must stock every item.) The minimum basket applies to what the buyer chooses, at quote.
- Ranking: merchants with a location come first, then nearest, then cheapest.
- Prices are in IDR; offers in another currency are ignored.

## Configuration

bap-application:

| Env | Default (compose) | |
|---|---|---|
| `QR_SERVICE_URL` | `http://host.docker.internal:8088` | Empty turns the QR routes off (503 `QR_NOT_CONFIGURED`) |
| `QR_SERVICE_KEY` | `dev-service-key-bap-application-0001` | One of qr-service's `SERVICE_API_KEYS` |
| `QR_ADMIN_TOKEN` | `dev-admin-token` | Empty forwards the user's own login, which then needs qr-service's `ion_admin` role |
| `QR_ALLOW_UNLOCATED_MERCHANTS` | `true` | Lets merchants with no `availableAt` location serve, ranked last |
| `QR_DISCOVER_METHOD` | `POST` | `POST`: Beckn discover through onix-bap. `GET`: the direct, adapter-less shortcut (local testing only) |
| `QR_COVERAGE_KEY` | `dev-service-key-qr-service-0001` (compose) | qr-service's key for `/api/v1/qr/coverage` (its `COVERAGE_BAP_KEY`); empty turns the endpoint off |
| `QR_DEMO_ENABLED` | `true` (compose); off by default | Scan-simulator demo (`demo_scenario: SINGLE`, the only one): the BAP plays the packet's merchant itself ("<name> (demo)", at the prices stored on the packet's items, with the same delivery zones), with no Beckn calls. Order states and live activity stay real; demo orders are tagged DEMO and never reach a seller. Keep it off in production |

bpp-application:

| Env | Default (compose) | |
|---|---|---|
| `DELIVERY_ORIGIN_POSTAL_CODE` | `16424` | The postal code delivery zones are measured from when a merchant has published no location. Empty: such a merchant charges only its base delivery fee |
| `DELIVERY_COVERAGE` | `NATIONAL` | How far from its postal code a seller delivers, when its `providers.delivery_coverage` is NULL: `AREA` (same postal code), `CITY` (first 3 digits), `PROVINCE` (first 2), `REGION` (first digit) or `NATIONAL`. An init outside it gets `on_init` with error `BIZ_FULFILLMENT_UNAVAILABLE`, and the checkout fails with 409 `SELLER_ERROR` |
| `ASYNC_ERROR_INCLUDE_MESSAGE` | `true` | Keep `message.contract` next to `error` in that `on_init`: ONIX up to 1.9.x rejects a callback without `message`. Set `false` once the adapters require exactly one of `message` or `error` |

## Run it locally

1. Start qr-service from the ion-qr-code repo: `task up` (port 8088). Its `TENANT_WEB_BASE_URL` default `http://localhost:3005/order` is Oleh-oleh in the ION QR app.
2. Start this stack as usual. The compose defaults already point bap at qr-service.
3. Open the ION QR console (<http://localhost:3005>), enter the access key `dev-console-key`, create a packet whose items match products in discovery, then **Validate against discovery**.
4. Use the **Scan simulator**, or scan the printed QR with a phone (see below).

### Phone on the same Wi-Fi

```
powershell -ExecutionPolicy Bypass -File scripts\lan-login.ps1
```

Run it once, and again whenever the PC's Wi-Fi IP changes. It is for this PC
only (`.env` is not committed), and does four things:

- **.env:** sets `COMPOSE_PROFILES=lan` and `LAN_LOGIN_PORT=8091`.
- **Proxy:** starts `zitadel-lan` on port 8091 (`config/zitadel-lan.nginx.conf`).
  Zitadel answers only as `localhost:8090`, and the BAP accepts only logins
  issued there; the proxy calls Zitadel under that name for the phone.
- **Login return address:** registers `http://<LAN-IP>:3002/callback` on the
  landing page's Zitadel app.
- **QR side:** runs `ion-qr-code/scripts/phone-ip.ps1`, which points the QR
  codes, Oleh-oleh and the scan page's apps at the LAN IP.

With `LAN_LOGIN_PORT` set, the buyer app and the landing page opened on the
LAN address send the phone to the login pages on that same address. With it
empty (the default), nothing changes. On the PC, `localhost` works as before.
The seller app's login is not covered: only the buyer's checkout login is.

## Not done yet

- **Payment is simulated.** The QR page has its own payment screen: a QRIS code (a picture that encodes nothing) or a bank virtual account number (BCA, Mandiri, BNI, BRI; made up from the transaction id), each valid 15 minutes, and a **Simulate payment** button that places the order. No gateway is called and no money moves, even with `PAYMENT_MODE=doku` (the shop still uses DOKU). A real QRIS / VA integration would replace that button with the gateway's notification.
- **Seller locations.** bpp-frontend's catalog publish sends no `availableAt` geo or postal code, so delivery zones fall back to `DELIVERY_ORIGIN_POSTAL_CODE` for every such merchant.
- **Delivery zones are coarse.** They compare postal-code digits, not road distance; the address is text with no coordinates, so a courier service that needs a map point won't get one.
- **Self pickup** reaches the seller as an order whose delivery point is the collection center's address. How the hamper gets to the center is not modelled.
- **Pickup points** are fixed in code, not managed per packet or merchant.
- **Timing.** Quote and checkout wait for on_select / on_init for up to 60s inside one request, which fits nginx's 90s proxy timeout only when the adapters are warm. Both run when the buyer presses **Continue to payment**.
- `DISCOVER_METHOD=POST` uses the async discover through onix-bap, once per packet item (once per name for items with alternative names).
