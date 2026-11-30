# InFlight processing service (opt-in cloud Jobs)

A small, stateless HTTP service that does a heavy Job for one RAW file at a time, with the same code the app runs on the
device: InFlight's own RAW decoder (`crates/kestrel-raw`, as the `src/assets/wasm/kestrel_raw.wasm` the web app uses) and
the V3 16-bit edit maths in `src/core` (`frameAndEditRgb16`, `downscaleRgb16`, `encodeTiff16`). No learned model.

**Not deployed.** Nothing in this folder creates cloud resources. See "Deploying" below for what the owner would approve.

## How the app uses it

- Settings: cloud processing is off, with no address, until the person switches it on and sets an address
  (`src/providers/processingSettings.ts`).
- Each Job is planned by `planProcessingJob` (`src/core/processingTarget.ts`): only the photos the person chose, RAW only,
  with a size, time and cost estimate in words and the consent text. The person confirms that exact job
  (`confirmCloudJob`); the runner refuses any other.
- `createCloudRunner` (`src/providers/processingRunner.ts`) sends each original with its recipe (never a file name),
  checks each answer, saves it as a new file, and returns the Jobs receipt, for example
  "Ran in the cloud: 24 files sent, 24 returned, originals untouched, copies deleted from the service."
  `createDeviceRunner` runs the same Job with the V3 engine on the device.

## API

| | |
|---|---|
| `GET /v1/about` | `{ service, protocol, kinds, maxInputBytes, keepsCopies: false }` |
| `GET /healthz` | `ok` |
| `POST /v1/process` | body: `src/core/processingWire.ts` (original + recipe + output). Answer: the new file; facts in `x-inflight-result`; `x-inflight-kept-copy: false` |

What it keeps to:

- A token is checked before any byte of the photo is read.
- It handles one photo at a time, in memory. It never writes the photo to disk and never logs anything about it.
- It refuses, in plain words, anything it cannot do faithfully: a file that isn't RAW, an edit `master16Blocker` refuses,
  or a file that is too large.

## Run it on this computer

From the repository root (Node 22):

```powershell
npm ci
$env:PORT = '8787'; node --import tsx services/processing/src/main.ts
```

Then set `http://127.0.0.1:8787` as the processing address in Settings. With no token set, it listens only on this
computer, and it refuses to listen anywhere else without one.

With Docker:

```powershell
docker build -f services/processing/Dockerfile -t inflight-processing .
docker run --rm -p 127.0.0.1:8787:8080 -e INFLIGHT_PROCESSING_TOKEN=<long random value> inflight-processing
```

| Variable | Meaning |
|---|---|
| `PORT`, `HOST` | default `8787`, `127.0.0.1` (the image uses `8080`, `0.0.0.0`) |
| `INFLIGHT_PROCESSING_TOKEN` | bearer token every POST must carry; required when listening beyond this computer |
| `INFLIGHT_PROCESSING_MAX_MB` | largest original, default 200 |
| `INFLIGHT_PROCESSING_ORIGINS` | comma-separated web origins allowed to call from a browser |
| `INFLIGHT_RAW_WASM` | path to `kestrel_raw.wasm` |

Tests: `node --import tsx --test services/processing/test/*.test.ts`. They are also part of `npm test`.

## How it relates to the existing cloud code

- `services/cloud-runner` is a Cloud Run job for V2's capability jobs (denoise, mask, upscale, recipe). It works from
  8-bit pixels in a private bucket that the control plane signs (`/v1/cloud/jobs`), and it has no RAW decoder.
  This service takes the original RAW directly and develops it at 16 bits. It is the V3 Jobs path.
- The control plane's sign-in, credits and consent ledger are left out on purpose: subscriptions come later. The runner's
  `authorise()` hook is where a control-plane session token goes when they are added.

## Deploying (needs the owner's approval; nothing has been done)

1. **Choose where it runs.** Cloud Run (europe-west2, next to the existing services) is the natural fit: it scales to
   zero and bills only per request. **This is a paid service.** It needs a budget and an alert first.
2. **Fix request size.** Cloud Run limits HTTP/1 request bodies to 32 MiB, and RAW files are often bigger. Choose one:
   (a) turn on HTTP/2 end to end, after adding an h2c listener to `main.ts`, which is not built; or (b) upload through a
   signed bucket URL, as the control plane already does for `cloud-runner`, and process from there. (b) reuses tested
   code but makes the service hold the upload briefly, so "keeps no copy" becomes "deleted after the job", backed by a
   bucket lifecycle rule.
3. **Size it.** About 2–4 GiB of memory per instance for 45 MP frames: the full 16-bit picture plus the decoder.
   Set concurrency to 1 and a 15-minute timeout.
4. **Secrets.** Put `INFLIGHT_PROCESSING_TOKEN` in Secret Manager, or better, put the service behind the control
   plane's session check. Never in the image or in the app.
5. **Origins.** Set `INFLIGHT_PROCESSING_ORIGINS` to the web app's origins (the /V2Proto preview first).
6. **Build.** `gcloud builds submit` with a cloudbuild file. None is included, so nothing can be built by accident.
7. **App.** Set `VITE_INFLIGHT_PROCESSING_URL` for the preview build. It only fills in the address in Settings; cloud
   stays off until the person switches it on.
