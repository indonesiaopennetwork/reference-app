#!/usr/bin/env bash
# Seed the OLEH-OLEH catalog (oleh-oleh-catalog.json) into a BPP through its
# provider publish API, which saves it and forwards it to the CDS. For a
# local or dev BPP: it replaces the catalog's products and offers wholesale.
#
# Not for the live OLEH-OLEH seller: that catalog is managed in the seller
# app, which keeps its own versioned files. Use tag-cities.sh there.
#
# Usage: bash publish-oleh-oleh.sh [BPP_URL]     (default http://localhost:8080)
set -euo pipefail

BPP_URL="${1:-http://localhost:8080}"
HERE="$(cd "$(dirname "$0")" && pwd)"

curl -sS --fail-with-body -X POST "${BPP_URL%/}/api/v1/catalog/publish" \
  -H "Content-Type: application/json" \
  --data-binary "@${HERE}/oleh-oleh-catalog.json"
echo
