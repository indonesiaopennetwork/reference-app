# OLEH-OLEH catalog

The OLEH-OLEH merchant (`provider-oleh-oleh`, catalog
`cat-oleh-oleh-nusantara-v2` on `pn.bpp.ion.remiges.tech`): 19 oleh-oleh from
six cities, each tagged with its city and province. The Oleh-oleh console's
"New packet" page groups products by the City tag (city chips over a product
grid).

| File | What |
|---|---|
| `cities.csv` | Product id → city, province. The source of the tags. |
| `oleh-oleh-catalog.json` | The full catalog (products, offers, prices, photos) as published, with the tags added, in the BPP provider-publish shape. |
| `tag-cities.sh` | Adds the tags to the **live** catalog through the seller app's API, then publishes. |
| `publish-oleh-oleh.sh` | Seeds `oleh-oleh-catalog.json` into a **local / dev** BPP. |

## The City tag

Each product carries two seller-defined attributes, the ION trade schema's
place for attributes it has no field for (the seller app's "Additional
attributes"):

```json
"resourceAttributes": {
  "additionalAttributes": [
    { "name": "City", "value": "Bali" },
    { "name": "Province", "value": "Bali" }
  ]
}
```

bap's product search returns the City as `city`. Products without it are
grouped by the city named in their name or description ("khas Bali").

| City | Province | Products |
|---|---|---|
| Bali | Bali | 9 |
| Jogja | DI Yogyakarta | 3 |
| Medan | Sumatera Utara | 3 |
| Palembang | Sumatera Selatan | 2 |
| Bandung | Jawa Barat | 1 |
| Lampung | Lampung | 1 |

## Tag the live catalog

Needs the OLEH-OLEH seller's login. In the seller app, signed in as that
seller, run `localStorage.getItem('bpp.accessToken')` in the browser console.

```bash
cd catalog-seed/oleh-oleh
DRY_RUN=1 SELLER_TOKEN=<token> bash tag-cities.sh   # show the new tags, change nothing
SELLER_TOKEN=<token> bash tag-cities.sh             # tag all 19 products, then publish
```

Other attributes on a product are kept; an existing City / Province is
replaced. To add a product or a city: add a row to `cities.csv`, then run the
script again.

## Seed a local BPP

```bash
bash publish-oleh-oleh.sh http://localhost:8080
```

This replaces the catalog's products and offers wholesale. Don't point it at
the live BPP: that catalog is managed in the seller app.
