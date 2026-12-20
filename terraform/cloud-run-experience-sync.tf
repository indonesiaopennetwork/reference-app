# Sync server for the ION Experience (demo.ion.id/experience). Holds one small
# JSON state per room, in memory, so a TV (/experience/display) and the phones
# and tablets driving it (/experience/controller) stay in step. ion-landing-page
# proxies /experience/api/ to it -- see ion-landing-page/nginx.conf.template.
#
# State lives in the process, so this must stay a SINGLE instance (min = max =
# 1): a second instance would hold a different copy of every room. One instance
# is plenty -- a screen holds one long-poll open and sends a heartbeat every 4s.

resource "google_cloud_run_v2_service" "experience_sync" {
  name                = "experience-sync"
  project             = var.project_id
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false
  depends_on          = [google_project_service.apis]

  template {
    service_account       = google_service_account.cloud_run_sa.email
    execution_environment = "EXECUTION_ENVIRONMENT_GEN2"

    # Each open screen holds a request for up to 20s at a time.
    max_instance_request_concurrency = 250
    timeout                          = "60s"

    scaling {
      # 1: state is lost if the instance scales to zero (a TV mid-show would
      # drop back to its setup screen). Keep it warm.
      min_instance_count = 1
      max_instance_count = 1
    }

    containers {
      name  = "experience-sync"
      image = local.images.experience_sync

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "256Mi"
        }
        cpu_idle = true # request-based billing
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image]
  }
}
