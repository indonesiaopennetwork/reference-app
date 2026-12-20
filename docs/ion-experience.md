# ION Experience (demo.ion.id/experience)

A two-screen exhibition: a TV shows the story, a phone or tablet drives it.

| URL | Who opens it |
|---|---|
| `https://demo.ion.id/experience/display` | The TV / big screen |
| `https://demo.ion.id/experience/controller` | A phone or tablet. `/experience/` opens the same page |

## How the phone finds the right TV: rooms

Several screens can run at once, so each TV has a **room code**. The TV's QR
encodes `.../experience/controller?room=<code>`, so scanning it pairs the phone
with that TV with no typing. The code is also printed under the QR. A phone that
opens `/experience/` with no code shows a box to type it.

**Keeping the QR constant.** The TV remembers its code in the browser, so the
QR is the same each time that TV browser reopens the page. For the launch, pin
it: open `https://demo.ion.id/experience/display?room=launch`. The QR is then
always `.../controller?room=launch`, on any machine, so a printed copy works.

## Parts

- `ion-landing-page/experience/`: static pages and assets. Uploaded to the
  landing page's GCS bucket (folder `experience/`) by the deploy workflow.
- `ion-landing-page/nginx.conf.template`: serves the extensionless pages and
  forwards `/experience/api/` to the sync service.
- `experience-sync/`: small Python (stdlib) service holding one state per
  room, in memory. Cloud Run `experience-sync`, **fixed at one instance**.
- `terraform/cloud-run-experience-sync.tf`, plus `EXPERIENCE_UPSTREAM` on the
  ion-landing-page service.

## First deploy (order matters)

1. Push the `experience-sync` image (`task redeploy:experience-sync` once the
   service exists, or `scripts/build-and-push.sh`). Terraform needs the image to exist.
2. `terraform apply` (creates `experience-sync`, its invoker, and sets
   `EXPERIENCE_UPSTREAM` on ion-landing-page).
3. Upload the pages: the deploy workflow does it on merge, or
   `task deploy-ion-landing-page-files`.
4. Redeploy ion-landing-page so nginx loads the new template.

## Local

- docker compose: `http://localhost:3003/experience/display` and `.../controller`.
- Offline laptop (no internet needed, recommended fallback on launch day):
  `python experience-sync/server.py --static`, then open
  `http://localhost:8765/experience/display`. The TV's QR uses the laptop's
  LAN address; phones must be on the same Wi-Fi (no client isolation).

## Offers and choices on both sides

- Seller stories, step 3 (Publish): the seller picks a ready-made offer (three per
  business, or none) and the commission offered to whoever sells the products (3, 5, 8 or 10%,
  illustrative). The sellers do not choose Buyer Apps; the TV shows the catalogue, offer and
  commission reaching all four, under the usual "each Buyer App decides" disclaimer.
- Customer stories, step 3 (Discover): the customer chooses which shops are open to them
  and the phone list shows only those. The story's own shop must stay on to continue.
  The ION QR story is a curated list, so it has no shop choice.
- Customers see each shop's first ready-made offer as an *example offer*; the seller's
  choice in a separate story is not carried over. All offers are illustrative.

## Caveats

- A redeploy or restart of `experience-sync` resets every room (screens return
  to setup). Do not deploy it during a show.
- Several phones on one room: last tap wins.
