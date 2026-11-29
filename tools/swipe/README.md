# InFlight Swipe

A small, personal tool for teaching your own future models by quick judgements on your **phone**. It is **not part of the InFlight app**: it imports nothing from `src/`, is not in the app's build, loads no models and makes **no network calls at all** (no Firebase, no analytics, no fonts or libraries from a CDN). It is plain static HTML, JavaScript and CSS with no build step, so it can move to its own repository as it stands.

Photos never leave the phone. A photo is opened on the device, shrunk to at most 1,024 px on its long edge, and its metadata is dropped. Only your *answers* are saved (on the phone first) and shared when you press **Export**.

## What it does (v1)

Choose photos, then pick one of three things to do:

| Mode | What you see | What you do |
| --- | --- | --- |
| **Pick the best** | The original and 3 variants (exposure, warmth, tint, saturation, contrast, highlights/shadows), shuffled | Tap the best or most natural. Or *None look right*, *All fine*, *Unsure, skip* |
| **Judge one photo** | One card: the original, or one variant of it | Swipe **right** good, **left** bad, **up** too bright, **down** too dark. Every swipe is also a labelled button, plus too warm, too cool, too saturated, too dull, green cast, magenta cast, all fine, unsure/skip |
| **Compare two** | Two versions side by side, random order | Tap the better one, or *Both fine*, *Neither* |

Variants are made in the browser in **linear light**, with known, randomised, bounded changes (for example exposure within ±0.8 EV, saturation 0.6 to 1.4). The exact parameters of every version shown are saved with your answer.

Keyboard: arrows and the letters printed on the buttons; `1`–`4` in Pick; `←`/`→` in Compare; `Z` or Backspace to undo.

Calm by design: dark theme, 44 px or larger targets, visible focus rings, no colour-only cues (every swipe has words and a button), reduced motion respected, no streaks, scores or sounds. Progress is plain ("86 done, about 12 minutes in"); after 25 minutes a gentle, dismissible note suggests a break. About 5% of cards are quietly shown again later so you can see how consistent your own answers are.

## Run it

You need the phone and the Mac on the same Wi-Fi. Pick one.

**A. Tiny Node script (included)**

```bash
cd tools/swipe
node serve.mjs            # port 8000; or: node serve.mjs 8080
```

It prints `http://<mac-ip>:8000/`. Open that on the phone.

**B. Python**

```bash
cd tools/swipe
python3 -m http.server 8000
```

Find the Mac's address with `ipconfig getifaddr en0` (Wi-Fi), then open `http://<mac-ip>:8000/` on the phone.

**C. Any static host** (your own, over HTTPS): upload the contents of `tools/swipe/` except `test/`, `e2e/`, `demo/`, the `.md` files, `serve.mjs`, `ingest-labels.mjs` and `package.json`. Nothing else is needed. The page never calls the host back, so there is nothing to configure.

**D. Private, on the owner's V2Proto preview** (HTTPS, behind the Google sign-in): once the owner has published a `main` commit that includes this tool, open `https://<your-hosting-site>/V2Proto/swipe/` on the phone, sign in with the owner's Google account, and Add to Home Screen. It opens offline after that one visit. Details and limits: `docs/V2PROTO-DEPLOY.md`, "InFlight Swipe at /V2Proto/swipe/". Merging never publishes it; the owner's *Publish to V2Proto* button does.

### Add to Home Screen, and offline use: please read

The page works over plain `http://` on your Wi-Fi, but **the service worker (which makes it open with no network) only works over HTTPS or on `localhost`**. Over `http://192.168.x.x:8000/` it simply will not register: the app still works while the page is open, it just will not reopen offline, and the page says so. For offline use, use a static host with HTTPS.

On iPhone: Safari → Share → **Add to Home Screen**. On Android Chrome: menu → **Install app** / **Add to Home screen**.

**Storage warning for iPhone.** Answers are saved in the browser's IndexedDB. Safari can clear a website's storage after about 7 days without use, unless the site is added to the Home Screen. So: add it to the Home Screen, and **press Export at the end of every session**. The start screen shows when you last exported and how many answers are new since.

## Using it

1. **Choose photos** opens the system picker (Photos library, or Files, where Google Drive and iCloud Drive appear). HEIC and JPEG are fine. RAW is not supported. If a file cannot be opened here, it says "Can't open this one here" and moves on.
2. Answer. Each answer is saved on the phone immediately, and the next card is already prepared (5 are loaded ahead).
3. **Stop for now** any time. Close the page whenever you like; nothing is lost. To continue, choose the same photos again: ones you already did in that mode are skipped.
4. **Export answers** makes a `.jsonl` file (and a small `-summary.json`) and opens the share sheet (Files, Google Drive, AirDrop, Messages). Where there is no share sheet it downloads them instead.
5. **Import an earlier export** loads a previous file (for example to carry on from another device). Records already present are ignored.

### What is saved

One line per answer: item id, content hash (SHA-256 of the 256 px thumbnail's pixels), a second hash (SHA-256 of the original file's bytes), width and height, the EXIF capture date if there is one, mode, the exact parameters of each version shown and where it was on screen, the verdict and any tags, time spent, app version and session id. **Never** the device file name, path or GPS. An undo is a new line that points at the answer it cancels; nothing is edited or deleted (append-only).

Photo files can't be matched back by thumbnail pixels alone on the Mac (a browser and a Mac decode JPEGs slightly differently), which is why the original file's hash and the capture date and size are saved too. Matching rules are below.

## On the Mac: `ingest-labels.mjs`

Drop each export into `~/code/kestrel-test-photos/swipe/` (AirDrop or Files), then:

```bash
node tools/swipe/ingest-labels.mjs ~/code/kestrel-test-photos/swipe
node tools/swipe/ingest-labels.mjs ~/code/kestrel-test-photos/swipe --photos ~/Pictures/MyPhotos
```

With `--owner <name>` it also writes `ingested/labels/` (owner-only, consensus, per reviewer, and the separate held-out set) and prints per-reviewer counts, agreement, Cohen's kappa, disagreements and the weekly progress line; see [LEARNING-LOOP.md](LEARNING-LOOP.md).

It reads every `*.jsonl` export in that folder (not sub-folders), merges them, removes duplicates and undone answers, and prints counts per mode and verdict, counts per **condition** (the biggest change a version made, e.g. `exposure+`, `warmth-`; how often each was picked or what it was called), and a **consistency score** from the re-shown photos (same answer; and for Judge, on the same side, good versus not good). With fewer than 20 repeats it says the number is only a rough hint.

It writes `ingested/merged.jsonl` and `ingested/report.json` in the folder (or `--out <dir>`; `--no-write` to only print, `--json` for the report as JSON).

With `--photos <root>` it also reads (never modifies, never writes next to) the JPEG/HEIC files under that folder and matches each answered photo, in order, by: (1) SHA-256 of the file's bytes, which is exact when you picked the original file; (2) EXIF capture time plus upright pixel size, only if exactly one photo has both. Ties are reported as ambiguous and not guessed. Matches go to `ingested/training-manifest.jsonl` (one line per photo, with a path relative to the root and all its answers).

Honest limit: iOS can convert HEIC to JPEG when choosing from the Photos library, which changes the bytes; then matching falls back to the capture time and size. Bursts taken in the same second at the same size are ambiguous.

## Getting your own RAW photos onto the phone: `export-previews.mjs`

Cameras store a small JPEG preview inside every RAW file. This script reads **only that preview** (no RAW decoding, nothing written to the drive), shrinks it to 1,024 px, drops its metadata, and writes JPEGs plus a `cards.json` for **Cull**.

```bash
node tools/swipe/export-previews.mjs "/Volumes/D J Leitch Photography" --out ~/code/kestrel-test-photos/swipe/previews-2026-11 --count 2000 --seed 1
node tools/swipe/export-previews.mjs "/Volumes/D J Leitch Photography" --out ~/code/kestrel-test-photos/swipe/previews-2026-11 --more 1000 --seed 1
```

- **A spread, not the first 2,000.** The sample is random and stratified: spread across the shoots (folders) and file types, with big folders not drowning small ones. The same `--seed` always gives the same order, so `--count` can be re-run (it carries on where it stopped; finished files are skipped) and `--more 1000` adds the next 1,000. Use the same `--seed` and output folder each time.
- **Fast.** Several photos at once (all your cores, `--jobs N` to change) and it reads a few hundred kilobytes per photo. It prints photos per second and the number per camera.
- **Honest about what it cannot do.** A file with no usable preview is skipped and counted with the reason, never faked: for example some Nikon **HE/HE\*** NEFs embed only a tiny 160 px thumbnail (anything under `--min-edge`, default 512, is refused). Those photos need a real RAW decode, which this tool does not do, so they are missing from the sample; the summary tells you how many.
- **Needs** `sips` (built into macOS) or ImageMagick (`magick` or `convert`) to shrink. If the preview is already 1,024 px or less and upright it is copied without re-encoding.
- **Output** folder: `cards.json`, one `i_<hash>.jpg` per photo (upright, no Exif, GPS or date), and Mac-only notes `export-index.jsonl` (which RAW each came from, camera, capture date), `export-failed.jsonl` and `export-state.json`. Keep the Mac-only files; **do not pick them on the phone**.
- It refuses to write inside the RAW folder.

To judge them: copy the output folder to the phone (AirDrop, or iCloud Drive / Files), open InFlight Swipe, choose **Cull**, press *Choose photos* and pick `cards.json` and all the `.jpg` files together. JPEG and HEIC photos from the phone itself need no preparation: pick them directly with Pick, Judge or Compare.

## Crop and mask cards

Pick **Cull**, **Judge crops** or **Judge cut-outs**, press *Choose photos*, and pick `cards.json` **together with all its pictures**. Crops show the photo with the proposed box as a double dashed outline plus the cropped result; masks show a double-stroke outline (never colour alone). The format, with normalised boxes, polygons and alpha PNG masks, is in [CARDS-FORMAT.md](CARDS-FORMAT.md). `node demo/make-demo-pack.mjs <folder>` writes a synthetic pack to try. **Who is judging?** on the start screen is saved on every answer (several people can use the tool; each uses their own name).

## More

- [LEARNING-LOOP.md](LEARNING-LOOP.md): the round-by-round plan, ordering by uncertainty, the hold-out set, reviewers and the weekly progress line.
- [TRAINING-NOTES.md](TRAINING-NOTES.md): how answers become training data, and the dangers.
- [SHARING-DESIGN.md](SHARING-DESIGN.md): letting friends judge your photos, or send theirs: consent, licence, UK data protection, deletion, faces, storage, moderation, costs. Docs only.
- [FUTURE-SYNC.md](FUTURE-SYNC.md): how optional sync of labels (never images) to your own Firebase could be added later. Docs only.

## Tests

```bash
cd tools/swipe
npm test            # unit tests (node --test): colour maths, hashing, store, export/import, EXIF, ingest, server
npm run test:e2e    # browser tests at a phone viewport, with synthetic images only
```

The browser tests need Playwright (`playwright` resolves from the repository's `node_modules`; in a separate repository run `npm i -D playwright` and `npx playwright install chromium`).

The tests use only generated images. **A real phone has not been tested**: HEIC decoding, the iOS share sheet, Google Drive and iCloud pickers, and Safari's storage rules need your phone.

## Layout

```
index.html style.css app.js      the page
lib/                             colour maths, store, export, EXIF, queue, plan, prepare (pure where possible)
sw.js manifest.webmanifest icons Home Screen and offline
package-static.mjs               copies only the hosted files (used by the V2Proto image build)
serve.mjs                        tiny static server for the Mac
ingest-labels.mjs                Mac-side merge, report, matching, label sets
export-previews.mjs              Mac-side: RAW embedded previews to Cull cards
test/ e2e/                       unit and browser tests
```
