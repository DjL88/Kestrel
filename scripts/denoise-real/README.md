# denoise-real

Real-camera check of InFlight's own denoise core (`src/core/ownDenoise*.ts`). Reads RAW files only, writes numbers and 100% contact sheets. No photos, paths or results live in Git: the selection file and outputs stay outside the repository.

```bash
cd crates/kestrel-raw && cargo build --release --example develop_full16   # full-size 16-bit develop, Nikon HE/HE* included
npx tsx scripts/denoise-real/run.ts --selection <selection.json> --develop <path to develop_full16> --out <folder> --work <scratch folder> --jobs 1 --threads 10
npx tsx scripts/denoise-real/report.ts --out <folder> --target <folder>/REPORT.md
```

`selection.json`: an array of `{ id, camera, iso, shutter, f, path, role, group, partner? }` (`role` is `burst-a`, `burst-b`, `single-high` or `control-low`; a `burst-a` entry names its adjacent frame in `partner`). Use opaque ids, never file names. A full-size frame needs about 1 GB of memory per job and a Z 8 frame takes about 8 minutes of CPU for all six variants.

What is measured (see the header of `run.ts` and the method section of the report): noise before and after in flat blocks, fine detail and edge contrast kept (the core's own guard measure), overshoot, colour drift, flat-block plateaus, runtime and peak memory, and agreement between the blind noise model and the frame-difference noise of burst pairs.

Speed. `--threads N` spreads each frame's tiles over N worker threads (`pool.ts`, `poolWorker.ts`; the result is value-for-value the single-thread result), so use `--jobs 1 --threads <cores>` for timings, not several jobs side by side. `bench.ts` times the core on a synthetic noisy frame with no photos: `npx tsx scripts/denoise-real/bench.ts --mp 45 --threads 10` (add `--search fast` for the preview path, `--truth` for the error against the noise-free scene, `--save f` / `--compare f` to compare against an earlier output).
