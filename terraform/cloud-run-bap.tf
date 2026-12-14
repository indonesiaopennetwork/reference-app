# NOTE: bap <-> onix-bap is a mutual reference (bap needs onix-bap's caller
# URL; onix-bap needs bap's URL for its receiver-webhook routing config),
# which Terraform cannot express without a dependency cycle. BAP_URI and
# ADAPTER_URL are therefore set to a bootstrap placeholder here and patched
# to the real value by cloud-run-wiring.tf once every service's URL is known
# (see the inline comment on those env blocks for why the placeholder can't
# just be blank). BPP_URI is safe to set directly — bpp never references bap
# back for this field.

resource "google_cloud_run_v2_service" "bap" {
  name                = "bap"
  project             = var.project_id
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false
  # google_secret_manager_secret_version.postgres_password is listed
  # explicitly (not just implied by the DB_PASSWORD env block below, which
  # references the secret CONTAINER, not this VERSION resource) so a
  # targeted apply can't create this service before the password has a
  # value -- see the longer comment on the same pattern in
  # cloud-run-zitadel.tf.
  depends_on = [google_project_service.apis, google_compute_subnetwork_iam_member.network_user, google_secret_manager_secret_iam_member.accessor, google_sql_database_instance.postgres, google_secret_manager_secret_version.postgres_password, google_secret_manager_secret_version.qr_bap_service_key, google_secret_manager_secret_version.qr_coverage_key, google_secret_manager_secret_version.qr_admin_token, google_secret_manager_secret_version.qr_console_key]

  template {
    service_account = google_service_account.cloud_run_sa.email

    scaling {
      # 0: scale to zero when idle, so nothing is billed without traffic.
      # Trade-off: the first request after an idle period pays a cold start
      # (container boot plus any in-process cache warm-up -- measured at
      # 10-35s+ for the onix modules), which a flaky client network can abort
      # (net::ERR_NETWORK_CHANGED). Raise to 1 to keep an instance warm.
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
      name  = "bap"
      image = local.images.bap

      depends_on = ["cloudsql-proxy"]

      ports {
        container_port = 8083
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
        value = "8083"
      }
      env {
        name  = "APP_ENV"
        value = "production"
      }
      env {
        name  = "DB_HOST"
        value = "127.0.0.1"
      }
      env {
        name  = "DB_PORT"
        value = "5432"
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
        name  = "DB_NAME"
        value = var.db_name_bap
      }
      env {
        name  = "DB_SSLMODE"
        value = "disable"
      }
      env {
        name  = "LOG_LEVEL"
        value = "info"
      }
      env {
        name  = "BAP_ID"
        value = var.bap_id
      }
      env {
        name  = "NETWORK_ID"
        value = var.network_id
      }
      env {
        name  = "BPP_ID"
        value = var.bpp_id
      }
      env {
        # bap's own record of BPP's identity, goes into context.bppUri —
        # matches what bpp itself advertises as BPP_URI (cloud-run-wiring.tf),
        # the custom domain + receiver path, not the bare onix-bpp URL.
        name  = "BPP_URI"
        value = "https://${var.bpp_domain}/bpp/receiver/"
      }
      env {
        name  = "CDS_DISCOVER_URL"
        value = var.cds_discover_url != "" ? var.cds_discover_url : "${google_cloud_run_v2_service.discovery_service.uri}/discover"
      }
      env {
        name  = "DISCOVER_METHOD"
        value = var.discover_method
      }
      # Payout account and reconciliation (see variables.tf).
      env {
        name  = "SETTLEMENT_BANK_CODE"
        value = var.bap_settlement_bank_code
      }
      env {
        name  = "SETTLEMENT_ACCOUNT_NUMBER"
        value = var.bap_settlement_account_number
      }
      env {
        name  = "SETTLEMENT_ACCOUNT_NAME"
        value = var.bap_settlement_account_name
      }
      env {
        name  = "RECONCILE_WAIT_FOR_SETTLEMENT_WINDOW"
        value = tostring(var.reconcile_wait_for_settlement_window)
      }
      env {
        # Buyer login (see bap-application/internal/auth.OptionalAuth, and
        # cloud-run-zitadel.tf) -- no ZITADEL_INTERNAL_URL needed, unlike
        # docker-compose: every Cloud Run service here is called via its
        # normal public URL, config.go already defaults the internal URL to
        # equal this when unset.
        name  = "ZITADEL_ISSUER"
        value = "https://${var.zitadel_domain}"
      }
      env {
        name = "BAP_PRIVATE_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["bap-private-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "BAP_KEY_ID"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["bap-key-id"].secret_id
            version = "latest"
          }
        }
      }
      # DOKU Checkout (see variables.tf's doku_base_url/doku_notification_path
      # and secrets.tf's doku-client-id/doku-secret-key). DOKU_CALLBACK_BASE_URL
      # is bap-frontend's public URL -- served by ion-landing-page at
      # /tsp/remiges/cn/ (see gcs-frontends.tf). DOKU redirects the buyer's
      # browser there, not to this Cloud Run service.
      env {
        name  = "PAYMENT_MODE"
        value = var.payment_mode
      }
      env {
        name  = "DOKU_HOLD_SETTLEMENT"
        value = tostring(var.doku_hold_settlement)
      }
      env {
        name  = "DOKU_BASE_URL"
        value = var.doku_base_url
      }
      env {
        name  = "DOKU_NOTIFICATION_PATH"
        value = var.doku_notification_path
      }
      env {
        name  = "DOKU_CALLBACK_BASE_URL"
        value = "https://${var.ion_landing_page_domain}/tsp/remiges/cn"
      }
      env {
        name = "DOKU_CLIENT_ID"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["doku-client-id"].secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "DOKU_SECRET_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["doku-secret-key"].secret_id
            version = "latest"
          }
        }
      }
      # QR packet checkout + /qr-admin console (internal/qrsvc, see
      # cloud-run-qr-service.tf). QR_ADMIN_TOKEN (below) is set only when
      # var.qr_app_env = "staging": bap then sends that shared token to
      # qr-service's admin APIs for any logged-in user. In production it is
      # unset and bap forwards the user's own Zitadel token instead, which
      # needs qr-service's admin role.
      env {
        name  = "QR_SERVICE_URL"
        value = google_cloud_run_v2_service.qr_service.uri
      }
      env {
        name = "QR_SERVICE_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["qr-bap-service-key"].secret_id
            version = "latest"
          }
        }
      }
      env {
        # Authenticates qr-service's calls to POST /api/v1/qr/coverage --
        # same secret as qr-service's COVERAGE_BAP_KEY.
        name = "QR_COVERAGE_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["qr-coverage-key"].secret_id
            version = "latest"
          }
        }
      }
      dynamic "env" {
        for_each = var.qr_app_env == "staging" ? [1] : []
        content {
          # Same secret as qr-service's ADMIN_DEV_TOKEN.
          name = "QR_ADMIN_TOKEN"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.this["qr-admin-token"].secret_id
              version = "latest"
            }
          }
        }
      }
      env {
        # Shared access key for the Oleh-oleh console at
        # <ion_landing_page_domain>/qr-console/, which skips the Zitadel
        # login. bap then calls qr-service with QR_ADMIN_TOKEN, so this only
        # works in staging (production answers QR_ADMIN_TOKEN_REQUIRED).
        name = "QR_CONSOLE_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.this["qr-console-key"].secret_id
            version = "latest"
          }
        }
      }
      # Bootstrap placeholders, patched to the real value post-apply by
      # cloud-run-wiring.tf. NOT blank: bap-application's config.go
      # validate() rejects an empty BAP_URI/BAP_CALLER_URL and os.Exit(1)s,
      # which would leave this Cloud Run revision permanently unready and
      # deadlock the wiring step (which depends_on this service existing).
      # A syntactically-valid dummy URL (reserved per RFC 2606, guaranteed
      # unroutable) satisfies validation for the few seconds until wiring
      # patches in the real onix-bap URL.
      env {
        name  = "BAP_URI"
        value = "https://placeholder.invalid"
      }
      env {
        name  = "ADAPTER_URL"
        value = "https://placeholder.invalid/bap/caller"
      }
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
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image]
  }
}
