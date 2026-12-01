# Models

Every model Kestrel uses lives in git, so a fresh clone on Windows, macOS or AI Studio already has them. All run on the device;
nothing is downloaded at run time except the opt-in species model in a browser tab, and the V3 packs on the web and phones or any pack this
installer does not carry yet (owner, 1 Dec 2026: models go inside the app package wherever they fit; see `models/desktop-packs.json`).

| Model | File | Size | SHA-256 | Licence | Where it is used |
| --- | --- | --- | --- | --- | --- |
| YOLOX-Tiny (subject detector) | `src/assets/models/yolox_tiny.onnx` | 20.2 MB | `427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7` | Apache-2.0 | Culling: finds people, animals and vehicles |
| U2-Netp (subject mask) | `src/assets/models/u2netp.onnx` | 4.6 MB | see `src/core/subjectModel.ts` | Apache-2.0 | Masks and subject crops |
| BioCLIP (species) | `public/models/bioclip-image-int8.onnx` | 89.0 MB | `ea4095eb31a279643dc7ea89b90b2168b4807df0fce3c40b72a43a771caee8a2` | MIT, see `docs/notices/bioclip.txt` | Species suggestions (birds and mammals) |
| CLIP ViT-B/32 image encoder (category gate) | **not shipped since 1 Dec 2026** (was `public/models/clip-vit-b32-vision-uint8.onnx`, via `models/bundled-models.json`) | 88.6 MB | `b95448754a6ae56964ec80c570c80bb9863787ee85f51b664abed8c0e5f22a7a` (also in `src/core/categoryGate.ts`) | MIT, see `docs/notices/clip.txt` | V2 only: the category gate before species suggestions. InFlight V3 never runs it, so no build carries it (owner: "drop anything unused") |
| DINOv2 ViT-S/14 image embeddings (burst grouping) | **not shipped since 1 Dec 2026** (was `public/models/dinov2-small-fp16.onnx`, via `models/bundled-models.json`) | 44.9 MB | `31194260449c7916c6e08b87bb44b7a36950d7eab0dffc41ae1bdff33c950bc8` (also in `src/core/visualSimilarity.ts`) | Apache-2.0, see `docs/notices/dinov2.txt` | V2 only: burst and look-alike grouping. InFlight V3 never runs it, so no build carries it |
| PP-OCRv5 mobile text finder and English recogniser (aircraft markings) | not in git: opt-in download, pinned in `src/providers/markingReader.ts` | 4.8 + 7.8 MB | `a4319856…` / `b5f833df…` | Apache-2.0, see `docs/notices/paddleocr.txt` | Reads registrations and military serials on aircraft only (Settings → Assistance) |
| SigLIP 2 ViT-B/16 image encoder, 8-bit (V3 subject labels) | not in git: carried by the desktop installer (`models/desktop-packs.json`, no download); a download on the web and phones. Pinned in `src/core/optionalModels.ts` (`SIGLIP2_BASE`) | 94.6 MB | `0dd31785…` | Apache-2.0, see `docs/notices/siglip2.txt` | V3: what kind of subject (24 fixed labels; text vectors committed in `src/assets/siglip2/vectors.json`, made by `scripts/models/make-siglip2-label-vectors.ts`) |
| SAM 2.1 hiera-tiny, 8-bit encoder + decoder (V3 subject outline) | not in git: carried by the desktop installer (`models/desktop-packs.json`, no download; desktop only). Pinned in `src/core/optionalModels.ts` (`SAM21_TINY`, 4 files incl. ONNX external data) | 74.2 MB | `d848e08b…` / `874414704…` | Apache-2.0, see `docs/notices/sam2.txt` | V3: one-tap and box subject masks; edges refined classically |
| RF-DETR Nano, fp16 (second subject finder) | not in git: carried by the desktop installer (`models/desktop-packs.json`, no download); a download on the web and phones. Pinned in `src/core/optionalModels.ts` (`RFDETR_NANO`) | 54.6 MB | `e83b810b…` | Apache-2.0 | V3: second subject finder beside YOLOX-tiny |
| BioCLIP 2 image encoder, fp16, plus six species lists `bioclip2-*.json` (V3 species names) | not in git: listed for the desktop installer (`models/desktop-packs.json`). The image encoder and the six lists are in the models bucket, so the desktop installer carries the whole pack (no download). Pinned in `src/core/optionalModels.ts` (`BIOCLIP2`) | 608.2 + 67.4 MB | `6f4fede0…` | MIT, see `docs/notices/bioclip2.txt` | V3: species name suggestions for best photos and picks (desktop only) |
| CLIP tokenizer | `models/clip-tokenizer.json` | 2.2 MB | `f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd` | MIT | Used by `tools/subject-router/make_category_vectors.py` |

Why the folders differ: anything in `public/` or `src/assets/models/` is packed into every installer. The category-gate model
moved next to the species model when the gate was wired in (19 Nov); this folder now holds only the tokenizer, which only a tool uses.

Not in git and not in the app: the CLIP **text** model (64 MB; its never-sized "search by description" pack left the catalogue on 1 Dec 2026).
Only `tools/subject-router/make_category_vectors.py` needs it, and only when the category list changes; the vectors it makes are already committed in `src/assets/subject/vectors.json`. To regenerate them, download
`onnx/text_model_int8.onnx` from `Xenova/clip-vit-base-patch32` into `tools/subject-router/models/`.

Do not replace a model without updating its checksum in the code and in this table. The app refuses a file that does not match.

## Licence gate: adding a model requires a registry entry and verdict

Owner policy (28 Nov 2026): only openly licensed models may ship. `models/licences.json` is the one source of truth: per model its ids, files,
feature, code and weights licences, training-data note, verdict (green, amber or red), reason, source URLs, review date and the notice it needs.
`src/core/modelLicences.test.ts` (part of `npm test`, so CI `check`) scans `src/assets/`, `public/models/`, `models/desktop-packs.json`,
`models/bundled-models.json`, `src/core/optionalModels.ts`, the model catalogue and update slots, `scripts/models/manifest.json`, `src-tauri` and
`services/cloud-runner`, and fails when a model has no entry, an entry has no review date or source, or a RED model is in a default installer.
A RED model may stay in the repo only when it is off by default, out of the default installer packs and marked `shipDefault:false`. After editing the
registry run `npm run models:notices` to regenerate `docs/notices/THIRD-PARTY-MODELS.md` (AMBER table and the Apache/MIT notices needed).
