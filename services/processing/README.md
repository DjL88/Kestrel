# InFlight processing service (opt-in cloud Jobs)

A small, stateless HTTP service that does a heavy Job for one RAW file at a time, with the same code the app runs on the
device: InFlight's own RAW decoder (`crates/kestrel-raw`, as the `src/assets/wasm/kestrel_raw.wasm` the web app uses) and
the V3 16-bit edit maths in `src/core` (`frameAndEditRgb16`, `downscaleRgb16`, `encodeTiff16`). No learned model in a
Job. Optionally, the V3 subject models on a small preview ("Cloud analyse" below), from pinned, SHA-256-checked files.

**Deployed 1 Dec 2026 (owner approved):** Cloud Run service `inflight-processing` in `kestrel-hosting`, europe-west2,
`https://inflight-processing-yfzmbwvixq-nw.a.run.app`.

| | Live (revision 00005, 1 Dec 2026 afternoon) |
|---|---|
| Machine | **2 vCPU / 8 GiB**, request concurrency **2**, timeout 15 min, startup CPU boost. Measured: the analyser's own JavaScript (preview decode, resizing, the outline grid) runs on one thread per instance, so a 4-vCPU instance sat at about 25% CPU; twice as many 2-vCPU instances did the same shoot twice as fast for half the price |
| Scale | **min 0** (no idle cost), **max 20** instances, set both on the revision and on the service (`gcloud run services update --max 20`: a service-level cap of 5 from the first deploy had silently limited every run to 5 instances); `INFLIGHT_PROCESSING_INSTANCES=20`, so `GET /v1/about` says `instances: 20` and the app sends up to `concurrency × instances` photos at once (`serviceLanes`, at most 32) |
| Uploads | the private bucket `kestrel-hosting-inflight-processing` (`INFLIGHT_PROCESSING_BUCKET`): V4 signed URLs, public access prevented, uniform access, no versioning, **no soft delete**, every object deleted after **1 day** whatever happens, CORS for the app's origins only. The service deletes an upload as soon as it reads it and a result about 11 minutes after answering. Any instance can run any job, so session affinity is no longer needed for uploads |
| Identity | its own account `inflight-processing@kestrel-hosting.iam.gserviceaccount.com`: `roles/storage.objectUser` on that bucket only, `roles/iam.serviceAccountTokenCreator` on itself (to sign URLs without a key file), `secretAccessor` on `inflight-processing-token` only. The default compute account no longer reads the token |
| Token | Secret Manager `inflight-processing-token`, read as `INFLIGHT_PROCESSING_TOKEN`; the person pastes it in Settings › Cloud processing. The service is reachable by anyone at the IAM level (`allUsers` invoker: a browser cannot carry a Google identity), and every POST is refused without the token, before a byte of the photo is read |
| Transport | end-to-end HTTP/2 (`--use-http2`, `INFLIGHT_PROCESSING_HTTP2=1`) |
| Image | `europe-west2-docker.pkg.dev/kestrel-hosting/inflight/processing:<commit>`, built by `gcloud builds submit --machine-type e2-highcpu-8` from a minimal context (`git archive` of the paths the Dockerfile copies; about 2.5 min). No cloudbuild file in the repository, so nothing builds by accident |
| Price (Cloud Billing catalogue, europe-west2, request-based, GBP, 1 Dec 2026) | CPU £0.0000256 per vCPU-second, memory £0.0000027 per GiB-second: **about £0.26 per busy instance-hour** (2 vCPU / 8 GiB), so at most about £5.20 an hour with all 20 busy. One always-warm instance (min 1, idle rate £0.0000027 per vCPU- and GiB-second) would cost about £70 a month, so min stays 0 |

Measured at shoot scale (`scripts/processing/cloud-bench.ts`, CC0 Commons photos as the app's ≤512 px previews, sent as
the app sends them, from the owner's Windows laptop over home broadband; numbers are in the PR and on #890).

To redeploy (PowerShell; `env.yaml` holds the variables above except the token):

```powershell
gcloud builds submit --project kestrel-hosting --region europe-west2 --machine-type e2-highcpu-8 --tag europe-west2-docker.pkg.dev/kestrel-hosting/inflight/processing:<commit> <minimal context>
gcloud run deploy inflight-processing --project kestrel-hosting --region europe-west2 --image europe-west2-docker.pkg.dev/kestrel-hosting/inflight/processing:<commit> --service-account inflight-processing@kestrel-hosting.iam.gserviceaccount.com --cpu 2 --memory 8Gi --concurrency 2 --min-instances 0 --max-instances 20 --timeout 900 --use-http2 --cpu-boost --env-vars-file env.yaml --set-secrets INFLIGHT_PROCESSING_TOKEN=inflight-processing-token:latest
gcloud run services update inflight-processing --project kestrel-hosting --region europe-west2 --max 20
```

Nothing in this folder creates cloud resources. "Deploying" below lists the decisions as they were put to the owner.

## How the app uses it

- Settings › Cloud processing (`src/v3/ui/CloudSection.tsx`): off, with no address, until the person switches it on and
  sets an address (`src/providers/processingSettings.ts`). An access token, when the service needs one, is kept for that
  window only (sessionStorage), never in the address.
- Share › Save (`src/v3/ui/share/CloudConfirm.tsx`, `src/v3/ui/cloudSave.ts`): with cloud processing off, the save runs
  on the device exactly as before and nothing is contacted. With it on, the app asks the service what it can do
  (`GET /v1/about`), plans the save with `planProcessingJob` (only the photos being saved, RAW only), and checks the
  **break-even** (`breakEven` in `src/core/processingTarget.ts`): the cloud is offered only when it is estimated at least
  25% faster than this device (the owner's 25% rule), sending and receiving included. Otherwise the save runs here and the person is told why.
  When it is faster, the person sees the consent words, the size/time/cost estimate and the break-even, and chooses
  **Send and save** or **Save on this device**. Nothing leaves the device before Send.
- The engine (`exportPhotosNow` in `src/v3/engine/engine.ts`) then sends the confirmed RAWs to the service, as many at
  once as the service says it can work on, while this device does the other photos. **Any file the service cannot do
  (unreachable, busy, refused, an answer that does not check out) is made on this device instead**, never dropped or
  marked failed because of the cloud. Switching cloud off in Settings stops any further file from being sent. Stop
  works as for any export.
- The Jobs receipt says where they ran ("2 in the cloud, 1 on this device") and names each photo made on this device
  after the cloud could not, with the service's reason.
- `createCloudRunner` (`src/providers/processingRunner.ts`) is the same path as a standalone runner (develop/export jobs
  outside Share); both use `processOnService`, which picks one request or the two-step upload per file.

## API

| | |
|---|---|
| `GET /v1/about` | `{ service, protocol: 2, kinds, maxInputBytes, keepsCopies: false, concurrency, directMaxBytes, uploads: true, msPerMegapixel }` |
| `GET /healthz` | `ok` |
| `POST /v1/process` | one request: `src/core/processingWire.ts` (original + recipe + output + frame). Answer: the new file; facts in `x-inflight-result`; `x-inflight-kept-copy: false`. Originals above `directMaxBytes` are refused with "Send this file with a two-step upload." |
| `POST /v1/uploads` | `{ bytes }` → `{ id, url, method: 'PUT', expiresAt }`: a signed address for one original, 15 minutes |
| `PUT <signed url>` | the original's bytes → `201` |
| `POST /v1/jobs` | the request header as JSON plus `upload: id` → `{ facts, result: { url, method: 'GET', bytes, contentType, expiresAt } }`; the upload is dropped as the job starts |
| `GET <signed url>` | the result, once (`x-inflight-kept-copy: false`); a second fetch gets `410` |

Signed addresses work like a storage bucket's signed URLs: expiry and an HMAC-SHA256 signature are in the address
(a new secret each time the service starts), so the token never rides in one and a changed address is refused.
**No Kestrel-hosted cloud storage (owner decision, 30 Nov 2026).** The two-step upload is strictly transient: one upload
area per job, deleted when the job ends, with expiry as a backstop (15 minutes for an upload, 10 for an unfetched
result). Nothing is ever listed, browsed, searched or reused as a library; there is no endpoint that could. The consent
words (`cloudConsentText`) say so. Storage is pluggable (`BlobStore` in `src/uploads.ts`) only so that the same
transient contract can sit on a bucket if one is ever approved; the only store built is `MemoryBlobStore`: this
process's memory, under a budget, never written to disk, every blob dropped when its job starts (upload), its result is
fetched (result), or it expires. Do not add storage or library features here.

What it keeps to:

- A token is checked before any byte of the photo is read (signed addresses carry their own signature instead).
- Photos are held in memory only. It never writes a photo to disk and never logs anything about it.
- It refuses, in plain words, anything it cannot do faithfully: a file that isn't RAW, an edit `master16Blocker` refuses,
  or a file that is too large. The app then makes that file on the device.
- More requests than its workers plus a small queue are told it is busy (`503`), and the app makes those on the device.

## Speed

Two things make it fast:

1. **Native multi-core develop.** `inflight-develop16` (`crates/kestrel-raw/src/bin/inflight-develop16.rs`) is
   InFlight's own RAW pipeline built natively: rayon across every core and multi-threaded Nikon HE decoding. It reads
   the original on stdin and writes the 16-bit picture on stdout, in exactly the layout of the WebAssembly's
   `kr_develop16`. The service uses it when it is there (the Docker image builds it; locally
   `cargo build --release --bin inflight-develop16` in `crates/kestrel-raw`), else the WebAssembly.
2. **Several photos at once.** A pool of worker threads (`src/pool.ts`), sized `min(CPUs, memory / 1.5 GB)`; each
   worker develops, edits (the V3 16-bit maths) and encodes one photo.

Measured on this repository's cloud container (4 vCPU, 15 GB), 30 Nov 2026, synthetic 24 MP DNG
(`scripts/processing/make-test-dng.mjs`, 48.8 MB):

| Develop of one RAW | Wall clock | 16-bit samples vs the WebAssembly |
|---|---|---|
| WebAssembly, one thread (what the browser does) | 24.7 s | — |
| Native `inflight-develop16`, 4 threads | 4.0 s | identical (0 of 73,156,608 differ) |

End-to-end timings from the real V3 UI are in the PR description.

On the CC0 Nikon Z 8 NEFs (`node scripts/fetch-raw-samples.mjs --raw-gate`), measured 1 Dec 2026, the native develop
equals the WebAssembly byte for byte: 0 of 136,323,072 samples differ on the 14-bit lossless file (default threads and
`RAYON_NUM_THREADS=2`) and on the High Efficiency ★ file. The raw-gate CI job now checks this on every develop change
(`scripts/raw-gate/parity.ts`). Saved JPEGs come from InFlight's own encoder (`src/core/jpegEncode.ts`, the same bytes
as jpeg-js 0.4.4) here and in the app, not the browser's, so a cloud save is the same file the device saves.

## Run it on this computer

From the repository root (Node 22):

```powershell
npm ci
# optional, for the fast native develop:
cd crates/kestrel-raw; cargo build --release --bin inflight-develop16; cd ../..
$env:PORT = '8787'; $env:INFLIGHT_PROCESSING_ORIGINS = 'http://localhost:3000'; node --import tsx services/processing/src/main.ts
```

Then in Settings › Cloud processing set `http://127.0.0.1:8787`, press Check service, and switch it on. With no token
set, it listens only on this computer, and it refuses to listen anywhere else without one.

With Docker:

```powershell
docker build -f services/processing/Dockerfile -t inflight-processing .
docker run --rm -p 127.0.0.1:8787:8080 -e INFLIGHT_PROCESSING_TOKEN=<long random value> -e INFLIGHT_PROCESSING_ORIGINS=http://localhost:3000 -e INFLIGHT_PROCESSING_PUBLIC_URL=http://127.0.0.1:8787 inflight-processing
```

| Variable | Meaning |
|---|---|
| `PORT`, `HOST` | default `8787`, `127.0.0.1` (the image uses `8080`, `0.0.0.0`) |
| `INFLIGHT_PROCESSING_TOKEN` | bearer token every POST must carry; required when listening beyond this computer |
| `INFLIGHT_PROCESSING_MAX_MB` | largest original, default 200 |
| `INFLIGHT_PROCESSING_DIRECT_MB` | largest original in one POST (MiB); default all of MAX_MB; the image sets 32 (Cloud Run) |
| `INFLIGHT_PROCESSING_ORIGINS` | comma-separated web origins allowed to call from a browser |
| `INFLIGHT_PROCESSING_PUBLIC_URL` | the address the app reaches the service at, for signed addresses (default: the request's Host) |
| `INFLIGHT_PROCESSING_WORKERS` | photos at once; default `min(CPUs, memory / JOB_MB)` |
| `INFLIGHT_PROCESSING_JOB_MB` | peak memory of one job, default 1500 |
| `INFLIGHT_DEVELOP16` | the native develop program; `wasm` forces the WebAssembly |
| `INFLIGHT_DEVELOP_THREADS` | threads for one native develop, default every CPU |
| `INFLIGHT_RAW_WASM` | path to `kestrel_raw.wasm` |

Tests: `node --import tsx --test services/processing/test/*.test.ts` (part of `npm test`), and the browser spec
`tests/v3-cloud-jobs.spec.ts`, which runs the service on 127.0.0.1 inside the test. The timing spec
`tests/v3-cloud-bench.spec.ts` is opt-in (`INFLIGHT_CLOUD_BENCH`, `INFLIGHT_BENCH_RAW`).

## Cloud analyse: the subject models on a small preview (opt-in)

`GET/POST /v1/analyse` (`src/analyse.ts`, `src/analyseRoute.ts`, wire format `src/core/analyseWire.ts`) runs the same
four licence-gated V3 subject models the device runs (`src/v3/engine/pipelineRunners.ts`), natively with
onnxruntime-node, on the **small preview the device already made** (at most 1024 px on the long edge; it refuses anything
larger, and never takes the original or a RAW):

| Task | Model (pinned file, SHA-256 in `src/core/optionalModels.ts`) | Source fetched from |
|---|---|---|
| `labels` | SigLIP 2 base/16 int8 image encoder (`siglip2-base-p16-224-int8`) | Hugging Face `onnx-community/siglip2-base-patch16-224-ONNX` at the pinned revision, then the models bucket |
| `boxes` | RF-DETR Nano fp16 (`rfdetr-nano-fp16`) | the models bucket's checksum folder (`bundled/<sha256>/<file>`) |
| `outline` | SAM 2.1 hiera-tiny (`sam21-hiera-tiny`, 4 files) | Hugging Face `onnx-community/sam2.1-hiera-tiny-ONNX` at the pinned revision, then the models bucket |
| `species` | BioCLIP 2 fp16 and its names (`bioclip2-image-fp16`) | the models bucket only (the ONNX is the app's own export); **unavailable until it is uploaded there** |

The answer is results only: labels with scores, boxes as fractions, the outline as the same coarse grid the device
caches, a species answer (the device's own rule: a name only when it clearly stands out, else `unknown`) with the five
highest relative shares, and per model its id, SHA-256 per file, pinned version, state (`ran`, `unavailable`,
`skipped`, `failed`) and load/run times. Every step before and after the model is the shared code in `src/core`
(SigLIP 2 label reading, RF-DETR decode, SAM 2.1 prompt/refine/outline grid, BioCLIP 2 ranking), so the answers match the
device within resizing and JPEG tolerance.

Same rules as `/v1/process`: the token is checked before a byte is read; a busy service (more than `slots` running plus
two per slot waiting) says so before the bytes are read; the preview stays in memory for that request; nothing about
it is logged (a model error is reported as `failed`, never with its text); `x-inflight-kept-copy: false`. Species runs
only for a living subject (`livingSubjectFrom`: the labels say an animal kind, or the detector's label does), so it
never runs on an aircraft or a landscape. Models load once per process, after each file's size and SHA-256 are checked
again; a model with any file missing or changed is reported `unavailable`, never faked.

**In the app** (`src/providers/cloudAnalyse.ts`, wired behind `pipelineRunners`): off by default. Each model for each
photo first passes the licence gate and the person's own switch in Settings › Models; then the one hybrid router
decides (`routeStage('analyse', …)` in `src/core/processingTarget.ts`, run by `runHybrid` in
`src/providers/hybridPipeline.ts`): cloud processing on with an address, Settings › Cloud processing › **Subject models**
switched on (its consent recorded), a connection and a service not known to be unreachable, the service listing
`analyse` in `stages` and the model id in `models` (GET /v1/about), and estimated faster. Any failure (no connection, a
timeout, a refusal, a 5xx, a model that failed there) runs that photo on the device at once, tells the connectivity
provider, and is counted in Jobs › "Where work ran". Results are cached like device results, tagged with where they
ran, and Edit says **Analysed in the cloud** / **on this device** / **partly in the cloud**.

Run it with models:

```bash
INFLIGHT_MODELS_DIR=$HOME/.cache/inflight-models node --import tsx services/processing/src/fetchModels.ts   # once; checks every file
INFLIGHT_MODELS_DIR=$HOME/.cache/inflight-models INFLIGHT_PROCESSING_ORIGINS=http://localhost:3000 node --import tsx services/processing/src/main.ts
```

| Variable | Meaning |
|---|---|
| `INFLIGHT_MODELS_DIR` | folder of the analyse models; unset: the service does not analyse (`/v1/analyse` answers 404) |
| `INFLIGHT_MODELS_FETCH` | `1`: fetch missing models at start, in the background, from the pinned sources (only for an image built with `INFLIGHT_BAKE_MODELS=0`) |
| `INFLIGHT_BAKE_REQUIRE` | for `fetchModels.ts`: the tasks that must be present or the run fails (exit 1); default `labels boxes outline`, `none` for nothing |
| `INFLIGHT_MODEL_MIRROR` | the models bucket's checksum folder; default the public models bucket's `bundled/` |
| `INFLIGHT_ANALYSE_SLOTS` | previews at once; default `min(CPUs, (memory − 3.8 GB models − 0.5 GB) / 300 MB)` |

Behind a proxy, Node's own fetch needs `NODE_USE_ENV_PROXY=1` (Node 22.21+) to fetch the models.

Tests: `services/processing/test/analyse.test.ts` (stand-in models: token before bytes, refusals, the concurrency bound,
missing and changed models, species only on living subjects, load once), `src/v3/engine/cloudRunners.test.ts` (routing
and per-photo device fallback), `tests/v3-cloud-analyse.spec.ts` (the app against this service on 127.0.0.1 with
stand-in models, in CI) and the opt-in real-model comparison `tests/v3-cloud-analyse-real.spec.ts`
(`playwright.v3-cloud-analyse.config.ts`).

## How it relates to the existing cloud code

- `services/cloud-runner` is a Cloud Run job for V2's capability jobs (denoise, mask, upscale, recipe). It works from
  8-bit pixels in a private bucket that the control plane signs (`/v1/cloud/jobs`), and it has no RAW decoder.
  This service takes the original RAW directly and develops it at 16 bits. It is the V3 Jobs path. The two are kept
  apart on purpose rather than merged (different inputs, contracts and trust rules); no third service is added. The
  `BlobStore` here follows the same signed-address pattern the control plane uses for `cloud-runner`, so a Cloud Storage
  store, if approved, can reuse that bucket layout and lifecycle rule.
- The control plane's sign-in, credits and consent ledger are left out on purpose: subscriptions come later. The runner's
  `authorise()` hook is where a control-plane session token goes when they are added.

## Deploying: the decisions as they were put to the owner (all taken and deployed 1 Dec 2026; see "Deployed" above)

Nothing in this repository creates a cloud resource, and no step below has been run. Each needs the owner's explicit
go-ahead, in this order:

1. **Paid service and budget.** Cloud Run in europe-west2 (next to the existing services) bills per request and scales
   to zero. Approve: the project to use, a monthly budget with an alert, and a maximum instance count (suggest 3).
2. **Machine size.** Approve CPU and memory per instance. Suggested: 4 vCPU, 8 GiB, concurrency 4 (the pool takes
   `min(CPUs, memory / 1.5 GB)` = 4 photos at once), request timeout 15 minutes, CPU always allocated during requests.
3. **Large files: a private transit bucket (built, not created).** Cloud Run limits an HTTP/1 request and answer to
   32 MiB. With `MemoryBlobStore` the two-step upload's PUT goes to the service itself, so a RAW over 32 MiB is still
   refused there, and session affinity would not change that. `bucketStore.ts` (set `INFLIGHT_PROCESSING_BUCKET`) hands
   out the bucket's own V4 signed URLs instead, signed as in #919: the RAW goes straight to the bucket and the result
   comes back from it, and any instance can run any job. The service deletes each upload as soon as it has read it and
   each result about 11 minutes after answering (best effort: Cloud Run may pause or stop an idle instance first); the
   bucket's one-day lifecycle rule is the backstop; nobody can list it. The receipt never says a bucket result was
   deleted. **Before this ships, change the consent words' "at the latest after 15 minutes" to the one-day backstop**,
   or approve a design that guarantees 15 minutes. Never a library: no listing, browsing or reuse (owner decision).
   Terraform for the bucket, its service account and the service: `infra/gcp/inflight-processing.tf` (below).
4. **Secret.** Create `INFLIGHT_PROCESSING_TOKEN` in Secret Manager (or, later, the control plane's session check in
   place of a shared token). Never in the image or the app.
5. **Origins and address.** Set `INFLIGHT_PROCESSING_ORIGINS` to the web app's origins (the /V2Proto preview first) and
   `INFLIGHT_PROCESSING_PUBLIC_URL` to the service's https address.
6. **Build.** Approve a Cloud Build (or local `docker build` and push to Artifact Registry). No cloudbuild file is
   included, so nothing can be built in the cloud by accident. The image builds the native develop from
   `crates/kestrel-raw` (Rust 1.91; rawler 0.8 needs 1.89 or later) on top of `node:22-bookworm-slim`.
7. **App.** Set `VITE_INFLIGHT_PROCESSING_URL` for the preview build. It only fills in the address in Settings; cloud
   stays off until each person switches it on, and every save still asks.
8. **Privacy wording.** Approve the consent text (`cloudConsentText`) and the receipt wording as they stand, since
   photos would then leave the person's device for the first time.

### Terraform: what to run, in order (none of it has been run)

`infra/gcp/inflight-processing.tf`. Everything is behind `inflight_processing_enabled = false`, so `terraform plan` with
the defaults shows no change.

1. **APIs** (the apply enables them): `run.googleapis.com`, `artifactregistry.googleapis.com`,
   `cloudbuild.googleapis.com`, `iamcredentials.googleapis.com` (signing URLs as itself), `secretmanager.googleapis.com`,
   `storage.googleapis.com`.
2. **Budget alert first.** `billing_account_id` and `monthly_budget` (`infra/gcp/main.tf` alerts at 50%, 90% and 100%;
   Google does not stop spending).
3. **First apply**, `-var inflight_processing_enabled=true`. It creates: the private bucket `<project>-inflight-processing`
   (public access prevention, no versioning, no soft delete, deletes everything after one day, CORS for the app's
   origins); the `inflight-processing` service account with `roles/storage.objectUser` on that bucket only and
   `roles/iam.serviceAccountTokenCreator` on itself (V4 signing without a key file); the empty secret
   `inflight-processing-token`, readable by that account only. No service yet.
4. **Token:** `openssl rand -base64 32 | gcloud secrets versions add inflight-processing-token --data-file=-`.
5. **Image:** build from a `main` commit and push to `europe-west2-docker.pkg.dev/<project>/kestrel/inflight-processing:<sha>`.
6. **Second apply**, `-var inflight_processing_image=<that image>`: the Cloud Run service, 4 vCPU, 16 GiB, 4 photos at once
   (`INFLIGHT_PROCESSING_JOB_MB=3800`: the native develop of a 45 MP Z 8 RAW peaked at 2.54 GB on its own, so the
   service's 1,500 MB default would put too many 45 MP photos on one instance), at most 3 instances, scale to zero,
   15-minute timeout.
7. **Who may call it:** `-var 'inflight_processing_invokers=["user:<owner's Google account>"]'`. It is never public in this
   plan (a validation refuses `allUsers`). Cloud Run's sign-in uses the `Authorization` header, which the service's own
   token also uses, so a test caller sends the Google identity token in `X-Serverless-Authorization` and the service
   token in `Authorization` (UNVERIFIED). The app cannot do that, so opening it to the app's users needs the control
   plane's session check in front of it, which is not built.

**Expected cost per 1,000 RAWs (45 MP).** An estimate only, from europe-west2 list prices as known on 30 Nov 2026 (about
$0.0000336 per vCPU-second, $0.0000035 per GiB-second, internet egress about $0.12 per GB); check Google's pricing
calculator before approving. Compute assumes about 20 instance-seconds a photo on 4 vCPU and 16 GiB, a cautious guess:
nothing has been deployed, so Cloud Run's real time per photo is unmeasured.

| Job | Compute | Egress (results to the app) | Total |
|---|---|---|---|
| Export, 2,048 px JPEG (~1 MB) | about $3.80 | about $0.12 | **about $4** |
| Export, full-size JPEG (~15 MB) | about $3.80 | about $1.80 | **about $6** |
| Develop, full-size 16-bit TIFF (~272 MB) | about $3.80 | about $33 | **about $37** |

Uploads into Google Cloud are free; objects are held for minutes (a day at most); bucket operations cost a few cents.

### Also for cloud analyse (none of it done)

9. **Image with models.** The owner chose models in the package, not an extra download (1 Dec 2026), so the Dockerfile
   now bakes them by default (`INFLIGHT_BAKE_MODELS=1`) and the build fails if SigLIP 2, RF-DETR or SAM 2.1 cannot be
   baked. Without models the image is about 0.3 GB (Node 22 slim, the native develop, onnxruntime-node CPU for Linux
   only, about 50 MB); the three baked models add about 0.22 GB (94.6 + 54.6 + 74.2 MB); BioCLIP 2 with its names would
   add about 0.69 GB more, so about 1.2 GB with all four. Licences: Apache-2.0 SigLIP 2, RF-DETR and SAM 2.1; MIT
   BioCLIP 2 with CC BY 4.0 names, credited in `docs/notices/`. Still to approve: uploading BioCLIP 2's export to the models
   bucket (a GCP write), and then adding `species` to `BAKED_TASKS_REQUIRED` in `src/analyseModels.ts`.
10. **Memory per instance.** Measured: the service process holds 2.0 GB with SigLIP 2, RF-DETR and SAM 2.1 loaded
   (onnxruntime-node 1.31.1, Linux x64); BioCLIP 2 adds about 1.5-2 GB (#2058); plus about 0.3 GB per preview in flight. With all four, 8 GiB gives
   `min(4 CPUs, (8 − 3.8 − 0.5) / 0.3)` = 4 previews at once; without BioCLIP 2, 4 GiB is enough for 2 at once.
   Suggested: the same 4 vCPU / 8 GiB instance as Jobs, or a separate service if analysis and RAW exports should not
   share memory.
11. **Cost, in words.** Measured on a 4-CPU container (this branch's PR has the table): labels about 0.07 s, boxes
   about 0.2 s and the outline about 2 s of the instance per photo, so a 24-photo shoot with all three is about one
   instance-minute. At Cloud Run's published per-second CPU and memory rates for 4 vCPU and 8 GiB, that is well under
   one US cent per 24 photos while it runs; an always-on minimum instance would cost far more than the work itself,
   so scale to zero is suggested. Check the current price sheet before approving; no paid service has been used.
12. **Consent words.** Approve the analysis confirmation (`cloudStageModelsNote` in `src/i18n/areas/v3/hybrid.ts`, Settings › Cloud processing › Subject models): it
   says only a small preview is sent, never the RAW.
