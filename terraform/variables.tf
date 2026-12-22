variable "project_id" {
  description = "GCP project ID to deploy everything into (Cloud Run, Artifact Registry, Secret Manager, VPC, Cloud SQL, Redis)."
  type        = string
  default     = "ion-sandbox-001"
}

variable "region" {
  description = "GCP region for all resources."
  type        = string
  default     = "asia-southeast2"
}

variable "image_tag" {
  description = "Tag applied to all images by scripts/build-and-push.sh (e.g. a git SHA). Terraform ignores image changes after first create — see lifecycle blocks on each Cloud Run resource."
  type        = string
  default     = "latest"
}

variable "artifact_registry_repo_id" {
  description = "Artifact Registry Docker repository ID."
  type        = string
  default     = "beckn-app"
}

# --- New VPC/subnet for Direct VPC Egress (bap/bpp/onix-bap/onix-bpp/migrate jobs) ---

variable "vpc_name" {
  description = "Name of the VPC network this module creates."
  type        = string
  default     = "beckn-app-vpc"
}

variable "subnet_name" {
  description = "Name of the subnetwork this module creates (within vpc_name)."
  type        = string
  default     = "beckn-app-subnet"
}

variable "subnet_cidr" {
  description = "CIDR range for the subnetwork. Must not overlap psa_prefix_length's auto-selected range or redis_reserved_ip_range."
  type        = string
  default     = "10.10.0.0/24"
}

variable "psa_prefix_length" {
  description = "Prefix length of the IP range reserved for Private Services Access (Cloud SQL private IP peering). Google auto-selects a non-overlapping range of this size within the VPC."
  type        = number
  default     = 20
}

# --- New Cloud SQL instance ---

variable "sql_instance_name" {
  description = "Name of the Cloud SQL Postgres instance this module creates."
  type        = string
  default     = "beckn-app-postgres"
}

variable "sql_tier" {
  description = "Cloud SQL machine tier. db-g1-small (shared vCPU, 1.7GB) is the sandbox default; db-f1-micro (0.6GB, 25 connections) is too small for bap+bpp+zitadel; db-custom-1-3840 (1 dedicated vCPU, 3.75GB) is the next step up if the shared CPU gets slow. Shared-core tiers need the ENTERPRISE edition (set in sql.tf) and carry no SLA."
  type        = string
  default     = "db-g1-small"
}

variable "sql_disk_size_gb" {
  type    = number
  default = 10
}

variable "sql_disk_type" {
  description = "PD_HDD is cheaper than PD_SSD; fine for a sandbox workload."
  type        = string
  default     = "PD_HDD"
}

variable "sql_backup_enabled" {
  description = "Whether automated backups are enabled. Off by default for a sandbox — flip on if you care about not losing data."
  type        = bool
  default     = false
}

# --- New Memorystore Redis instance ---

variable "redis_instance_name" {
  description = "Name of the Memorystore Redis instance this module creates."
  type        = string
  default     = "beckn-app-redis"
}

variable "redis_tier" {
  description = "BASIC (no HA/failover, cheapest) or STANDARD_HA."
  type        = string
  default     = "BASIC"
}

variable "redis_memory_size_gb" {
  type    = number
  default = 1
}

variable "redis_reserved_ip_range" {
  description = "CIDR reserved for Memorystore's direct peering. Must not overlap subnet_cidr or the PSA range."
  type        = string
  default     = "10.20.0.0/29"
}

# --- New databases/user on the new Cloud SQL instance ---

variable "db_name_bap" {
  type    = string
  default = "trade_bap"
}

variable "db_name_bpp" {
  type    = string
  default = "trade_bpp"
}

variable "db_user" {
  type    = string
  default = "trade"
}

variable "db_name_zitadel" {
  type    = string
  default = "zitadel"
}

variable "db_name_qr" {
  description = "qr-service's database on the shared Cloud SQL instance (see sql.tf)."
  type        = string
  default     = "qr_db"
}

# --- Beckn network identity ---
# Single source of truth per side: this value appears BOTH in context.bapId/
# bppId (every outbound message) AND as onix-bap/onix-bpp's own keyManager
# networkParticipant. These two uses MUST always match — onix signs a
# message using the keyset registered for whatever subscriber_id the message
# itself claims to be from, so any mismatch here fails signing with "keyset
# not found". No default on purpose: this deployment uses a separate
# registered identity from local dev / other deployments, and leaving a
# hardcoded default around is exactly how that kind of drift happens
# silently. terraform plan fails loudly until terraform.tfvars supplies a
# real value.

variable "bap_id" {
  type = string
}

variable "bpp_id" {
  type = string
}

variable "network_id" {
  type = string
}

# cds_discover_url is an OPTIONAL override, unlike bpp's CDS_PUBLISH_URL
# (which has no equivalent variable at all). By default (unset/empty),
# bap's CDS_DISCOVER_URL is computed directly from the discovery-service
# Cloud Run service this module deploys (see cloud-run-discovery-service.tf
# and cloud-run-bap.tf) — a same-project, same-operator service. Set this
# to point bap at a different, externally-hosted discovery service instead
# (e.g. if you later decide to run discovery-service somewhere else, or use
# someone else's).
variable "cds_discover_url" {
  type    = string
  default = ""
}

# Where the otel-collector sidecars on onix-bap/onix-bpp forward filtered
# onix telemetry (OTLP/HTTP) -- the same NETWORK_COLLECTOR_ENDPOINT
# docker-compose.yml passes to otel-collector-bap/otel-collector-bpp. See
# ../otel-collector/config.yaml.
variable "network_collector_endpoint" {
  type    = string
  default = "https://netcol-testnet.staging.ion.id"
}

variable "discover_method" {
  description = "bap-application's DISCOVER_METHOD: \"GET\" (default) calls discovery-service directly via CDS_DISCOVER_URL; \"POST\" routes discover through onix-bap as a real async Beckn action (requires discovery-service to have a real registered network identity, not the ephemeral-key default)."
  type        = string
  default     = "GET"
}

# discovery_service_subscriber_id/uri are optional overrides for
# discovery-service's own outbound on_discover signing identity (its
# SUBSCRIBER_ID/SUBSCRIBER_URI). Left unset (the default), it borrows
# bap's own onix-bap identity (var.bap_id / onix-bap's Cloud Run URL) --
# the same borrowed-identity pattern local dev's .env already uses
# (DS_ID/DS_URI), which works because onix-bap's registry lookup resolves
# that subscriber_id to a genuinely registered key. Set both once
# discovery-service has its own real, independently-registered network
# identity -- the actual key material (discovery-service-subscriber-key-id/
# discovery-service-signing-private-key secrets, see secrets.tf) is
# reseeded separately via scripts/seed-secrets.sh, not through these vars.
variable "discovery_service_subscriber_id" {
  description = "Optional override for discovery-service's own outbound-signing SUBSCRIBER_ID. Leave unset to default to bap's own onix-bap identity (var.bap_id)."
  type        = string
  default     = ""
}

variable "discovery_service_subscriber_uri" {
  description = "Optional override for discovery-service's own SUBSCRIBER_URI, paired with discovery_service_subscriber_id. Leave unset to default to bap's own public domain (var.bap_domain)."
  type        = string
  default     = ""
}

variable "extra_catalog_index_urls" {
  description = "Other Provider Nodes' catalog index URLs for discovery-service to crawl, in addition to this deployment's own bpp index. Each must be a public https URL serving a becknCatalogs.index.json."
  type        = list(string)
  default     = []
}

# DOKU Checkout (https://developers.doku.com/accept-payments/doku-checkout)
# -- the real payment gateway bap-application uses in place of the mock
# payment. The Client-Id/Secret Key themselves are secrets (doku-client-id/
# doku-secret-key, see secrets.tf + scripts/seed-secrets.sh), not variables.
variable "payment_mode" {
  description = "How bap-application takes payment: \"direct\" (no gateway, mock payment, confirm at once) or \"doku\" (DOKU Checkout, confirm on DOKU's notification)."
  type        = string
  default     = "direct"
  validation {
    condition     = contains(["direct", "doku"], var.payment_mode)
    error_message = "payment_mode must be \"direct\" or \"doku\"."
  }
}

variable "doku_hold_settlement" {
  description = "When true, bap-application sends additional_info.hold_settlement=true on every DOKU Checkout request, so DOKU holds the funds until released via its /finance/v1/release API. Needs the feature enabled on the DOKU merchant account. Only used when payment_mode = \"doku\"."
  type        = bool
  default     = true
}

variable "doku_base_url" {
  description = "DOKU API host bap-application calls to create a checkout session: sandbox by default, https://api.doku.com in production."
  type        = string
  default     = "https://api-sandbox.doku.com"
}

variable "doku_notification_path" {
  description = "Path DOKU is configured (in the DOKU Back Office, for this Client-Id) to POST its payment notification to -- used only to verify that notification's signature, not the actual route registration (bap-application always serves it at /api/webhook/doku-notification)."
  type        = string
  default     = "/api/webhook/doku-notification"
}

# --- bpp / DeDi static-file custom domain ---
# The domain must already be verified in Search Console under the account
# that owns this project before google_cloud_run_domain_mapping will apply
# successfully — see domain-mapping.tf. bpp has no domain of its own (see
# cloud-run-dedi-static.tf's nginx routing) — this is effectively bpp's
# public domain, which also happens to serve the DeDi discovery chain.

variable "bpp_domain" {
  description = "Apex domain bpp's public API is served on, and the DeDi discovery chain alongside it (e.g. ayushmatha.in) — see dedi-static-server's nginx routing."
  type        = string
}

variable "bpp_domain_www" {
  description = "www subdomain variant, mapped to the same dedi-static-server service."
  type        = string
}

variable "bap_domain" {
  description = "Custom domain for the bap backend."
  type        = string
}

variable "landing_page_domain" {
  description = "Custom domain for the landing page."
  type        = string
}

variable "ion_landing_page_domain" {
  description = "Custom domain for ion-landing-page (the front page)."
  type        = string
}

variable "zitadel_domain" {
  description = "Custom domain for the self-hosted Zitadel instance (see cloud-run-zitadel.tf) — this becomes ZITADEL_EXTERNALDOMAIN and the issuer bap/bpp/landing-page verify tokens against. Same Search Console verification requirement as the other domains above."
  type        = string
}

# --- Zitadel (self-hosted login, see cloud-run-zitadel.tf) ---
# Admin username/email are required with no default, same reasoning as
# bap_id/bpp_id above: this is a real account an operator should choose, not
# something safe to leave defaulted. The masterkey and admin password are
# NOT variables — they're self-generated by Terraform (random_password in
# sql.tf), same treatment as the Postgres password.

variable "zitadel_admin_username" {
  description = "Username for the Zitadel admin account created on first boot."
  type        = string
}

variable "zitadel_admin_email" {
  description = "Email for the Zitadel admin account created on first boot."
  type        = string
}

variable "zitadel_org_name" {
  description = "Name of the Zitadel organization created on first boot."
  type        = string
  default     = "reference-app"
}

# landing-page's OIDC client ID. Genuinely unknown until AFTER Zitadel is up
# and scripts/setup-zitadel-cloud.sh has created the Project+Application
# against it — same bootstrap-order problem as bap_uri/bpp_uri
# (cloud-run-wiring.tf), but one-directional and simpler: rather than a
# null_resource patch step, this just follows the same "apply twice" pattern
# already documented for DB migrations (README steps 7-9). Placeholder
# default lets the FIRST apply succeed (landing-page's login link just won't
# work yet); set the real value in terraform.tfvars after running the setup
# script, then apply again.
variable "zitadel_client_id" {
  description = "landing-page's Zitadel OIDC client ID. Placeholder until scripts/setup-zitadel-cloud.sh has run — see its output for the real value."
  type        = string
  default     = "placeholder"
}

# --- qr-service (ion-qr-code/, see cloud-run-qr-service.tf) ---
# PUBLIC_BASE_URL is what every QR image encodes ({base}/p/{id}), so QRs
# printed under one base URL keep it forever. Empty qr_domain = the
# service's own *.run.app URL.
#
# qr_domain (e.g. qr.ion.id) is one host for the Oleh-oleh console (at its
# root, access-key mode) and the scan links (/p/{id}). Switching to it takes
# two applies (terraform/README.md "QR domain"):
#   1. qr_domain set, qr_domain_live false: the domain mapping is created
#      (needs the domain verified in Search Console) and its DNS records are
#      output; nothing visible changes yet.
#   2. once DNS is in and https://<qr_domain> answers, qr_domain_live true:
#      new QR images encode it, and /qr-console/ redirects to it.
# QRs printed before the switch keep working on the run.app URL as long as
# the qr-service Cloud Run service exists.

variable "qr_domain" {
  description = "Optional custom domain for the Oleh-oleh console and the QR scan links (e.g. qr.ion.id), mapped to ion-landing-page. Empty = none. Same Search Console verification requirement as the other domains."
  type        = string
  default     = ""
}

variable "qr_domain_live" {
  description = "Switch to qr_domain once it answers over HTTPS: QR images encode https://<qr_domain>/p/<id> and /qr-console/ redirects there. Leave false until then, or new QR codes point at a domain that doesn't work yet."
  type        = bool
  default     = false
}

# Admin access mode. staging: qr-service accepts one Terraform-generated
# shared token (secret qr-admin-token) as ADMIN_DEV_TOKEN and bap sends it as
# QR_ADMIN_TOKEN for any logged-in user -- no Zitadel role setup needed.
# production: qr-service refuses that token and only accepts Zitadel tokens
# carrying qr_admin_role; bap forwards the user's own token. See
# terraform/README.md "qr-service" for the switch.
variable "qr_app_env" {
  description = "qr-service APP_ENV. staging = shared generated admin token (qr-admin-token), no Zitadel role needed; production = Zitadel login with qr_admin_role only."
  type        = string
  default     = "staging"

  validation {
    condition     = contains(["staging", "production"], var.qr_app_env)
    error_message = "qr_app_env must be \"staging\" or \"production\"."
  }
}

variable "qr_zitadel_project_id" {
  description = "ID of the Zitadel project whose qr_admin_role grants qr-service admin access (ZITADEL_PROJECT_ID). Required when qr_app_env = \"production\"; optional in staging. The project is the one scripts/setup-zitadel-cloud.sh created."
  type        = string
  default     = ""
}

variable "qr_admin_role" {
  description = "Zitadel project role qr-service requires on admin API calls (ADMIN_ROLE)."
  type        = string
  default     = "ion_admin"
}

variable "qr_require_coverage" {
  description = "qr-service's REQUIRE_COVERAGE_FOR_ACTIVATION: true = a packet only activates after bap's merchant coverage check passes; false lets it activate without one (testing only)."
  type        = bool
  default     = true
}

variable "qr_apple_app_ids" {
  description = "qr-service's APPLE_APP_IDS (iOS Universal Links, <TEAMID>.<bundle id>). Empty = /.well-known/apple-app-site-association returns 404."
  type        = list(string)
  default     = []
}

variable "qr_android_package_name" {
  description = "qr-service's ANDROID_PACKAGE_NAME (Android App Links). Empty = /.well-known/assetlinks.json returns 404."
  type        = string
  default     = ""
}

variable "qr_android_sha256_cert_fingerprints" {
  description = "qr-service's ANDROID_SHA256_CERT_FINGERPRINTS for the app named by qr_android_package_name."
  type        = list(string)
  default     = []
}

# --- Secrets ---
# No variables here on purpose. Every secret value (Postgres password aside,
# which Terraform generates itself) is created as an empty Secret Manager
# container by Terraform, then seeded once with its real value via
# scripts/seed-secrets.sh — see terraform/README.md. This keeps plaintext
# secrets out of every Terraform-visible file, including .tfvars and state.

# --- Settlement and reconciliation ---
# The defaults are the apps' own (config.go), except settlement_window and
# reconcile_wait_for_settlement_window, which match the local .env testing
# setup (a 2-minute window, sending before it). Local docker-compose takes
# the same settings from .env.

variable "settlement_basis" {
  description = "bpp-application's SETTLEMENT_BASIS, the default payout basis for an offer published without its own policies.settlement: the event the payout clock starts from -- AFTER_DELIVERY, AFTER_SHIPMENT, ON_CONFIRMATION or AFTER_RETURN_WINDOW. Also decides when a delivered contract becomes COMPLETE."
  type        = string
  default     = "AFTER_DELIVERY"
}

variable "settlement_window" {
  description = "bpp-application's SETTLEMENT_WINDOW, the default for an offer without its own: ISO 8601 duration after the basis event when a contract falls due for reconciliation. PT2M (testing) like the local .env; the app's own default, for production, is P1D."
  type        = string
  default     = "PT2M"
}

variable "reconcile_wait_for_settlement_window" {
  description = "RECONCILE_WAIT_FOR_SETTLEMENT_WINDOW for bap and bpp: true sends a contract to /reconcile only once its settlement window has passed; false (testing, like the local .env) lets every paid order be sent right away. The BAP rejects early contracts either way. Set true for production."
  type        = bool
  default     = false
}

variable "commission_type" {
  description = "bpp-application's COMMISSION_TYPE, the default commission (finder fee) the seller pays the buyer app for an offer published without its own: PERCENT or AMOUNT (per unit sold)."
  type        = string
  default     = "PERCENT"
}

variable "commission_value" {
  description = "bpp-application's COMMISSION_VALUE: the percentage (PERCENT) or fixed amount per unit in IDR (AMOUNT)."
  type        = number
  default     = 3
}

variable "commission_applies_to" {
  description = "bpp-application's COMMISSION_APPLIES_TO for a PERCENT commission: ITEM_TOTAL (without tax) or ORDER_TOTAL (with tax)."
  type        = string
  default     = "ITEM_TOTAL"
}

variable "delivery_coverage" {
  description = "bpp-application's DELIVERY_COVERAGE: how far from its postal code a seller delivers, checked at init (an address outside it gets an on_init error BIZ_FULFILLMENT_UNAVAILABLE): AREA (same postal code), CITY (first 3 digits), PROVINCE (first 2), REGION (first digit) or NATIONAL (anywhere). A seller's providers.delivery_coverage overrides it. Needs an origin postal code (delivery_origin_postal_code or the seller's location) to have any effect."
  type        = string
  default     = "NATIONAL"

  validation {
    condition     = contains(["AREA", "CITY", "PROVINCE", "REGION", "NATIONAL"], upper(var.delivery_coverage))
    error_message = "delivery_coverage must be AREA, CITY, PROVINCE, REGION or NATIONAL."
  }
}

variable "delivery_origin_postal_code" {
  description = "bpp-application's DELIVERY_ORIGIN_POSTAL_CODE: the 5-digit postal code orders ship from, for a seller whose location has no postal code. Used by the delivery_coverage check at init and also turns on postal-zone delivery pricing in on_select. Empty = no origin (no zone surcharge, every address deliverable)."
  type        = string
  default     = ""

  validation {
    condition     = var.delivery_origin_postal_code == "" || can(regex("^[0-9]{5}$", var.delivery_origin_postal_code))
    error_message = "delivery_origin_postal_code must be empty or a 5-digit postal code."
  }
}

# Payout accounts (settlementAccounts): where the PJP pays the BAP the commission
# sellers pay it and the BPP its order proceeds. The defaults are demo accounts.
variable "bap_settlement_bank_code" {
  type    = string
  default = "MANDIRI"
}

variable "bap_settlement_account_number" {
  type    = string
  default = "1370000000001"
}

variable "bap_settlement_account_name" {
  type    = string
  default = ""
}

variable "bpp_settlement_bank_code" {
  type    = string
  default = "BCA"
}

variable "bpp_settlement_account_number" {
  type    = string
  default = "8730000000001"
}

variable "bpp_settlement_account_name" {
  type    = string
  default = ""
}

variable "qr_direct_app_id" {
  description = "Optional subscriber ID of a buyer app. When set, scanning a QR skips the scan page and goes straight to that app's web address (it must be active with a web address on the console's Apps page). Empty = show the scan page."
  type        = string
  default     = ""
}
