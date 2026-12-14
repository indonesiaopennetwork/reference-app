# Every secret Cloud Run reads lives in Secret Manager, never as a plaintext
# env var or in any Terraform-visible file. Terraform creates the containers
# for ALL of them (so IAM access and references are declarative), but only
# ever writes a VALUE into the one it can generate itself (the Postgres
# password). The rest are empty containers until seeded once via
# scripts/seed-secrets.sh — see terraform/README.md.
#
# IMPORTANT ORDERING: a Cloud Run revision fails to deploy if it references a
# secret version that doesn't exist yet. Run scripts/seed-secrets.sh after
# `terraform apply -target=google_secret_manager_secret.this` and BEFORE the
# full `terraform apply` that creates the Cloud Run services.
#
# There are two independent key pairs per side (unlike a single shared key):
# the Go app's own CDS-signing key (bap-private-key/bap-key-id,
# bpp-private-key/bpp-key-id) and the onix adapter's keyManager block
# (bap-onix-*/bpp-onix-*, 5 fields each).

locals {
  externally_seeded_secret_ids = [
    "bap-private-key",
    "bap-key-id",
    "bpp-private-key",
    "bpp-key-id",
    "bap-onix-key-id",
    "bap-onix-signing-private-key",
    "bap-onix-signing-public-key",
    "bap-onix-encr-private-key",
    "bap-onix-encr-public-key",
    "bpp-onix-key-id",
    "bpp-onix-signing-private-key",
    "bpp-onix-signing-public-key",
    "bpp-onix-encr-private-key",
    "bpp-onix-encr-public-key",
    "discovery-service-subscriber-key-id",
    "discovery-service-signing-private-key",
    "doku-client-id",
    "doku-secret-key",
  ]

  # qr-service <-> bap shared secrets. Only our own two services use them,
  # so Terraform generates the values itself (random_password below), like
  # postgres-password -- scripts/seed-secrets.sh is unchanged.
  #   qr-ip-hash-secret   -> qr-service IP_HASH_SECRET
  #   qr-bap-service-key  -> bap QR_SERVICE_KEY (the bare key)
  #   qr-service-api-keys -> qr-service SERVICE_API_KEYS ("bap-application:<same key>")
  #   qr-coverage-key     -> qr-service COVERAGE_BAP_KEY and bap QR_COVERAGE_KEY
  #   qr-admin-token      -> qr-service ADMIN_DEV_TOKEN and bap QR_ADMIN_TOKEN
  #                          (staging only; created in both modes, unread in production)
  #   qr-console-key      -> bap QR_CONSOLE_KEY: the access key people type
  #                          into the Oleh-oleh console at
  #                          <ion_landing_page_domain>/qr-console/ (no Zitadel)
  qr_secret_ids = ["qr-ip-hash-secret", "qr-bap-service-key", "qr-service-api-keys", "qr-coverage-key", "qr-admin-token", "qr-console-key"]

  all_secret_ids = concat(["postgres-password", "zitadel-masterkey", "zitadel-admin-password"], local.qr_secret_ids, local.externally_seeded_secret_ids)
}

resource "google_secret_manager_secret" "this" {
  for_each   = toset(local.all_secret_ids)
  secret_id  = each.key
  project    = var.project_id
  depends_on = [google_project_service.apis]

  replication {
    auto {}
  }
}

# The only secret values Terraform ever generates or sees itself.
resource "google_secret_manager_secret_version" "postgres_password" {
  secret      = google_secret_manager_secret.this["postgres-password"].id
  secret_data = random_password.postgres.result
}

resource "google_secret_manager_secret_version" "zitadel_masterkey" {
  secret      = google_secret_manager_secret.this["zitadel-masterkey"].id
  secret_data = random_password.zitadel_masterkey.result
}

resource "google_secret_manager_secret_version" "zitadel_admin_password" {
  secret      = google_secret_manager_secret.this["zitadel-admin-password"].id
  secret_data = random_password.zitadel_admin_password.result
}

# --- qr-service (ion-qr-code/) ---
# special = false: SERVICE_API_KEYS is parsed as "name:key,name:key", so a
# ':' or ',' inside a key would break it. 48 chars clears qr-service's
# production minimum of 32 (internal/config/config.go validate()).
# Rotate with `terraform apply -replace=random_password.<name>`, then
# redeploy qr-service and bap so they read the new "latest" version.
resource "random_password" "qr_ip_hash_secret" {
  length  = 48
  special = false
}

resource "random_password" "qr_bap_service_key" {
  length  = 48
  special = false
}

resource "random_password" "qr_coverage_key" {
  length  = 48
  special = false
}

# Shared admin token for qr_app_env = "staging" (see variables.tf).
resource "random_password" "qr_admin_token" {
  length  = 48
  special = false
}

# Access key for the Oleh-oleh console without a Zitadel login (/qr-console/).
# Read it with:
#   gcloud secrets versions access latest --secret=qr-console-key
resource "random_password" "qr_console_key" {
  length  = 32
  special = false
}

resource "google_secret_manager_secret_version" "qr_ip_hash_secret" {
  secret      = google_secret_manager_secret.this["qr-ip-hash-secret"].id
  secret_data = random_password.qr_ip_hash_secret.result
}

resource "google_secret_manager_secret_version" "qr_bap_service_key" {
  secret      = google_secret_manager_secret.this["qr-bap-service-key"].id
  secret_data = random_password.qr_bap_service_key.result
}

# Same key as qr_bap_service_key above, in qr-service's name:key format, so
# the two sides can never drift apart.
resource "google_secret_manager_secret_version" "qr_service_api_keys" {
  secret      = google_secret_manager_secret.this["qr-service-api-keys"].id
  secret_data = "bap-application:${random_password.qr_bap_service_key.result}"
}

resource "google_secret_manager_secret_version" "qr_coverage_key" {
  secret      = google_secret_manager_secret.this["qr-coverage-key"].id
  secret_data = random_password.qr_coverage_key.result
}

resource "google_secret_manager_secret_version" "qr_admin_token" {
  secret      = google_secret_manager_secret.this["qr-admin-token"].id
  secret_data = random_password.qr_admin_token.result
}

resource "google_secret_manager_secret_version" "qr_console_key" {
  secret      = google_secret_manager_secret.this["qr-console-key"].id
  secret_data = random_password.qr_console_key.result
}

resource "google_secret_manager_secret_iam_member" "accessor" {
  for_each  = google_secret_manager_secret.this
  secret_id = each.value.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}
