# Public static front-end for ion-landing-page. Proxies to the public URL
# of the GCS bucket from gcs-ion-landing-page.tf
# (https://storage.googleapis.com/<bucket>/...) -- see
# ion-landing-page/nginx.conf.template. Domain-mapped to the custom domain
# -- see domain-mapping.tf.
#
# Also the only server for the buyer (/tsp/remiges/cn/) and seller
# (/tsp/remiges/pn/) apps: their files come from the frontends bucket
# (gcs-frontends.tf), their /api/ calls are forwarded straight to bap / bpp,
# and their env-config.js is generated here at startup (env.sh).
#
# And, once var.qr_domain is set, the QR domain's server (e.g. qr.ion.id):
# the ION QR app at its root and the QR codes' scan links (/p/<id>, sent on
# to qr-service, like apps' signed /qr/seller/ and /qr/buyer/ messages) --
# see ion-landing-page/qr-domain.conf.template.

resource "google_cloud_run_v2_service" "ion_landing_page" {
  name                = "ion-landing-page"
  project             = var.project_id
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false
  depends_on          = [google_project_service.apis, google_storage_bucket_iam_member.ion_landing_page_public_read, google_storage_bucket_iam_member.frontends_public_read]

  template {
    service_account       = google_service_account.cloud_run_sa.email
    execution_environment = "EXECUTION_ENVIRONMENT_GEN2"

    scaling {
      # 0: scale to zero when idle, so nothing is billed without traffic.
      # Trade-off: the first request after an idle period pays a cold start
      # (container boot plus any in-process cache warm-up -- measured at
      # 10-35s+ for the onix modules), which a flaky client network can abort
      # (net::ERR_NETWORK_CHANGED). Raise to 1 to keep an instance warm.
      min_instance_count = 0
      max_instance_count = 3
    }

    containers {
      name  = "ion-landing-page"
      image = local.images.ion_landing_page

      # Read by index.html's launchPartnerDemo() via env.sh/env-config.js.
      env {
        name  = "LANDING_PAGE_URL"
        value = local.landing_page_url
      }

      # nginx.conf.template proxies /tsp/remiges/ to this host -- see
      # local.landing_page_url.
      env {
        name  = "LANDING_PAGE_UPSTREAM"
        value = trimprefix(google_cloud_run_v2_service.landing_page.uri, "https://")
      }

      # nginx.conf.template forwards /tsp/remiges/cn/api/ and
      # /tsp/remiges/pn/api/ to these hosts (the job each app's own nginx
      # did before the apps moved to the frontends bucket).
      env {
        name  = "BAP_UPSTREAM"
        value = trimprefix(google_cloud_run_v2_service.bap.uri, "https://")
      }
      env {
        name  = "BPP_UPSTREAM"
        value = trimprefix(google_cloud_run_v2_service.bpp.uri, "https://")
      }

      # nginx.conf.template forwards /experience/api/ to this host (the ION
      # Experience sync server -- see cloud-run-experience-sync.tf).
      env {
        name  = "EXPERIENCE_UPSTREAM"
        value = trimprefix(google_cloud_run_v2_service.experience_sync.uri, "https://")
      }

      # nginx.conf.template serves the cn/ and pn/ apps' static files from
      # this bucket's public URL -- see gcs-frontends.tf.
      env {
        name  = "FRONTENDS_BUCKET"
        value = google_storage_bucket.frontends_static.name
      }

      # Written into the apps' env-config.js by env.sh -- the cross-links
      # between the buyer and seller apps (BPP_ADMIN_URL / BAP_URL there).
      env {
        name  = "BAP_FRONTEND_URL"
        value = local.bap_frontend_url
      }
      env {
        name  = "BPP_FRONTEND_URL"
        value = local.bpp_frontend_url
      }
      env {
        # The ION QR app (/qr-console/, or the QR domain once live): the
        # buyer app sends its old QR links to its order page
        # (QR_CONSOLE_URL in cn/env-config.js).
        name  = "QR_FRONTEND_URL"
        value = local.qr_console_url
      }

      # nginx.conf.template proxy_pass's to this bucket's public URL
      # (https://storage.googleapis.com/<bucket>/...) instead of reading it
      # off a mounted volume -- see ion-landing-page/nginx.conf.template.
      env {
        name  = "ION_LANDING_PAGE_BUCKET"
        value = google_storage_bucket.ion_landing_page_static.name
      }

      # --- The QR domain (var.qr_domain; ion-landing-page/qr-domain.sh) ---
      # Empty QR_DOMAIN: no QR domain server, as before.
      env {
        name  = "QR_DOMAIN"
        value = var.qr_domain
      }
      env {
        # Where its /p/<id> scan links and apps' /qr/seller/, /qr/buyer/
        # messages go: qr-service's own host.
        name  = "QR_UPSTREAM"
        value = trimprefix(google_cloud_run_v2_service.qr_service.uri, "https://")
      }
      env {
        # "1" once var.qr_domain_live: /qr-console/ redirects to the domain.
        name  = "QR_DOMAIN_LIVE"
        value = local.qr_domain_live ? "1" : ""
      }

      ports {
        container_port = 80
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
