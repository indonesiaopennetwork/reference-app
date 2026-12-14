#!/bin/sh
# Runs automatically on every nginx container start via /docker-entrypoint.d/.
# Exposes runtime config to the browser as window.__env__ (see src/config.js).
cat > /usr/share/nginx/html/env-config.js <<EOT
window.__env__ = {
  BUYER_APP_URL: "${BUYER_APP_URL:-}",
  LANDING_PAGE_URL: "${LANDING_PAGE_URL:-}",
  ACCESS_MODE: "${ACCESS_MODE:-zitadel}"
};
EOT
