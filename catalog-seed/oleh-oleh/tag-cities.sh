#!/usr/bin/env bash
# Add the City and Province tags from cities.csv to the live OLEH-OLEH
# catalog, through the seller app's own API, then publish it once. Each
# product gets resourceAttributes.additionalAttributes entries
#   {"name": "City", "value": "Bali"}, {"name": "Province", "value": "Bali"}
# (replacing any City / Province already there; other attributes are kept).
# The Oleh-oleh console groups products by the City tag.
#
# Needs the OLEH-OLEH seller's login: in the seller app, signed in as that
# seller, run  localStorage.getItem('bpp.accessToken')  in the browser console
# (or copy the Authorization bearer from any /api/ call in the network tab).
#
# Usage:
#   SELLER_TOKEN=<token> bash tag-cities.sh [BPP_API] [CATALOG_ID]
#     BPP_API     default https://demo.ion.id/tsp/remiges/pn/api/v1
#     CATALOG_ID  default cat-oleh-oleh-nusantara-v2
#   DRY_RUN=1 prints the new attributes without changing anything.
set -euo pipefail

: "${SELLER_TOKEN:?set SELLER_TOKEN to the access token of the OLEH-OLEH seller}"
API="${1:-https://demo.ion.id/tsp/remiges/pn/api/v1}"
API="${API%/}"
CATALOG="${2:-cat-oleh-oleh-nusantara-v2}"
HERE="$(cd "$(dirname "$0")" && pwd)"
AUTH=(-H "Authorization: Bearer ${SELLER_TOKEN}")

# Replace any City / Province in additionalAttributes, keep the rest.
TAG_FILTER='.resourceAttributes = ((.resourceAttributes // {})
  | .additionalAttributes = (((.additionalAttributes // []) | map(select(.name != "City" and .name != "Province")))
      + [{name: "City", value: $city}, {name: "Province", value: $province}]))'

tail -n +2 "${HERE}/cities.csv" | while IFS=, read -r rid city province; do
  [ -n "$rid" ] || continue
  resource=$(curl -sS --fail-with-body "${AUTH[@]}" "${API}/catalogs/${CATALOG}/resources/${rid}" | jq '.resource')
  updated=$(jq --arg city "$city" --arg province "$province" "$TAG_FILTER" <<<"$resource")
  if [ -n "${DRY_RUN:-}" ]; then
    echo "$rid: $(jq -c '.resourceAttributes.additionalAttributes' <<<"$updated")"
    continue
  fi
  curl -sS --fail-with-body -X PUT "${AUTH[@]}" -H "Content-Type: application/json" \
    --data-binary "$updated" "${API}/catalogs/${CATALOG}/resources/${rid}" >/dev/null
  echo "tagged $rid: $city, $province"
done

if [ -z "${DRY_RUN:-}" ]; then
  curl -sS --fail-with-body -X POST "${AUTH[@]}" "${API}/catalogs/${CATALOG}/publish"
  echo
  echo "Published ${CATALOG}."
fi
