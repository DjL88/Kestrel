# InFlight processing service (services/processing): opt-in cloud Jobs for V3 (saves, edit previews, analyse), with
# Kestrel's own native develop on every vCPU.
# The live deployment (1 Dec 2026, owner approved) was made with gcloud to match this file: the bucket
# kestrel-hosting-inflight-processing, the account inflight-processing@, the token secret and the service with many
# small (max 20), 2 vCPU / 8 GiB, concurrency 2 (services/processing/README.md, "Deployed"). This file has NOT been applied;
# with the defaults (inflight_processing_enabled = false) `terraform plan` shows no change. Import before applying.
#
# Separate from cloud-processing.tf (the V2 capability runner, a Cloud Run JOB behind the control plane) on purpose: this
# is a Cloud Run SERVICE the app calls directly, one photo per request, with the RAW travelling through its own private
# bucket by the bucket's signed URLs (services/processing/src/bucketStore.ts; Cloud Run refuses HTTP/1 request bodies over
# 32 MiB, and RAW files are 25 to 60 MB and more). The bucket also lets any instance run any job.
#
# What it enforces at the infrastructure level:
#   * the bucket is private (public access prevention), versioning OFF, soft delete OFF, and every object is deleted after
#     one day whatever happens (the service deletes uploads as soon as it has read them, and results about 11 minutes
#     after answering, best effort);
#   * the service runs as its own account, which can touch only this bucket and sign URLs as itself;
#   * nobody can call it until named in inflight_processing_invokers (default: nobody). It is never public in this plan:
#     a public service needs the control plane's session check in front of it, which is not built yet;
#   * at most inflight_processing_max_instances instances, so spend has a ceiling; no minimum instances (scales to zero).
# Not guaranteed, and the privacy page must not claim it: Google's backups, system logs and the moment of physical erasure.

variable "inflight_processing_enabled" {
  description = "Create the InFlight processing service's bucket, account and (with an image) the service. Off: nothing is created and the app keeps every Job on the device."
  type        = bool
  default     = false
}

variable "inflight_processing_image" {
  description = "Container image built from services/processing/Dockerfile, e.g. europe-west2-docker.pkg.dev/<project>/kestrel/inflight-processing:<git sha>. Empty: no service yet."
  type        = string
  default     = ""
}

variable "inflight_processing_cpu" {
  description = "vCPUs per instance. Each native develop spreads over all of them."
  type        = string
  default     = "2" # the analyser's JavaScript is one thread per instance: more small instances beat fewer large ones
}

variable "inflight_processing_memory" {
  description = "Memory per instance. A 45 MP RAW needs about 3.8 GB at its peak (native develop 2.54 GB measured, plus the 16-bit frames and the original); with the four analyse models (about 3.8 GB) 8Gi holds one RAW job at a time beside them."
  type        = string
  default     = "8Gi"
}

variable "inflight_processing_slots" {
  description = "Cloud Run's request concurrency per instance: one request per vCPU, so a shoot's previews spread over instances instead of queuing inside one."
  type        = number
  default     = 2
  validation {
    condition     = var.inflight_processing_slots >= 1 && var.inflight_processing_slots <= 16
    error_message = "Between 1 and 16."
  }
}

variable "inflight_processing_max_instances" {
  description = "Upper limit on instances: the spend ceiling (each busy 2 vCPU / 8 GiB instance about GBP 0.26 an hour at europe-west2 list prices, 1 Dec 2026). Cost per photo does not depend on it; only how fast a shoot finishes."
  type        = number
  default     = 20
  validation {
    condition     = var.inflight_processing_max_instances >= 1 && var.inflight_processing_max_instances <= 20
    error_message = "Between 1 and 20."
  }
}

variable "inflight_processing_invokers" {
  description = "Who may call the service, as IAM members (e.g. \"user:owner@example.com\"). Default nobody. Never allUsers until the control plane's session check is in front of it."
  type        = list(string)
  default     = []
  validation {
    condition     = !contains(var.inflight_processing_invokers, "allUsers") && !contains(var.inflight_processing_invokers, "allAuthenticatedUsers")
    error_message = "Not public: the service has no sign-in of its own beyond a shared token."
  }
}

locals {
  ifp_on      = var.inflight_processing_enabled
  ifp_service = local.ifp_on && var.inflight_processing_image != ""
}

# Signing URLs as the service's own account (no key file) needs the IAM Credentials API.
resource "google_project_service" "inflight_processing_signing" {
  count              = local.ifp_on ? 1 : 0
  service            = "iamcredentials.googleapis.com"
  disable_on_destroy = false
}

resource "google_storage_bucket" "inflight_processing" {
  count                       = local.ifp_on ? 1 : 0
  name                        = "${local.prefix}-inflight-processing"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = true # contents are temporary by design; nothing here is a record

  versioning { enabled = false }
  soft_delete_policy { retention_duration_seconds = 0 } # no 7-day recovery copy of a photo we promised to delete

  lifecycle_rule {
    action { type = "Delete" }
    condition { age = 1 }
  }
  lifecycle_rule {
    action { type = "AbortIncompleteMultipartUpload" }
    condition { age = 1 }
  }
  # Browsers PUT originals and GET results with signed URLs, so the app's origins need CORS. Desktop and phones are not browsers.
  cors {
    origin          = local.browser_origins
    method          = ["PUT", "GET"]
    response_header = ["Content-Type", "Content-Length", "x-goog-content-length-range"]
    max_age_seconds = 600
  }
  depends_on = [google_project_service.enabled]
}

resource "google_service_account" "inflight_processing" {
  count        = local.ifp_on ? 1 : 0
  account_id   = "inflight-processing"
  display_name = "InFlight processing service (V3 cloud Jobs)"
  depends_on   = [google_project_service.enabled]
}

resource "google_storage_bucket_iam_member" "inflight_processing_objects" {
  count  = local.ifp_on ? 1 : 0
  bucket = google_storage_bucket.inflight_processing[0].name
  role   = "roles/storage.objectUser" # read, write, delete objects in this bucket only
  member = "serviceAccount:${google_service_account.inflight_processing[0].email}"
}

# V4 signed URLs without a key file: the account signs as itself (the same pattern as the control plane, #919).
resource "google_service_account_iam_member" "inflight_processing_signs_as_itself" {
  count              = local.ifp_on ? 1 : 0
  service_account_id = google_service_account.inflight_processing[0].name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.inflight_processing[0].email}"
  depends_on         = [google_project_service.inflight_processing_signing]
}

# The bearer token every POST and DELETE must carry. The value is added with gcloud, never in Terraform or git.
resource "google_secret_manager_secret" "inflight_processing_token" {
  count     = local.ifp_on ? 1 : 0
  secret_id = "inflight-processing-token"
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_iam_member" "inflight_processing_reads_token" {
  count     = local.ifp_on ? 1 : 0
  secret_id = google_secret_manager_secret.inflight_processing_token[0].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.inflight_processing[0].email}"
}

resource "google_cloud_run_v2_service" "inflight_processing" {
  count               = local.ifp_service ? 1 : 0
  name                = "inflight-processing"
  location            = var.region
  deletion_protection = false
  ingress             = "INGRESS_TRAFFIC_ALL" # still needs an invoker below; nobody is one by default

  template {
    service_account                  = google_service_account.inflight_processing[0].email
    timeout                          = "900s"
    max_instance_request_concurrency = var.inflight_processing_slots
    scaling {
      min_instance_count = 0
      max_instance_count = var.inflight_processing_max_instances
    }
    containers {
      image = var.inflight_processing_image
      ports {
        name           = "h2c" # end-to-end HTTP/2, as live (--use-http2); the app's requests are not held to HTTP/1's 32 MiB
        container_port = 8080
      }
      resources {
        limits            = { cpu = var.inflight_processing_cpu, memory = var.inflight_processing_memory }
        cpu_idle          = true # billed only while photos are being processed
        startup_cpu_boost = true
      }
      env {
        name  = "INFLIGHT_PROCESSING_BUCKET"
        value = google_storage_bucket.inflight_processing[0].name
      }
      env {
        name  = "INFLIGHT_PROCESSING_INSTANCES" # so GET /v1/about tells the app how wide it may send
        value = tostring(var.inflight_processing_max_instances)
      }
      env {
        name  = "INFLIGHT_PROCESSING_HTTP2"
        value = "1"
      }
      env {
        name  = "INFLIGHT_PROCESSING_JOB_MB"
        value = "3800" # a 45 MP RAW at its peak; the service's default (1500) is too low for that
      }
      env {
        name  = "INFLIGHT_PROCESSING_ORIGINS"
        value = join(",", local.browser_origins)
      }
      env {
        name = "INFLIGHT_PROCESSING_TOKEN"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.inflight_processing_token[0].secret_id
            version = "latest"
          }
        }
      }
      startup_probe {
        http_get { path = "/healthz" }
      }
    }
  }
  depends_on = [
    google_project_service.control_plane,
    google_storage_bucket_iam_member.inflight_processing_objects,
    google_secret_manager_secret_iam_member.inflight_processing_reads_token,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "inflight_processing_invokers" {
  for_each = local.ifp_service ? toset(var.inflight_processing_invokers) : toset([])
  name     = google_cloud_run_v2_service.inflight_processing[0].name
  location = google_cloud_run_v2_service.inflight_processing[0].location
  role     = "roles/run.invoker"
  member   = each.value
}

output "inflight_processing_url" {
  value       = local.ifp_service ? google_cloud_run_v2_service.inflight_processing[0].uri : null
  description = "The processing service's address (for Settings, or VITE_INFLIGHT_PROCESSING_URL). Null until enabled with an image."
}

output "inflight_processing_bucket" {
  value       = local.ifp_on ? google_storage_bucket.inflight_processing[0].name : null
  description = "Private transfer bucket for the processing service (null while switched off)."
}
