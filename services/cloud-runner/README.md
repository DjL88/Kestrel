# V2 cloud runner (V2 only, frozen)

A Cloud Run job, started by the control plane (`services/control-plane`, `POST /v1/cloud/jobs`), that processes one V2
cloud job from the private bucket: it reads `inputs/<id>` and writes `results/<id>`, or an empty `failed/<id>`.

**Not deployed.** `cloudbuild.yaml` was never run, and `infra/gcp/cloud-processing.tf` is off by default
(`cloud_processing_enabled = false`, no image).

## What it does, and what it does not

| Kind | What it does |
|---|---|
| `denoise` | V2 classic noise reduction on 8-bit RGBA (`src/core/noiseReduction.ts`), optionally split by subject |
| `mask` | V2 masks on 8-bit RGBA (`src/core/masks.ts`) |
| `upscale` | Lanczos-3 resampling only; the result says `usedModel: false` |
| `recipe` | edit settings as JSON from a JPEG of at most 2,560 px (`src/core/cloudRecipeCompute.ts`) |

It has **no RAW decoder and no learned model of any kind**. It does not run the device's model packs, and it adds no
validators. Its only callers are V2's (`src/v2/engineClient/runDenoise.ts`, `runCloudRecipe.ts`, through
`src/providers/cloudJobTransport.ts`).

## V3 does not use it

V3's cloud work goes to `services/processing`: the 16-bit RAW develop (`develop`, `develop-half`), finished files
(`export`) and the subject models (`analyse`), routed by the one hybrid router (`routeStage` in
`src/core/processingTarget.ts`; `CLOUD_CAPABLE_STAGES` lists what may go, and `measure` and `cull` never do). The
denoise and mask maths here are the 8-bit V2 versions of what V3 already does at 16 bits in `/v1/process`.

What V3 still needs from this side is the control plane's gate, not this runner: per-user sign-in, consent asked once,
the monthly allowance then prepaid credit, the global spend ceiling and refunds (`services/control-plane/src/appContext.ts`).
The plan is a short-lived signed ticket from the control plane that `services/processing` verifies in place of its
shared token; see the review on issue #890 (1 Dec 2026). Removing this job and its Terraform when V2 retires needs the
owner's approval.
