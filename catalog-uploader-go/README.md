# Catalog Uploader (Go)

A command-line tool written in Go to upload file-based catalogs (CSV format) directly to the Beckn Provider Platform (BPP).

## Features

- **CSV Parsing:** Parses pipe-delimited (`|`) CSV files.
- **Beckn Compliance:** Automatically maps rows (products) into the proper Beckn catalog format (resources, offers, etc.).
- **Smart Name Handling:** Intelligently combines `name_bahasa` and `name_english` without duplicating names if they are already present.

## Installation

You need Go installed on your system.

```bash
cd catalog-uploader-go
go build -o catalog-uploader
```

## Usage

```bash
./catalog-uploader \
  --file <path_to_csv> \
  --catalog-id <unique_catalog_id> \
  --catalog-name <human_readable_name> \
  --provider-id <unique_provider_id> \
  --provider-name <human_readable_provider_name>
```

### Flags

| Flag | Required? | Description | Example |
|------|-----------|-------------|---------|
| `--file` | Yes | Path to the pipe-delimited CSV file. | `products.csv` |
| `--catalog-id` | Yes | Unique identifier for the catalog. | `cat-001` |
| `--catalog-name` | Yes | Human-readable name for the catalog. | `My Catalog` |
| `--provider-id` | Yes | Unique identifier for the provider. | `prov-001` |
| `--provider-name` | Yes | Human-readable provider name. | `My Store` |
| `--catalog-short-desc` | No | Short description of the catalog. | `Weekly specials` |
| `--catalog-long-desc` | No | Detailed description of the catalog. | `Our best weekly specials...` |
| `--bpp-url` | No | Base URL of the BPP. Defaults to `http://localhost:8080`. | `http://localhost:8080` |
| `--dry-run` | No | Print the publish payload (JSON) instead of sending it. | |

## Example

```bash
./catalog-uploader \
  --file "indonesian-snacks.csv" \
  --catalog-id "cat-go-001" \
  --catalog-name "Go Test Catalog" \
  --provider-id "provider-go-001" \
  --provider-name "Go Test Provider"
```

This will read `indonesian-snacks.csv`, transform it, and push it to `http://localhost:8080/api/v1/catalog/publish`.

## Product variants (Release 2, ION-R2-TRD-0003)

A product sold in several versions (colours, sizes, storage, RAM) is a
*variant family*: one CSV row per version (SKU), each with its own
`resource_id`, `offer_id` and `price_idr`. Rows are tied together by these
optional columns:

| Column | Meaning | Example |
|--------|---------|---------|
| `variant_family_id` | The same id on every row of the family. Empty for a plain product. | `nusa-x1` |
| `is_default_variant` | `yes` on the one row buyers see first; `no` (or empty) on the others. | `yes` |
| `variant_color` | This row's colour. | `Black` |
| `variant_size` | This row's size. | `M` |
| `variant_storage` | This row's storage, number then unit. | `256 GB` |
| `variant_ram` | This row's RAM, number then unit. | `12 GB` |

Fill only the variant columns the family uses, on every row of the family.
The uploader sets `resourceStructure` (`VARIANT` for family rows, `PLAIN`
otherwise), `variantFamilyId`, `isDefaultVariant`, `variantGroups` and
`variantValues`, and copies each choice into the matching product attribute
(`physical.appearance.color`, `fashion.size`, `electronics.storage`,
`electronics.ram`) so the two always agree.

The BPP checks each family before publishing and refuses the catalog
(HTTP 400, msgid 1004, one line per problem) when a family has no default
or two defaults, rows with different variant columns, two rows with the same
combination, or a missing choice.

`phones-variants.csv` is an example: a phone in two colours and two
storage/RAM sizes (four SKUs, the black 128 GB one the default) plus a plain
phone case.

```bash
./catalog-uploader --file phones-variants.csv --catalog-id cat-phones-01 \
  --catalog-name "Phones" --provider-id provider-phones-01 --provider-name "Nusa Store"
```

## Promotions (Release 2, ION-R2-TRD-0008)

Optional columns turn a row's offer into a promotion offer (offerAttributes
`offerType` + `mechanics`). Buyers get it by ordering with that offer; the
seller app checks it at checkout and puts the discount in the quote.

| Column | Meaning | Example |
|---|---|---|
| `offer_type` | `VOUCHER` (coupon), `DISCOUNT` (basket discount) or `FREE_DELIVERY`. Empty for an ordinary offer. | `VOUCHER` |
| `coupon_code` | The coupon code (VOUCHER). | `HEMAT20` |
| `discount_type` | `PERCENT` (default) or `AMOUNT`. | `PERCENT` |
| `discount_value` | The percentage (at most 100) or the amount. | `20` |
| `discount_cap` | Most a PERCENT discount takes off. Optional; not allowed with AMOUNT. | `25000` |
| `min_basket` | Minimum basket. Optional for VOUCHER, required for DISCOUNT and FREE_DELIVERY. | `75000` |

The seller app refuses a catalog whose promotions break the TradeOffer schema
or ION-R2-TRD-0008.
