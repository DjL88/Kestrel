# InFlight calibration kit: how well does InFlight do on your own photos?

One command, run on your own computer, on a folder of your own photos. It writes a single HTML report to a folder you
choose. **Nothing leaves the computer**: no upload, no account, no network (the kit switches `fetch` off before it
starts). Your photos are only read, never changed, moved or copied into the repository.

The report shows, for your photos:

1. **Culling**: InFlight V3's tier (Best, Good or Review), score and reasons for every photo, laid out by scene and
   burst. Where your own rating is in the file (the camera's rating, or an XMP sidecar from Lightroom, Bridge or
   darktable), it reports how many of your 4–5★ photos InFlight tiered Best or Good, and whether any reject was tiered Best.
2. **RAW vs camera JPEG**: Kestrel's own RAW develop with no edits, against the JPEG your camera embedded in the RAW:
   fine detail, edges, noise, colour and tone, with 100 % crops side by side (camera left, Kestrel right).
3. **Subject mask**: what InFlight's model-free subject finder picked, shown with the background dimmed. With
   `--masks`, the overlap (IoU) with your own masks, by subject size.
4. **Auto edit**: before and after, whole frame and 100 % crops, and what it changed in words.

A summary at the top gives **PASS / FAIL / NOT RUN** against the targets. A check is NOT RUN when there is nothing to
judge it on (no ratings, no RAW, no masks); it is never reported as a pass.

## Before the first run

You need the InFlight checkout and Node.js 22 or newer (the same as for the app). In the checkout:

```
npm ci
```

## Run it

**Mac** (Terminal, in the InFlight checkout):

```
npm run calibrate -- --folder "/Volumes/CARD/DCIM/100NZ8" --out "$HOME/InFlight calibration/first run"
```

**Windows** (PowerShell, in the InFlight checkout):

```powershell
npm run calibrate -- --folder "D:\DCIM\100NZ8" --out "$HOME\InFlight calibration\first run"
```

Then open `index.html` in the output folder in any browser (double-click it). The report is self-contained: the page
and its pictures, in that folder only.

With your own subject masks (PNG or JPEG, white = subject, the same base name as the photo: `DSC_0001.png`,
`DSC_0001_mask.png` or `DSC_0001-mask.png`):

```
npm run calibrate -- --folder "D:\DCIM\100NZ8" --masks "D:\masks" --out "$HOME\InFlight calibration\masks run"
```

### Options

| Option | What it does |
|---|---|
| `--folder <path>` | The photos. Required. RAW (Nikon NEF including HE and HE*, and the other RAWs InFlight develops), JPEG, PNG; HEIC on a Mac. |
| `--out <path>` | Where the report goes. Must be outside the InFlight repository and outside `--folder`. Default: `InFlight calibration/<date and time>` in your home folder. |
| `--masks <path>` | Your own subject masks, for IoU. |
| `--develop <n>` or `--develop all` | How many photos to develop in full for parts 2–4 (default 12). The top frame of each burst comes first, then your rated photos. Culling always covers every photo. |
| `--engine wasm` or `--engine cargo` | Which RAW develop (below). Default `wasm`. |
| `--recursive` | Include sub-folders. |
| `--workers <n>` | How many photos to measure at once for culling. Default: as many as the app's own measure pool (one less than the processor cores, between 2 and 6). `--workers 1` measures one photo at a time. |

### Which RAW develop it uses

- **`--engine wasm` (default, Mac and Windows alike)**: `src/assets/wasm/kestrel_raw.wasm`, the develop the InFlight
  app itself ships and runs in the browser and the V3 screens. Nothing to install beyond `npm ci`.
- **`--engine cargo`**: builds and runs `crates/kestrel-raw`'s `develop_full16` example, the desktop app's native code.
  Needs Rust (`rustup`); quicker per photo, and the way to measure a develop change before the WASM is rebuilt. The two
  can differ slightly in colour while the committed WASM lags the Rust source (see the RAW quality gate's notes).

### How long it takes

Culling reads only each RAW's embedded preview: under a second per Nikon Z8 NEF on the Windows laptop (it has a small
thumbnail inside), a few seconds for RAWs that only hold a large preview. A few hundred photos take minutes. Each full develop is slower: with the WASM, about 40–140 s per 45 MP photo, including the comparison and
the full-size after render. The default of 12 developed photos takes roughly 15–25 minutes. Start with `--develop 4` to
see the report quickly.

## What the targets are

| Part | Check | Target | Where it is set |
|---|---|---|---|
| Culling | No favourite (4–5★) tiered Review | none | `stats.ts` |
| Culling | No reject tiered Best | none | `stats.ts` |
| RAW | Detail and edge ratio (Kestrel ÷ camera, sharpest 100 % crops) | ≥ 1.0 | `scripts/raw-gate/gate.ts` |
| RAW | Noise ratio (flat areas) | ≤ 1.0 | `scripts/raw-gate/gate.ts` |
| RAW | Colour difference (OKLab ΔE ×100) | ≤ 2.0 | `scripts/raw-gate/gate.ts` |
| RAW | Lightness offset \|ΔL\| / tone curve gap | ≤ 1.0 / ≤ 2.0 | `scripts/raw-gate/gate.ts` |
| Mask | Mean IoU, subject ≥ 2 % / 0.5–2 % / < 0.5 % of the frame | ≥ 0.75 / 0.60 / 0.40 (provisional) | `stats.ts` |
| Auto edit | Added clipped highlights / crushed shadows | ≤ 0.1 % / ≤ 0.2 % of the frame | `stats.ts` |

InFlight is never given your ratings: the tiers come from the pictures alone, so the comparison is fair.

## Keeping your photos private

- The kit refuses an `--out` inside the repository (nothing made from your photos can be committed) or inside the photo
  folder (it never writes beside your originals).
- The report names files, never folders. `report.json` holds the numbers and file names for comparing runs.
- HEIC on a Mac goes through macOS's own `sips` into a scratch file inside `--out`, deleted at once.
- Don't commit or upload the report: it holds pictures made from your photos. Share it only if you choose to.

## Trying it without your photos

```
node scripts/fetch-raw-samples.mjs
npm run calibrate -- --folder raw-samples --out "$HOME/InFlight calibration/cc0" --develop 3
node --import tsx scripts/calibrate/make-synthetic.ts --out "$HOME/InFlight calibration/synthetic"
npm run calibrate -- --folder "$HOME/InFlight calibration/synthetic/photos" --masks "$HOME/InFlight calibration/synthetic/masks" --out "$HOME/InFlight calibration/synthetic-report" --develop all
```

The CC0 samples come from raw.pixls.us. The synthetic set is bursts of the subject finder's own test scenes at three
focus levels, with XMP ratings (sharp 5★, soft rejected) and true masks; it has no capture times, so bursts are found
from the pictures alone.

## Known differences from the app

- Previews are shrunk by an area average; the browser uses its own high-quality resize. A culling score can differ from
  the app's by a point or so.
- A RAW with no embedded preview is measured from a full develop, as the app does; that is slow.
- HEIC on Windows is listed as skipped (the app reads it only where the browser or system can).
- The kit runs the same core modules as the V3 screens (`src/core/cullSignals.ts`, `cullGrouping.ts`, `shootPicks.ts`,
  `classicalSubject.ts`, `autoDevelop.ts`, `master16.ts`) and does not change them.
