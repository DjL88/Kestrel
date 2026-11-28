# Mask measuring stick

Score any subject-mask source against masks the owner has fixed by hand, so "is it better?" has a number. Research
tooling for the own-models plan (masks and fine edges first). It is not part of the app and nothing here changes
`src/`. Needs Python 3.9+, numpy, scipy and Pillow (the baseline runner also needs `npm ci`). No model weights, no
network, no accounts. Owner photos, previews and masks live outside Git (`~/code/kestrel-test-photos/maskstick/`); only
synthetic fixtures are used in tests.

Run everything from `scripts/` (`cd scripts`); the examples use `python3 -m maskstick.<module>`.

## The stick

| File | What it does |
|---|---|
| `metrics.py` | Mean IoU, soft IoU, boundary F-score at 2, 4 and 8 px, and an effort-to-fix proxy (error regions + outline length, in the spirit of IS-Net's HCE). |
| `score.py` | Scores one or more mask folders against the fixed masks; paired bootstrap difference between two sources; flags photos where the owner started from that source's mask. |
| `select_heldout.py` | Picks the frozen held-out previews from the owner-pairs index (metadata and focus statistics only, nobody has to look). Leaves out previews stored sideways. |
| `picker.py`, `pick.html` | Blind A/B picker: the two sources' masks side by side, unlabelled, sides randomised per photo; Left / Right / Both fine / Neither (about 5 s a photo). `score.py --picks` turns the picks into win rates with a sign-test interval per stratum. No access to the ground-truth folder. |
| `select_pool.py` | Picks a training pool (about 300 owner photos) disjoint from the held-out set (not the same photo, not taken within 15 minutes of one), by metadata and focus statistics only; extracts missing previews from the RAWs (read-only, upright). |
| `fixer.py`, `fixer.html` | A small local paint-and-save helper (loopback only) for fixing masks, with a "can't tell" edge band. |
| `baseline-shipped.ts` | Headless replica of the shipped default mask path (YOLOX box, U²-Net-P, guided-filter outline, the editor's own mask evaluator). |
| `matte/` | The no-model soft-edge matte: focus map, trimap, closed-form matting (Levin 2008). Research prototype, not wired in. |
| `matte/regions.py` | Tonal-and-colour zones: the picture cut along the editor's own brightness-range boundaries (`TONAL_PRESETS`) and coarse hue sectors, as candidate regions that narrow the trimap's uncertain band. |
| `afpoints.py` | The camera's AF area (centre, size, mode, focus result, subject-detection mode) read from RAW metadata with `exiftool` (read-only), turned to the preview's orientation as `src/core/cameraFocus.ts` does. Used by the matte to pick the sharp piece that is the subject. There are no eye coordinates in Nikon files. |
| `seg/` | Pilot: a tiny U-Net (about 220 k parameters) trained from scratch on the owner's pool masks only, scored on the held-out photos as another source. `data.py`, `augment.py`, `curve_report.py` need numpy, scipy and Pillow; `model.py`, `train.py`, `learning_curve.py` need PyTorch (not installed by this repository: ask before installing). The loader refuses held-out photos and masks that did not start clean. |
| `bench_synth.py`, `synth.py` | Controlled failure-mode run on procedural scenes with a true alpha (also a sharp pillar in the focal plane, and the AF box for it). |
| `bench_cues.py` | Plain matte against + zones, + AF box, + both, on fresh synthetic scenes. |
| `blend_check.py` | Is the soft alpha good enough to blend an original and a strongly smoothed copy without a halo? Measures rim and bite in px against the true alpha. |
| `diagnose.py` | What two sources show before any mask is fixed: coverage, refusals, agreement, and with `--af` how the AF box sits on the sharp region and on each mask. Not accuracy. |

Masks are 8-bit grey PNGs named `<key>.png`, any size with the photo's aspect. Ground truth: 255 subject, 128 "can't tell"
(feather tips, fur: ignored by every metric, so no source is rewarded or punished there), 0 background. Boundary F counts a
boundary pixel as right when the other mask's boundary is within the tolerance (2, 4, 8 px at the ground truth's size; the
owner-pairs previews are 1024 px on the long edge). A source that declines (no mask file) is scored as an empty mask with
`--missing empty`, so declining is never free.

## Workflow

```bash
cd scripts
M=~/code/kestrel-test-photos/maskstick
# 1. once: choose and freeze the held-out photos (writes only under $M)
python3 -m maskstick.select_heldout --out $M
# 2. suggested masks to start from, one folder per source
npx tsx maskstick/baseline-shipped.ts --in ~/code/kestrel-test-photos/owner-pairs/previews --keys $M/heldout.json --out $M/proposals/shipped
python3 -m maskstick.matte.pipeline --previews ~/code/kestrel-test-photos/owner-pairs/previews --keys $M/heldout.json --out $M/proposals/matte
# 3. the owner fixes ~30 masks at http://127.0.0.1:8765
python3 -m maskstick.fixer --manifest $M/heldout.json --proposals shipped=$M/proposals/shipped --proposals matte=$M/proposals/matte --gt $M/gt
# 4. score
python3 -m maskstick.score --gt $M/gt --source shipped=$M/proposals/shipped --source matte=$M/proposals/matte --compare matte shipped --missing empty --af $M/afpoints.json --out $M/report
```

`afpoints.json` (made once with `python3 -m maskstick.afpoints --raws raws.tsv --out $M/afpoints.json`, where `raws.tsv` is `key<TAB>RAW path`) adds the one number the AF cue needs: how often the camera's AF box lies on the owner's subject. Boxes from manual focus, "Out of Focus" results, missing coordinates, or a preview whose shape disagrees with the file's Orientation are listed and left out.

Each photo starts from one source's mask, chosen by a fixed hash of the key and not shown, so neither source gets a
systematic head start. Starting from a mask still flatters it (people fix less than they should), so the report also
shows each source's scores on the photos it did **not** start. Seconds and strokes per photo are logged; `score.py` checks
the effort proxy against the owner's real seconds, so the proxy can be trusted or dropped.

Photos the owner marks "can't judge" are left out and listed. Add other sources (a new model, a retuned matte) by writing
their masks into another folder and adding `--source name=DIR`: the same photos, same scorer, same numbers.

## A/B picks (the head-to-head that does not depend on where each photo started)

```bash
cd scripts
M=~/code/kestrel-test-photos/maskstick
python3 -m maskstick.picker --manifest $M/heldout.json \
  --proposals shipped=$M/proposals/shipped --proposals matte=$M/proposals/matte --out $M/picks
# open http://127.0.0.1:8766 : arrow keys, left = Left is better, right = Right is better, up = Both fine, down = Neither is good
python3 -m maskstick.score --picks $M/picks --manifest $M/heldout.json --compare matte shipped --out $M/report-picks
```

`score.py` also reports, for the fixed masks, how often each start source was accepted with zero strokes (`--gt ... --source ...`) and lists
masks with no or almost no subject pixels to re-confirm: `python3 -m maskstick.fixer ... --only <key prefix> ...` re-opens just those photos.
Two head-to-head tables are biased in ways the report states: a photo saved unchanged is a perfect score for its start source, and leaving
those photos out selects photos whose start mask needed work. Only the blind picks avoid both.

## Training pool (masks that may become labels)

```bash
cd scripts
M=~/code/kestrel-test-photos/maskstick
python3 -m maskstick.select_pool --heldout $M/heldout.json                 # pool.json, pool-previews/, pool-raws.tsv (about 1 minute)
python3 -m maskstick.afpoints --raws $M/pool-raws.tsv --out $M/pool-afpoints.json
python3 -m maskstick.matte.pipeline --previews $M/pool-previews --keys $M/pool.json --af $M/pool-afpoints.json --workers 8 --out $M/pool-proposals/matte-af
python3 -m maskstick.fixer --pool --manifest $M/pool.json --heldout $M/heldout.json --proposals matte-af=$M/pool-proposals/matte-af --gt $M/gt-pool --port 8767
```

`--pool` is strict on purpose. It needs a pool manifest, the held-out manifest (to prove no photo is in both), and it refuses any start folder
without a `PROVENANCE.json` saying `"clean": true`. The matte writes one; `baseline-shipped.ts` writes one saying `false`, so the shipped
U²-Net-P masks (or any other third-party model's) can never be a starting point: an unchanged save would be a verbatim copy of that model's
output. About 15 % of the photos start blank (`--blank-share`) so the effect of the start masks on the labels can be measured. Each saved
`.json` records `start_source`, `start_provenance` and `unchanged`. Pool masks are never scored against and never mixed with the held-out masks.
For more resolution (half the held-out subjects are under 0.5 % of the frame: under about 60 px across at 1024 px) add `--edge 2048` to `select_pool.py` and to the matte
command; the fixer zooms with the wheel.

## Pilot net (needs PyTorch)

A 227 thousand parameter U-Net, random initialisation, trained only on the owner's pool masks (never on the held-out photos), scored on the
held-out masks as another source. Use a Python with PyTorch, for example a venv outside the repo:

```bash
uv venv --python /usr/bin/python3 --system-site-packages $M/venv     # reuses numpy, scipy and Pillow
uv pip install --python $M/venv/bin/python torch                       # torch 2.8.0 plus 8 dependencies, about 385 MB
```

```bash
cd scripts
M=~/code/kestrel-test-photos/maskstick
# choose settings on the POOL only (hold back 16 of the pool's own masks; the held-out photos are never read)
$M/venv/bin/python -m maskstick.seg.validate --val 16 --seeds 0 --variant rgb+focus
# the learning curve: train on 10, 20, 40 and all masks of a frozen snapshot of the pool, predict the held-out photos, score them
$M/venv/bin/python -m maskstick.seg.learning_curve --out $M/own --ks 10 20 40 0 --seeds 0 1 --reference shipped=$M/proposals/shipped --reference matte=$M/proposals/matte
$M/venv/bin/python -m maskstick.seg.learning_curve --out $M/own --report-only --reference shipped=$M/proposals/shipped --reference matte=$M/proposals/matte
```

Settings fixed before the learning curve (and not tuned on the held-out set): batch normalisation, 2500 iterations, batch 12 crops of 192 px, AdamW
with a one-cycle learning rate peaking at 2e-3, loss = BCE + soft Dice on the pixels that count (pos_weight 1), half the crops centred on the subject.
`--variants rgb rgb+focus` compares plain RGB with RGB plus the classical focus map; `--scales 0.5 1 2` repeats the runs at half, native and double
magnification of the same labels. The owner keeps labelling while this runs, so train on a frozen copy of `gt-pool` (`gt-pool-snap-83` is the copy used
for the reported run); a run folder that already exists is reused unless `--force`.

## Tests

```bash
cd scripts && python3 -m unittest discover -s maskstick -t . -p 'test_*.py'
```

(or `python -m pytest scripts/maskstick`). They skip themselves if scipy is missing. The baseline runner needs the Kestrel
checkout (`npm ci`) and is exercised by `bench_synth.py`, not by unit tests.

## Do not

Train on, tune against or pick thresholds from the held-out photos or their masks. Use third-party model outputs
(U²-Net-P, BiRefNet, EfficientSAM) as labels. Commit owner photos, previews or masks.
