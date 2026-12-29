# Static outbound IP for discovery-service and onix-bap, so external
# participants can whitelist our calls by source IP: discovery-service's
# catalog index / catalog file fetches, and onix-bap's calls to other BPPs
# (select, init, confirm, ...).
#
# Cloud Run has no fixed egress IP of its own. Both services route ALL their
# egress through the VPC (vpc_access.egress = "ALL_TRAFFIC" in
# cloud-run-discovery-service.tf and cloud-run-onix-bap.tf), and this Cloud
# NAT translates it to the reserved address below. Read the IP from the
# `discovery_service_egress_ip` output.
#
# Other Cloud Run services on this subnet use PRIVATE_RANGES_ONLY egress, so
# their internet traffic does not reach the VPC and is unaffected. Switch one
# to ALL_TRAFFIC to give it this same IP.

resource "google_compute_address" "nat_egress" {
  name         = "beckn-app-nat-egress-ip"
  project      = var.project_id
  region       = var.region
  address_type = "EXTERNAL"
  network_tier = "PREMIUM"
  depends_on   = [google_project_service.apis]

  # Partners whitelist this IP. Deleting the address and creating it again
  # gets a different IP from Google, and every partner's whitelist would have
  # to change -- so terraform refuses to destroy it.
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_router" "nat_router" {
  name    = "beckn-app-nat-router"
  project = var.project_id
  region  = var.region
  network = google_compute_network.vpc.id
}

resource "google_compute_router_nat" "nat" {
  name    = "beckn-app-nat"
  project = var.project_id
  region  = var.region
  router  = google_compute_router.nat_router.name

  nat_ip_allocate_option = "MANUAL_ONLY"
  nat_ips                = [google_compute_address.nat_egress.self_link]

  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"
  subnetwork {
    name                    = google_compute_subnetwork.subnet.id
    source_ip_ranges_to_nat = ["ALL_IP_RANGES"]
  }

  log_config {
    enable = true
    filter = "ERRORS_ONLY"
  }
}
