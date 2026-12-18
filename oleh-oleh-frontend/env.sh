#!/bin/sh
# Runs automatically on every nginx container start via /docker-entrypoint.d/.
# Exposes runtime config to the browser as window.__env__ (see src/config.js).
cat > /usr/share/nginx/html/env-config.js <<EOT
window.__env__ = {
  COLLECTION_MERCHANT: "${COLLECTION_MERCHANT:-}"
};
EOT
