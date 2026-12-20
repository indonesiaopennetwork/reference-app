#!/usr/bin/env bash
# Builds and pushes every image the terraform/ module deploys to Artifact Registry.
#
# Usage:
#   PROJECT_ID=remiges-trade REGION=asia-southeast2 ./scripts/build-and-push.sh [tag]
#
# Run this AFTER the Artifact Registry repo exists (see terraform/README.md's
# bootstrap step) and BEFORE `terraform apply` for everything else.

set -euo pipefail

PROJECT_ID="${PROJECT_ID:?set PROJECT_ID}"
REGION="${REGION:-asia-southeast2}"
REPO="${REPO:-beckn-app}"
TAG="${1:-latest}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REGISTRY="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}"

gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet

build_and_push() {
  local name="$1" context="$2" dockerfile="${3:-Dockerfile}"
  echo "==> building ${name}"
  docker build -t "${REGISTRY}/${name}:${TAG}" -f "${context}/${dockerfile}" "${context}"
  docker push "${REGISTRY}/${name}:${TAG}"
}

build_and_push bap-application         "${ROOT}/bap-application"
build_and_push bap-application-migrate "${ROOT}/bap-application" Dockerfile.migrate
build_and_push bpp-application         "${ROOT}/bpp-application"
build_and_push bpp-application-migrate "${ROOT}/bpp-application" Dockerfile.migrate
# bap-frontend / bpp-frontend: no image -- built and uploaded to the
# frontends GCS bucket instead (task deploy-frontend-files).
build_and_push onix-bap                "${ROOT}/onix-bap"
build_and_push onix-bpp                "${ROOT}/onix-bpp"
build_and_push onix-catalog-publish    "${ROOT}/onix-catalog-publish"
build_and_push dedi-static-server      "${ROOT}/dedi-static-server"
build_and_push landing-page            "${ROOT}/landing-page"
build_and_push ion-landing-page        "${ROOT}/ion-landing-page" Dockerfile.cloud
build_and_push experience-sync         "${ROOT}/experience-sync"
build_and_push discovery-service       "${ROOT}/discovery-service"
build_and_push otel-collector          "${ROOT}/otel-collector"
build_and_push qr-service              "${ROOT}/ion-qr-code"
build_and_push qr-service-migrate      "${ROOT}/ion-qr-code" Dockerfile.migrate
# qr-service's ONIX adapter sidecar: built from the repo root, because it
# bakes in ion-qr-code/spec/ion-qr.yaml.
build_and_push onix-qr                 "${ROOT}" onix-qr/Dockerfile

echo "==> done — images pushed with tag '${TAG}' to ${REGISTRY}"
echo "    this only pushes images — it does NOT redeploy any already-running"
echo "    service (each has lifecycle { ignore_changes = [image] }). Use"
echo "    'task redeploy:<service>' or 'task redeploy:all' for that."
