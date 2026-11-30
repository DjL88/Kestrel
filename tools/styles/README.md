# Community styles (written and proven, NOT deployed)

The owner asked for this on 30 Nov 2026: "If 100 people save 1000 photos we group into similar edit styles. Anonymise the data. And those groups become a style to apply on that genre."

This folder turns **opt-in** edit records into a **community styles pack**. The pack is a small JSON file of slider numbers and plain names. The app reads it with `parseStylesPack` in `src/core/styles.ts` and lists its styles under Edit › More › Styles as "Community, N people". It works offline once installed.

**Nothing here runs by itself, uploads anything or publishes anything.** It runs on a file that the owner exported. The owner reads the report and signs the pack before anyone receives it.

## End-to-end private mode (default since `claude/styles-dp-clustering`)

The "thresholded" pipeline below noises only what it releases: it picks clusters on raw data first. `dp_clustering.py` closes that gap, so **one (ε, δ) covers the whole pack, clustering included**. The CLI uses it by default (`--mode dp --epsilon 8`). `--mode thresholded` keeps the earlier pipeline for comparison.

| Step | How it stays private |
|---|---|
| Starting centres | Public and fixed: neutral, plus ± a gentle step along exposure, contrast, warmth, colour, crispness and "open" (13 seeds). No data is used. |
| Each person | At most `max_genres` = 4 genres (their busiest), with at least 10 edits in each. In each genre they give their 1–2 personal modes, weights summing to 1, each clipped to L2 ≤ 1. Modes come from their own edits only. |
| Sensitivity, whole pack | Cluster sums: L2 ≤ √4 × 1. Counts: L2 ≤ √4. |
| DP Lloyd | 4 rounds. Each round assigns modes to the nearest centre, then releases every cluster's sum and count with Gaussian noise. New centre = noisy sum / noisy count. A cluster under a quarter of the bar keeps its centre, so a small group is suppressed rather than absorbed. Centres within 0.25 are merged by adding their noisy numbers (post-processing). |
| Release | The last round's noisy numbers. A style is published only if its noisy people count is ≥ 25. |
| Accounting | zCDP. ρ per round = 4 × (clip²/2σ_s² + 1/2σ_c²); the pack's ρ = 4 rounds × that. Converted with ε = ρ + 2√(ρ ln 1/δ) (Bun & Steinke 2016). The settings solve σ from the target ε, and the tests check the recomputed ε matches. |

### Recovery with end-to-end privacy (`python tools/styles/proof.py --dp`, median of 5 noise draws)

| People × edits | Pack ε (δ = 1e-6) | Archetypes recovered (≥25 people) | Mean L2 (normalised) | Worst slider error | Styles published |
|---|---|---|---|---|---|
| 100 × 1000 | no noise (clustering only) | 8 of 8 | 0.010 | 0.01 | 8 |
| 100 × 1000 | 4 | 1 of 8 | 0.456 | 0.27 | 6 |
| 100 × 1000 | 8 | 6 of 8 | 0.322 | 0.30 | 7 |
| 100 × 1000 | 16 | 7 of 8 | 0.210 | 0.21 | 7 |
| 1000 × 100 | no noise (clustering only) | 9 of 9 | 0.001 | 0.01 | 10 |
| 1000 × 100 | 4 | 9 of 9 | 0.096 | 0.14 | 10 |
| 1000 × 100 | 8 | 9 of 9 | 0.046 | 0.07 | 10 |
| 1000 × 100 | 16 | 9 of 9 | 0.022 | 0.04 | 10 |

**What this means:**
- The private clustering itself works. With noise off it recovers every archetype that has at least 25 people (L2 ≤ 0.01).
- **At 100 people, an honest pack ε does not give useful styles.**
  - At ε = 4, 1 of 8 archetypes is recovered, and most of the styles published are noise-shaped. Publishing them would mislead.
  - At ε = 16, 7 of 8 are recovered with errors up to 0.21 on one slider. That's a weak guarantee.
- **At 1,000 people, ε = 4–8 works:** all 9 are recovered, with the worst slider error 0.07–0.14.
- **Recommendation for the owner:** don't publish a pack until about 1,000 people have opted in. Then use ε ≤ 8 (δ = 1e-6) for the whole pack.

**Not covered:**
- `report.json`. It's owner-only and never published.
- People with several accounts. Each pseudonym is treated as a separate person.

## Input: Worker K's opt-in records only

This folder adds no second upload path. Its only input is an export of the learning records that the "Help improve automatic edits" opt-in sends (`services/control-plane/src/learningSignal.ts`, Worker K, `claude/v3-edit-learning`). That opt-in is off by default, needs the person to be signed in, and withdrawing it deletes their records.

The pipeline reads JSONL or a JSON array of records in this shape:

```json
{ "subject": "<sha256 pseudonym>", "receivedDay": "2026-11-30", "source": "on-device", "capability": "exposure",
  "action": "edited", "proposal": { "exposure": 0.4, "contrast": 0.1 }, "final": { "exposure": 0.7, "contrast": 0.5 },
  "appVersion": "26.12.0", "camera": { "make": "Nikon", "model": "Z 8" }, "lens": "zoom", "isoBucket": "800-3200",
  "exposureBucket": "normal", "subjectKind": "bird", "scene": "in-flight" }
```

The style vector is `final − proposal` over the style sliders: what the person did beyond Auto. The app's "Save as my style" measures a style the same way.

## Steps

| Step | What happens |
|---|---|
| 1. Validate | A record is dropped (and counted in the report) if it has unknown fields, free text in a fixed-word field, a non-finite number, or no pseudonym. Records whose action isn't `edited` are dropped too. |
| 2. Anonymise | Pseudonyms become run-local numbers that are never written out. Days and app versions are dropped. A camera or lens with fewer than `k_min` people becomes `other`. Cameras appear only in the report, never in the pack. |
| 3. Personal modes | Per genre (subject kind × scene), each person's edits are reduced to at most two robust medians. Each person's modes weigh 1 in total, so someone with 20,000 edits counts as one voice. |
| 4. Cluster | Weighted k-medoids per genre, with k chosen by weighted silhouette. A cluster is kept only if it reappears in at least 70% of 20 bootstrap resamples of people. |
| 5. Privacy gates | Each person gives **one** vector per cluster, clipped to L2 ≤ 1 in normalised units. The sum and the people count are released with Gaussian noise. A style is published only if its **noisy** people count is ≥ 25 and it covers ≥ 500 photos. Everything else is listed in the report as suppressed. |
| 6. Name | Plain words taken from the numbers, such as "Bright and open", "Warm and low-key" or "Cool and crisp". Never a brand, a camera or a person. |
| 7. Output | `styles-pack.json`, `report.json` (for the owner only) and `manifest-entry.json` (the line for the signed data manifest, `kind: 'styles-pack'`). |

## Privacy: what is guaranteed and what isn't

| Item | Setting |
|---|---|
| People per style | at least 25 (`k_min`), checked on the noisy count; the app refuses a pack stating a lower bar |
| Photos per style | at least 500 (`n_min`) |
| One person's influence | one clipped vector: at most 1/25 of a style, and the centroid moves at most `clip × limit / n` (0.048 slider units at n = 25) |
| Noise | analytic Gaussian mechanism (Balle & Wang 2018). Sum: ε = 2, δ = 1e-6, sensitivity 1 (σ = 2.23). People count: ε = 1, δ = 1e-6 (σ = 4.22) |
| Per style released | (ε = 3, δ = 2e-6), by basic composition |
| Per person, whole pack | at most 2 styles per genre, so at most 2 × (genres they shoot) × 3 by basic composition. That's loose: a person in 5 genres has ε ≤ 30. A tighter accountant (zCDP/RDP) is follow-up work. |
| Shown in the app | people rounded down to steps of 5, photos rounded down to steps of 100 |

**In the thresholded mode, the formal guarantee doesn't cover everything** (the end-to-end private mode above closes this gap). It covers the released numbers (each centroid, and the count used for the publish decision), given the clusters. Choosing the clusters (medoids and k) uses the raw data and isn't itself differentially private. That step is protected by the thresholds, the one-vector-per-person cap, clipping and the stability check, not by a proof.

The people count is a count of pseudonyms. Someone with several signed-in accounts could count more than once. Signing in and the 25-person bar make that harder, but they don't make it impossible.

## Proof on synthetic data

`python tools/styles/proof.py --scale` reproduces these tables. The data is 100 made-up people × 1,000 made-up edits each, across 6 genres, with known archetypes. Each person has a small personal bias. 8% switch between two looks, 3% of edits are outliers and 10% are "accepted as is" (ignored). No real photo, person or catalogue is used.

### Recovery

| Genre | True archetype | People who prefer it | Published as (noise on) | Error, noise off (L2 / largest slider) | Error, noise on (L2 / largest slider) |
|---|---|---|---|---|---|
| landscape | Bright and open | 50 | Bright and open | 0.012 / 0.01 (highlights) | 0.129 / 0.08 (texture) |
| landscape | Low-key and warm | 31 | Warm and punchy | 0.008 / 0.01 (blacks) | 0.288 / 0.19 (whites) |
| landscape | Muted film (rare) | 7 | suppressed | – | – |
| perched-birds | Punchy and vivid | 34 | Punchy and vivid | 0.017 / 0.01 (contrast) | 0.336 / 0.14 (brightness) |
| perched-birds | Soft and bright | 35 | Bright and soft | 0.008 / 0.01 (highlights) | 0.268 / 0.19 (clarity) |
| birds-in-flight | Open sky | 26 | Low-key and open | 0.014 / 0.01 (highlights) | 0.364 / 0.18 (shadows) |
| birds-in-flight | Crisp | 32 | Crisp | 0.008 / 0.01 (texture) | 0.215 / 0.10 (texture) |
| aircraft-motorsport | Crisp and cool | 40 | Cool and crisp | 0.008 / 0.01 (clarity) | 0.148 / 0.07 (brightness) |
| mammals | Warm woodland | 47 | Warm and low-key | 0.008 / 0.01 (colour) | 0.173 / 0.11 (shadows) |
| night-astro | Deep night (small genre) | 7 | suppressed | – | – |

Errors are in normalised units (each slider divided by its style limit), and the largest error per slider is in slider units.

- **Noise off:** the clustering finds every archetype with enough people almost exactly.
- **Noise on:** at about 30 people per style, the privacy noise is the main error. It's up to 0.19 on one slider, against archetype moves of 0.2–0.6. A noisy style keeps its direction, but the name can change ("Low-key and warm" came out as "Warm and punchy").
- **With 10× the people** (1,000 people × 100 edits, noise on), all 10 of 10 published archetypes are recovered, with mean L2 0.027 and worst slider error 0.04. The noise shrinks roughly as 1 / people.

### Suppressed

| Genre | Why | People |
|---|---|---|
| landscape (the rare "Muted film" look) | fewer than 25 people | <25 |
| night-astro (whole genre) | fewer than 25 people in the genre | <25 |

### One heavy user (20,000 edits) added to landscape, noise off

| Heavy user's look | Landscape styles published | Nearest published style to that look (normalised L2) | Largest centroid change (slider units) | Bound (clip × limit / n, n = 25) |
|---|---|---|---|---|
| extreme (far from everyone) | 2 → 2 | 1.80 | 0.000 | ≤ 0.048 |
| near "Bright and open", more contrast | 2 → 2 | 0.53 | 0.010 | ≤ 0.048 |

The heavy user creates no style and moves the style they join by less than one person's bound.

## Running it (local, on an export)

```bash
python tools/styles/synthetic.py /tmp/records.jsonl          # or an owner-approved export of opt-in records
python tools/styles/styles_pipeline.py --records /tmp/records.jsonl --out /tmp/styles-out
python -m pytest tools/styles                                  # unit tests, synthetic only
```

It uses numpy only. It makes no network calls and writes nothing outside `--out`.

## Runbook: what the owner must approve (nothing is deployed)

1. **The record source.** K's Firestore sink is written but not deployed, and its runbook lists the project, UK/EU location, rules, IAM and cost. Until the owner approves it, there are no records and this pipeline only runs on synthetic data.
2. **The export.** A one-off export of the opt-in learning collection to a local file, by the owner. It contains pseudonyms and numbers only. This tool needs no cloud job. A scheduled Cloud Run job would be a separate approval and isn't written here.
3. **The privacy settings.** In the default private mode: the pack's ε (recommended ≤ 8 with δ = 1e-6, and only with ~1,000+ people), `k_min` = 25, 4 genres per person, 4 rounds. In thresholded mode: `k_min` = 25, `n_min` = 500, the clip, ε and δ above. Raising ε lowers the noise and weakens the guarantee. Change them only with the owner's say-so, and record the change in the pack's `privacy` block.
4. **The pack.** Go through the checklist below, then sign it with the existing data-manifest key and process. Add `manifest-entry.json`'s line to a new manifest revision.
5. **Distribution.** The app installs a community pack only on the person's opt-in, and uses it offline. Today a pack can be read from a file (Edit › More › Styles › Import styles). The signed download goes through the existing data-update path (`dataUpdateManifest.ts`, kind `styles-pack`). Wiring the download into V3's Settings › Models is follow-up work.

## Owner review checklist (before signing a pack)

- [ ] `report.json`: records in, records dropped by reason. Check that nothing unexpected was dropped (for example, a schema change).
- [ ] Every style in `styles-pack.json` states at least 25 people and 500 photos, and `privacy.minPeople` is at least 25.
- [ ] The suppressed list makes sense: small genres and rare looks are out, and no cell under 25 people is named with a number.
- [ ] Names are plain descriptive words. No brand, camera, place, person or editor name.
- [ ] Look at each style's deltas. None sits at a style limit on several sliders at once, which would suggest an outlier group. Spot-check by applying each style to two or three of your own photos.
- [ ] The pack has no pseudonyms, days, cameras, lenses or free text (`grep` for `@`, `202`, and camera makes).
- [ ] `privacy` matches the approved ε, δ, clip and thresholds, `noise` is `true`, and `endToEnd` is `true` (default private mode).
- [ ] `revision` is higher than the last published pack. The `manifest-entry.json` SHA-256 matches the file you sign.
- [ ] Keep `report.json` private. It's for review only and is never published.
