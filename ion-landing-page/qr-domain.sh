#!/bin/sh
# Runs on every container start, before nginx's 20-envsubst-on-templates.sh
# (see Dockerfile.cloud). Sets up the QR domain (terraform var.qr_domain):
#   QR_DOMAIN       the host, e.g. qr.ion.id
#   QR_UPSTREAM     qr-service's run.app host, where /p/<id> is sent
#   QR_DOMAIN_LIVE  "1" once the domain works: /qr-console/ on this site
#                   then redirects to it
# With QR_DOMAIN or QR_UPSTREAM unset (terraform not applied yet) nothing is
# added and the server runs as before.
set -eu

REDIRECT=/etc/nginx/qr-console-redirect.conf
: > "$REDIRECT"

if [ -z "${QR_DOMAIN:-}" ] || [ -z "${QR_UPSTREAM:-}" ]; then
  echo "qr-domain: QR_DOMAIN or QR_UPSTREAM unset, no QR domain server"
  exit 0
fi

cp /etc/nginx/qr-templates/qr-domain.conf.template /etc/nginx/templates/qr-domain.conf.template
echo "qr-domain: serving ${QR_DOMAIN} (scan links to ${QR_UPSTREAM})"

if [ "${QR_DOMAIN_LIVE:-}" = "1" ]; then
  # Included in the /qr-console/ page locations of nginx.conf.template. Its
  # /qr-console/api/ keeps working for tabs opened before the switch.
  printf 'rewrite ^/qr-console/(.*)$ https://%s/$1 permanent;\n' "$QR_DOMAIN" > "$REDIRECT"
  echo "qr-domain: /qr-console/ redirects to https://${QR_DOMAIN}/"
fi
