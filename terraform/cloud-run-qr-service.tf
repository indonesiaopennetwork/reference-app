# qr-service (ion-qr-code/): QR packet definitions, QR images and scan
# telemetry. Port 8088, its own database qr_db on the shared Cloud SQL
# instance (sql.tf), reached through a cloudsql-proxy sidecar exactly like
# bap. Schema comes from the migrate-qr job (cloud-run-jobs.tf) -- run it
# before this service's first revision, or startup (tenant seeding) fails.
#
# Who calls whom:
#   phone camera  -> GET /p/{id} (public)  -> the scan page, listing the buyer
#                    apps; GET /p/{id}/open -> 302 to the picked app's QR page
#                    (Oleh-oleh, the default app: the ION QR app's /order)
#   seller and buyer apps' ONIX adapters
#                 -> POST /qr/seller/*, /qr/buyer/* (signed qr/* messages)
#                    -> the onix-qr sidecar below (ONIX_QR_URL), which checks
#                    each signature against DeDi and forwards the message to
#                    qr-service's network API on localhost:8099 (NETWORK_PORT;
#                    Cloud Run publishes only 8088, so only onix-qr reaches it)
#   bap           -> GET /api/v1/packets/{id} (X-Service-Key, QR_SERVICE_KEY)
#   bap /qr-admin -> admin APIs. Depends on var.qr_app_env:
#                    staging    -> bap sends the shared qr-admin-token, which
#                                  qr-service accepts as ADMIN_DEV_TOKEN, so any
#                                  logged-in bap user can manage packets
#                    production -> bap forwards the user's own Zitadel token,
#                                  which needs the qr_admin_role project role
#   qr-service    -> bap POST /api/v1/qr/coverage (X-Service-Key, qr-coverage-key)
#
# No dependency cycle with bap: bap references this service's .uri
# (QR_SERVICE_URL), but this service reaches bap through var.bap_domain
# (dedi-static's nginx hub sends every non-/bap/receiver/ path to bap), never
# through google_cloud_run_v2_service.bap. Likewise PUBLIC_BASE_URL can't be
# this resource's own .uri (self-reference), so it's built from Cloud Run's
# deterministic URL format instead.

locals {
  qr_staging         = var.qr_app_env == "staging"
  qr_service_name    = "qr-service"
  qr_service_run_url = "https://${local.qr_service_name}-${data.google_project.this.number}.${var.region}.run.app"
  # The QR domain serves the console and the scan links only once it works
  # (var.qr_domain_live); until then QR images keep the run.app URL.
  qr_domain_live = var.qr_domain != "" && var.qr_domain_live
  # What QR images encode -- see the comment on var.qr_domain.
  qr_public_base_url = local.qr_domain_live ? "https://${var.qr_domain}" : local.qr_service_run_url
  # The ION QR app (oleh-oleh-frontend): the access-key console at its root
  # and Oleh-oleh, the no-login QR checkout, at order. Served by
  # ion-landing-page at /qr-console/, or at the QR domain's root once live.
  qr_console_url = local.qr_domain_live ? "https://${var.qr_domain}/" : "https://${var.ion_landing_page_domain}/qr-console/"
}

resource "google_cloud_run_v2_service" "qr_service" {
  name                = local.qr_service_name
  project             = var.project_id
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false
  # Secret VERSION resources listed explicitly (not just implied by the env
  # blocks, which reference the secret CONTAINERS) so a targeted apply can't
  # create a revision before the secrets have values -- same pattern as bap.
  depends_on = [
    google_project_service.apis,
    google_compute_subnetwork_iam_member.network_user,
    google_secret_manager_secret_iam_member.accessor,
    google_sql_database_instance.postgres,
    google_sql_database.qr,
    google_secret_manager_secret_version.postgres_password,
    google_secret_manager_secret_version.qr_ip_hash_secret,
    google_secret_manager_secret_version.qr_service_api_keys,
    google_secret_manager_secret_version.qr_coverage_key,
    google_secret_manager_secret_version.qr_admin_token,
    google_redis_instance.redis,
  ]

  template {
    service_account = google_service_account.cloud_run_sa.email

    scaling {
      # 0: scale to zero when idle (see cloud-run-bap.tf). The in-process
      # janitor (IP-hash purge, 90-day retention) only runs while an
      # instance is up; that's fine, the purge is idempotent.
      min_instance_count = 0
      max_instance_count = 3
    }

    vpc_access {
      network_interfaces {
        network    = google_compute_network.vpc.id
        subnetwork = google_compute_subnetwork.subnet.id
      }
      egress = "PRIVATE_RANGES_ONLY"
    }

    containers {
      name  = "qr-service"
      image = local.images.qr_service

      depends_on = ["cloudsql-proxy"]

      ports {
        container_port = 8088
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle = true # request-based billing
      }

      env {
        name  = "APP_PORT"
        value = "8088"
      }
      env {
        # The network API: only the onix-qr sidecar calls it, over localhost.
        name  = "NETWORK_PORT"
        value = "8099"
      }
      env {
        # /qr/seller/* and /qr/buyer/* on 8088 go on to the onix-qr sidecar.
        name  = "ONIX_QR_URL"
        value = "http://localhost:8089"
      }
      env {
        # var.qr_app_env. production: requires ZITADEL_ISSUER, refuses
        # ADMIN_DEV_TOKEN, enforces 32+ char secrets. staging (anything but
        # "production"): allows ADMIN_DEV_TOKEN below.
        name  = "APP_ENV"
        value = var.qr_app_env
      }
      env {
        name  = "LOG_LEVEL"
        value = "info"
      }

      # --- Database (cloudsql-proxy sidecar on localhost) ---
      env {
        name  = "DB_HOST"
        value = "127.0.0.1"
      }
      env {
        name  = "DB_PORT"
        value = "5432"
      }
      env {
        name  = "DB_NAME"
        value = var.db_name_qr
      }
      env {
        name  = "DB_USER"
        value = var.db_user
      }
      env {
        name = "DB_PASSWORD"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["postgres-password"].secret_id
            version = "latest"
          }
        }
      }
      env {
        # The proxy itself encrypts the hop to Cloud SQL.
        name  = "DB_SSLMODE"
        value = "disable"
      }

      # --- The default app, seeded at startup: Oleh-oleh, ION QR's own
      # checkout. Other buyer apps are listed on the scan page from the
      # console's Apps page. ---
      env {
        name  = "TENANT_ID"
        value = "ion-ref-bap"
      }
      env {
        name  = "TENANT_NAME"
        value = "Oleh-oleh"
      }
      env {
        name  = "TENANT_APP_SCHEME_URL"
        value = "ion://"
      }
      env {
        # The scan page's "Oleh-oleh" button opens
        # {this}?packet_id=..&scan_id=..: the ION QR app's /order page,
        # served by ion-landing-page (gcs-frontends.tf). Also the default
        # CORS origin for POST /api/v1/scans.
        name  = "TENANT_WEB_BASE_URL"
        value = "${local.qr_console_url}order"
      }
      env {
        name  = "PUBLIC_BASE_URL"
        value = local.qr_public_base_url
      }
      dynamic "env" {
        # Skip the scan page: every scan goes straight to this app.
        for_each = var.qr_direct_app_id != "" ? [1] : []
        content {
          name  = "DIRECT_APP_ID"
          value = var.qr_direct_app_id
        }
      }

      # --- Admin auth (Zitadel) ---
      env {
        name  = "ZITADEL_ISSUER"
        value = "https://${var.zitadel_domain}"
      }
      env {
        name  = "ZITADEL_PROJECT_ID"
        value = var.qr_zitadel_project_id
      }
      env {
        name  = "ADMIN_ROLE"
        value = var.qr_admin_role
      }
      # Staging only: production refuses to start with ADMIN_DEV_TOKEN set.
      # ZITADEL_ISSUER above stays set in both modes (the token is checked
      # first), so switching to production is just qr_app_env.
      dynamic "env" {
        for_each = local.qr_staging ? [1] : []
        content {
          name = "ADMIN_DEV_TOKEN"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.this["qr-admin-token"].secret_id
              version = "latest"
            }
          }
        }
      }

      # --- Service-to-service keys ---
      env {
        # "bap-application:<key>"; bap sends the bare key as QR_SERVICE_KEY.
        name = "SERVICE_API_KEYS"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["qr-service-api-keys"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "IP_HASH_SECRET"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["qr-ip-hash-secret"].secret_id
            version = "latest"
          }
        }
      }

      # --- Merchant coverage check, answered by bap ---
      env {
        name  = "COVERAGE_BAP_URL"
        value = "https://${var.bap_domain}/api/v1/qr/coverage"
      }
      env {
        # Must equal bap's QR_COVERAGE_KEY -- same secret.
        name = "COVERAGE_BAP_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["qr-coverage-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "COVERAGE_BAP_TIMEOUT"
        value = "75s"
      }
      env {
        name  = "REQUIRE_COVERAGE_FOR_ACTIVATION"
        value = tostring(var.qr_require_coverage)
      }

      # --- Universal / App Links (/.well-known/*); empty = 404 ---
      env {
        name  = "APPLE_APP_IDS"
        value = join(",", var.qr_apple_app_ids)
      }
      env {
        name  = "ANDROID_PACKAGE_NAME"
        value = var.qr_android_package_name
      }
      env {
        name  = "ANDROID_SHA256_CERT_FINGERPRINTS"
        value = join(",", var.qr_android_sha256_cert_fingerprints)
      }
      # TRUSTED_PROXIES is left unset: gin then uses the connection's peer
      # address for the scan IP hash and rate limiting. If scans all show the
      # same client_ip_hash on Cloud Run, set it so X-Forwarded-For is used.
    }

    containers {
      name  = "cloudsql-proxy"
      image = local.cloudsql_proxy_image
      args  = ["--structured-logs", "--address=0.0.0.0", "--port=5432", "--private-ip", google_sql_database_instance.postgres.connection_name]

      startup_probe {
        tcp_socket {
          port = 5432
        }
        period_seconds    = 5
        timeout_seconds   = 3
        failure_threshold = 20
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle = true # request-based billing
      }
    }

    # onix-qr (../onix-qr): qr-service's ONIX adapter, the same image as
    # onix-bap/onix-bpp with its own config. Seller apps' onix-bpp sends
    # qr/* messages to {qr-service}/qr/seller/, buyer apps' onix-bap to
    # {qr-service}/qr/buyer/; qr-service passes them here (ONIX_QR_URL).
    # It looks the signer up in DeDi, checks the signature and the message
    # (ion-qr.yaml, baked into the image) and forwards it to qr-service's
    # network API on localhost:8099. Its answers are unsigned (the QR service
    # has no DeDi entry): a throwaway key is made at each start only because
    # onix needs one. Keep it the third container: lifecycle below ignores
    # its image by position.
    containers {
      name  = "onix-qr"
      image = local.images.onix_qr

      env {
        name  = "REDIS_ADDR"
        value = "${google_redis_instance.redis.host}:${google_redis_instance.redis.port}"
      }
      env {
        name  = "QR_SERVICE_NETWORK_URL"
        value = "http://localhost:8099"
      }

      startup_probe {
        tcp_socket {
          port = 8089
        }
        period_seconds    = 5
        timeout_seconds   = 3
        failure_threshold = 20
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle = true
      }
    }
  }

  lifecycle {
    # qr-service and onix-qr: new images are rolled out by deploy.yml or
    # task redeploy:qr-service / redeploy:onix-qr, not by terraform.
    ignore_changes = [template[0].containers[0].image, template[0].containers[2].image]

    precondition {
      condition     = var.qr_app_env != "production" || var.qr_zitadel_project_id != ""
      error_message = "qr_app_env = \"production\" needs qr_zitadel_project_id (the Zitadel project holding qr_admin_role) -- see terraform/README.md \"qr-service\"."
    }
  }
}
