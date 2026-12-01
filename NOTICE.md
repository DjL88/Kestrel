# Third-party notices

InFlight's own code is proprietary (see LICENSE). It bundles the open-source
components below, each under its own license. This list was compiled by hand
from `package.json` and `src-tauri/Cargo.toml` on 2026-11-17 — it is a starting
point, **not a verified, complete, transitive dependency audit**. Before any
public or paid release, run an automated scan (for example `npx license-checker
--summary` for npm packages and `cargo install cargo-license && cargo license`
for Rust crates) against the actual lockfiles, and reconcile the result with
this file. Treat any mismatch as the lockfile being right and this file needing
an update.

## Needs a legal decision before release: `rawler` (Rust, native RAW decoding)

`src-tauri/src/raw.rs` links the `rawler` crate, licensed **LGPL-2.1**. Rust has
no stable dynamic-linking ABI, so InFlight's desktop binary statically links it,
and LGPL-2.1 compliance for a statically-linked proprietary binary is a genuinely
unsettled area (the usual remedies — dynamic linking, or shipping relinkable
object files — don't map cleanly onto Rust's toolchain). `rawler`'s own source
is public and its exact pinned version is recorded in `src-tauri/Cargo.lock`,
which is the usual practical answer, but **get this specifically reviewed by a
lawyer before shipping a signed, paid build** — don't treat this notice as that
review.

## Nikon HE/HE* decoding: `ticoraw` (owner decision recorded 19 Nov 2026)

`crates/kestrel-raw/src/nikon_he.rs` (shared by the desktop app and the web build) links the `ticoraw` crate (0.2.0, pinned) to decode
Nikon High Efficiency (HE/HE*) NEFs from their sensor data. Its **copyright**
licence is MIT OR Apache-2.0, which is compatible with a proprietary app. But the
TicoRAW / JPEG XS codec it implements is **covered by patents** (intoPIX), and the
crate author states the copyright licence is not a patent licence. Writing our own
decoder would not avoid the patents.

**Owner decision (19 Nov 2026):** InFlight ships its own HE/HE* decoder in every
build (desktop, web and mobile), as one decoder for all platforms. The operating
system's decoder is used only where InFlight's cannot read a file. The patent
exposure is accepted by the owner; this note records it and is not legal advice.

**Owner decision (25 Nov 2026): 16-bit output included.** The 19 Nov decision also
covers 16-bit output of HE/HE* sensor data (16-bit TIFF and PNG masters and 16-bit
exports), the same as every other RAW. Asked whether to lift the 16-bit gate, the
owner answered "Yes, lift the gate". This records an accepted patent exposure, not a
verified licence: the app's evidence keeps `commercialHeRightsVerified: false`.

The code stays behind the `nikon-he` Cargo feature (on by default), so a build
without it is one flag away (`--no-default-features`, or
`npm run raw:wasm -- --without-nikon-he`) if that decision changes.

## The web app's RAW decoder (`src/assets/wasm/kestrel_raw.wasm`)

The web app ships InFlight's RAW pipeline (`crates/kestrel-raw`, via `crates/kestrel-raw-wasm`) compiled to
WebAssembly. Serving the web app distributes that binary, so the `rawler` LGPL-2.1 question above applies to it too.
The source of every part is in this repository and the binary is rebuilt with `npm run raw:wasm`. It includes the
`nikon-he` codec (`ticoraw`), per the owner decision above, so the web app and the mobile shells decode HE/HE* with the
same code as the desktop app.

## HEIF/HEIC decoding: `libheif-js` 1.23.5 (LGPL-3.0) — needs a legal decision before release

Opt-in experimental builds (`VITE_EXPERIMENTAL_HEIF_WASM=true`) can decode HEIF photos with
**libheif** and its HEVC decoder **libde265**, compiled to WebAssembly and
published on npm as `libheif-js` (pinned to exactly **1.23.5**, published
4 Oct 2026; source: https://github.com/catdad-experiments/libheif-js, which
builds https://github.com/strukturag/libheif and
https://github.com/strukturag/libde265). The package, libheif and libde265 are
all **LGPL-3.0**. The full licence text ships inside the package
(`node_modules/libheif-js/LICENSE`) and must ship with InFlight too.

**This is not a "clean" permissive licence.** LGPL-3.0 allows use in a
proprietary app, but on conditions: say that the library is used and under which
licence (this notice), provide the LGPL and GPL texts, make the library's source
(for the exact version shipped) available, and let the user replace the library
with a modified version. How the decoder is kept separate:

- It lives only behind InFlight's HEIF adapter (`src/providers/heifDecode.ts`,
  `heifWasmWorker.ts`, `heifWasmCore.ts`). Nothing else in the app imports it.
- Vite emits it as its own file (a worker chunk, `heifWasmWorker-*.js`, with the
  WebAssembly inlined), built only when the experimental flag is enabled and used only if native decoding fails. Replacing that
  one file replaces the decoder; InFlight's own code is not compiled into it.
- A native decoder (Windows WIC/HEIF extension, macOS ImageIO) could take its
  place in the adapter without touching the rest of the app, if that is the
  decision.

Separately, **HEVC (H.265) is covered by patent pools** (Access Advance, Via LA
and others). The LGPL is a copyright licence, not a patent licence; shipping an
HEVC decoder in a paid product may need a patent licence in some countries.
Operating-system decoders avoid that only on systems that already carry one
(Windows charges for its HEVC extension). **Owner/lawyer decision needed before a
paid release**; this note records the question and is not legal advice.

## Rust crates (desktop shell, `src-tauri/Cargo.toml`)

| Crate | License | Role |
| --- | --- | --- |
| `rawler` | LGPL-2.1 | Native RAW decoding — see above |
| `ticoraw` | MIT OR Apache-2.0 (codec patented; see above) | Nikon HE/HE* sensor decoding, feature `nikon-he` |
| `image` | MIT OR Apache-2.0 | JPEG/PNG encode/decode for developed RAW output |
| `tauri`, `tauri-plugin-*` | MIT OR Apache-2.0 | Desktop shell, filesystem, dialog, updater, HTTP, process plugins |
| `serde`, `serde_json` | MIT OR Apache-2.0 | Data (de)serialisation |

## JavaScript/TypeScript packages (`package.json`)

| Package | License | Role |
| --- | --- | --- |
| `react`, `react-dom` | MIT | UI framework |
| `vite`, `@vitejs/plugin-react` | MIT | Build tooling |
| `@tauri-apps/api`, `@tauri-apps/plugin-*` | MIT OR Apache-2.0 | Desktop bridge (JS side) |
| `exifr` | MIT | EXIF/metadata parsing |
| `fflate` | MIT | ZIP export |
| `libheif-js` (libheif + libde265, WebAssembly) | LGPL-3.0 (HEVC patents; see above) | HEIC/HEIF/HIF decoding, behind `src/providers/heifDecode.ts` |
| `lucide-react` | ISC | Icons |
| `onnxruntime-web` | MIT | Runs the local, offline ML models (subject/species detection) in the browser/webview — no data leaves the device for this |
| `@fontsource/inter`, `@fontsource/plus-jakarta-sans`, `@fontsource/atkinson-hyperlegible` | SIL OFL-1.1 | Bundled fonts. Atkinson Hyperlegible is designed by the Braille Institute for readability — keep its attribution if it's ever promoted in marketing as an accessibility feature. |
| `@fontsource/caveat`, `@fontsource/cormorant-garamond`, `@fontsource/dm-sans`, `@fontsource/fraunces`, `@fontsource/jetbrains-mono`, `@fontsource/lora`, `@fontsource/oswald`, `@fontsource/outfit`, `@fontsource/playfair-display` | SIL OFL-1.1 | Bundled V2 favourite fonts for watermark and overlay text, so text looks the same offline and in exports (`src/v2/V2Root.tsx`, `src/demo/v2/main.tsx`). The OFL requires its licence text (each package's `LICENSE`) to accompany redistributed fonts; that applies to the three fonts above too. |
| `lottie-web` (`lottie_light` player only) | MIT | Launch animation in `src/components/Splash.tsx`, loaded on demand |
| `firebase` | Apache-2.0 | Optional sign-in (`src/providers/firebaseAuth.ts`), loaded on demand only when sign-in is configured |
| `@anthropic-ai/sdk` | Apache-2.0 | Optional bring-your-own-key AI review (`src/providers/aiProviders.ts`), loaded on demand and used only when a person adds their own key |
| `@tailwindcss/vite`, `tailwindcss`, `autoprefixer` | MIT | Styling (build-time) |

Dev-only tooling (not shipped in the app: `typescript`, `tsx`, `@playwright/test`,
`zod`, `@modelcontextprotocol/sdk`, `@tauri-apps/cli`) is omitted here since it
isn't distributed to users, but include it in a full scan if you ever publish
build tooling or a plugin SDK separately.

## Place names: GeoNames (CC BY 4.0)

`public/places/geonames-cities1000.bin` is built by `tools/scene-tags/make_places.py` from GeoNames' `cities1000.zip`
and `admin1CodesASCII.txt` (https://www.geonames.org/, licensed Creative Commons Attribution 4.0). Required credit:
"Place names from GeoNames (www.geonames.org), CC BY 4.0". The app shows it under place tags in Info
(`photoTags.placeNote`); keep it in the About/Licences page when that exists. Country names come from the platform
(`Intl.DisplayNames`), not from GeoNames. The curated photo-spot list (`src/assets/places/curated.json`) is
InFlight's own, positions read by hand; no OpenStreetMap data was copied.

## Country from an internet address: DB-IP "IP to Country Lite" (CC BY 4.0)

The control plane looks up a country offline in `@ip-location-db/dbip-country-mmdb` (`services/control-plane/src/networkCountry.ts`),
used by `GET /v1/pricing/local` to show website prices in the visitor's currency. Required credit: "IP Geolocation by
DB-IP" with a link to https://db-ip.com. It is shown in the privacy notice beside that use.

## Lens profiles: lensfun database (CC BY-SA 3.0, owner decision 26 Nov 2026)

`crates/kestrel-raw/data/lensfun/lensfun.txt` is a compacted copy of the lensfun lens database
(https://github.com/lensfun/lensfun, `data/db/*.xml`), made by `crates/kestrel-raw/data/lensfun/generate.py`. The
database is licensed Creative Commons Attribution-ShareAlike 3.0; the compacted file is an adaptation under the same
licence (the share-alike applies to the data file, not to InFlight's code, which only reads it). Required credit:
"Lens profiles from the lensfun project (lensfun.github.io), CC BY-SA 3.0". Keep it in the About/Licences page when that
exists. Only the data is used: no lensfun code (LGPL-3.0) is linked or copied; Kestrel's own Rust code applies the
published models (`crates/kestrel-raw/src/lensfun.rs`).

## Machine-learning models

- **Burst grouping (DINOv2 ViT-S/14 image embeddings, Apache-2.0, Meta)**: `dinov2-small-fp16.onnx`,
  V2 only and not shipped in any build since 1 Dec 2026 (InFlight V3 never runs it). fp16 conversion of `facebook/dinov2-small`;
  notice in `docs/notices/dinov2.txt`; ship it alongside any build that carries the model again.
  The same embedding is the frozen base of InFlight's own species head (`src/assets/species-own/head.json`, a research preview
  off by default; `docs/species-own-model.md`). The head is a few kilobytes of numbers learned from the owner's own photographs.
- **Aircraft markings reader (PP-OCRv5 mobile, PaddleOCR, Apache-2.0)**: opt-in download from the authors' Hugging Face
  releases, pinned by revision and SHA-256 (`src/providers/markingReader.ts`), not in git. Notice in `docs/notices/paddleocr.txt`.
- **FAA aircraft register copy (public domain, US Government)**: `src/assets/registers/faa.json`; see `docs/notices/paddleocr.txt`.
- **Category gate (CLIP ViT-B/32 image encoder, MIT)**: `clip-vit-b32-vision-uint8.onnx`,
  V2 only and not shipped in any build since 1 Dec 2026 (InFlight V3 never runs it). Notice text in `docs/notices/clip.txt`.
- **Species suggestions (BioCLIP, MIT)** — already documented in full, including
  the required reproduced license text, in `docs/notices/bioclip.txt`. Keep that
  file alongside any build that bundles the species model.
- **Species name lists (data, not models)**:
  - Birds: IOC World Bird List v15.2 and its Multilingual version (Gill, F., D. Donsker and P. Rasmussen, eds; multilingual
    names compiled by P. Kovalik), **CC BY 4.0**, https://www.worldbirdnames.org. Used in `public/models/species-world.json`
    and `public/models/species-names/`.
  - Mammals: Mammal Diversity Database (2026), version 2.5, Zenodo, https://doi.org/10.5281/zenodo.21654811, **CC BY 4.0**.
    Used in `public/models/species-mammals.json` (names, families and realms; the vectors are made with BioCLIP).
  - Bird family names: Wikidata, **CC0 1.0**, in `public/models/species-names/families.json`, plus InFlight's own draft names.
  - Reptiles: The Reptile Database (Uetz, P. et al.), version 2026-06, via ChecklistBank (doi 10.48580/d37s), **CC BY 4.0**.
    Used in `public/models/species-reptiles.json` and, for local names, `tools/species/group-names.json`.
  - Amphibians: GBIF Backbone Taxonomy (GBIF Secretariat, doi 10.15468/39omei), class Amphibia, retrieved 2026-11-25,
    **CC BY 4.0**; regions from GBIF occurrence records. Used in `public/models/species-amphibians.json`.
  - Dragonflies and damselflies: The World Odonata List (Abbott, J. et al.), version Nov 2026, via ChecklistBank
    (doi 10.48580/d75rv), **CC BY 4.0**; extra English and local names from Wikidata (**CC0**); regions from GBIF
    occurrence records where the list has none. Used in `public/models/species-odonata.json`.
  - European butterflies and moths: Fauna Europaea – Lepidoptera (doi 10.15468/0ub3co), **CC BY 4.0**; English butterfly
    names from INBO's National checklists and red lists for European butterflies (doi 10.15468/ye7whj), **CC0**.
    Used in `public/models/species-lepidoptera.json`.
  - Mammal, reptile and amphibian local names also from Wikidata (**CC0 1.0**) and InFlight's own draft names.
  Each file carries its attribution and the source's SHA-256; the source downloads are not in git.
- **Subject/eye detection models** (`src/assets/models/u2netp.onnx`,
  `yolox_tiny.onnx`) — confirm and document their license and training-data
  provenance the same way before they ship in a paid build; `docs/
  SPECIES-TAGGING-SPIKE.md` and `docs/models.md` have the research trail for
  BioCLIP but these two don't yet have an equivalent notice file. Add one.

## What to do next

1. Run the automated scans above and diff them against this file.
2. Get the `rawler` LGPL-2.1 static-linking question and the `libheif-js`
   LGPL-3.0 / HEVC patent question answered by a lawyer. (The
   TicoRAW patent question for `ticoraw` is an owner-accepted risk; see above.)
3. Write the missing per-model notice for `u2netp.onnx` / `yolox_tiny.onnx`.
4. Ship this file (or its generated successor) alongside every installer, the
   way `docs/notices/bioclip.txt` already is — not just in the git repo.
