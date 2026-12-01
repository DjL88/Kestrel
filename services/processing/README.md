# InFlight processing service (opt-in cloud Jobs)

A small, stateless HTTP service that does a heavy Job for one RAW file at a time, with the same code the app runs on the
device: InFlight's own RAW decoder (`crates/kestrel-raw`, as the `src/assets/wasm/kestrel_raw.wasm` the web app uses) and
the V3 16-bit edit maths in `src/core` (`frameAndEditRgb16`, `downscaleRgb16`, `encodeTiff16`). No learned model.

**Not deployed.** Nothing in this folder creates cloud resources. See "Deploying" below for what the owner would approve.

## How the app uses it

- Settings › Cloud processing (`src/v3/ui/CloudSection.tsx`): off, with no address, until the person switches it on and
  sets an address (`src/providers/processingSettings.ts`). An access token, when the service needs one, is kept for that
  window only (sessionStorage), never in the address.
- Share › Save (`src/v3/ui/share/CloudConfirm.tsx`, `src/v3/ui/cloudSave.ts`): with cloud processing off, the save runs
  on the device exactly as before and nothing is contacted. With it on, the app asks the service what it can do
  (`GET /v1/about`), plans the save with `planProcessingJob` (only the photos being saved, RAW only), and checks the
  **break-even** (`breakEven` in `src/core/processingTarget.ts`): the cloud is offered only when it is estimated at least
  20% faster than this device, sending and receiving included. Otherwise the save runs here and the person is told why.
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

End-to-end timings from the real V3 UI are in the PR description. The CC0 Nikon Z 8 NEFs
(`node scripts/fetch-raw-samples.mjs --raw-gate`) could not be fetched in that container (raw.pixls.us is not on its
network allowlist), so native/WebAssembly equality on Nikon HE and lossless files is **not yet measured**; the unit
test `the native develop gives the same 16-bit samples...` runs on the synthetic fixture, and should be re-run with
`KESTREL_RAW_SAMPLES` on real files before the native path is relied on for them.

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

## How it relates to the existing cloud code

- `services/cloud-runner` is a Cloud Run job for V2's capability jobs (denoise, mask, upscale, recipe). It works from
  8-bit pixels in a private bucket that the control plane signs (`/v1/cloud/jobs`), and it has no RAW decoder.
  This service takes the original RAW directly and develops it at 16 bits. It is the V3 Jobs path. The two are kept
  apart on purpose rather than merged (different inputs, contracts and trust rules); no third service is added. The
  `BlobStore` here follows the same signed-address pattern the control plane uses for `cloud-runner`, so a Cloud Storage
  store, if approved, can reuse that bucket layout and lifecycle rule.
- The control plane's sign-in, credits and consent ledger are left out on purpose: subscriptions come later. The runner's
  `authorise()` hook is where a control-plane session token goes when they are added.

## Deploying: what the owner must approve (none of it has been done)

Nothing in this repository creates a cloud resource, and no step below has been run. Each needs the owner's explicit
go-ahead, in this order:

1. **Paid service and budget.** Cloud Run in europe-west2 (next to the existing services) bills per request and scales
   to zero. Approve: the project to use, a monthly budget with an alert, and a maximum instance count (suggest 3).
2. **Machine size.** Approve CPU and memory per instance. Suggested: 4 vCPU, 8 GiB, concurrency 4 (the pool takes
   `min(CPUs, memory / 1.5 GB)` = 4 photos at once), request timeout 15 minutes, CPU always allocated during requests.
3. **Large files.** Cloud Run limits an HTTP/1 request and answer to 32 MiB. The service already does the two-step
   upload, but with `MemoryBlobStore` an upload and its job must reach the **same instance**. Approve one of:
   (a) session affinity plus min-instances 1 (simple; uploads stay in that instance's memory; a restart loses only
   in-flight uploads, which the app then makes on the device); or (b) a private Cloud Storage bucket used only as
   a per-job transit area: each object deleted by the service when its job ends, the bucket's shortest lifecycle delete
   rule (1 day) as a backstop, no listing permission for anyone, and a `BlobStore` that returns V4 signed URLs (not
   built: needs the bucket, a service account with `storage.objects.create/get/delete` on it only, and
   `iam.serviceAccounts.signBlob`). Under (b) the consent words' "at the latest after 15 minutes" must change to the
   bucket's backstop before it ships. Never a library: no listing, browsing or reuse (owner decision).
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
