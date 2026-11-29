# Recipe predictor (research tooling, not wired into Auto or any screen)

InFlight's own colour and tone sense, trained locally on the owner's own edits. A small transparent model (ridge + boosted stumps, numpy only)
predicts bounded slider values from image measurements and EXIF. No outside model, no pretrained weights, no network.

Inputs (all kept OUTSIDE Git, never committed): the owner-pairs previews and `fits.jsonl`, the real-eval `ranked.json` and `dates.json`.
Outputs go to a local folder (`~/code/kestrel-test-photos/colour-sense/`): `table.json`, `preds.json`, `render.json`, `tables.md`, `REPORT.md`, and the
trained `coefficients.local.json`. Never commit those.

```bash
D=~/code/kestrel-test-photos
python3 scripts/recipe-predictor/build_table.py $D/owner-pairs $D/real-eval $D/colour-sense   # features + targets + tiers + dates
python3 scripts/recipe-predictor/loso.py $D/colour-sense                                       # leave-one-shoot-out predictions (about 3 min)
python3 scripts/recipe-predictor/add_selected.py $D/colour-sense                               # the evidence-based slider subset
npx tsx scripts/recipe-predictor/renderEval.ts $D/owner-pairs $D/colour-sense                  # render with the app's own tone maths; scores current Auto too
python3 scripts/recipe-predictor/analyse.py $D/colour-sense > $D/colour-sense/tables.md
python3 scripts/recipe-predictor/fit_final.py $D/colour-sense                                  # writes coefficients.local.json
```

`src/core/recipePredictor.ts` reads that coefficient file: `predictRecipe(model, measurements, strength)` returns bounded values, or "unknown" if any
measurement is missing. Python and TypeScript were checked to give identical numbers on a real row. Feature extraction exists only in `features.py` so far.

Needs numpy and Pillow (already on the Mac venv). Not part of the CI Python job.
