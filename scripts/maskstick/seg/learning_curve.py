"""Run the pilot's learning curve: train on 10, 20, ... masks, predict the held-out photos, score with score.py. Needs PyTorch.

    cd scripts && python3 -m maskstick.seg.learning_curve --out M/own \\
        --reference shipped=M/proposals/shipped --reference matte=M/proposals/matte

Defaults assume the maskstick folder (M = ~/code/kestrel-test-photos/maskstick). The held-out masks are used only to SCORE finished runs.
A run that already has predictions is reused unless --force. Writes learning-curve.md and learning-curve.json into --out.
"""
from __future__ import annotations

import argparse
import itertools
import json
import os

from .. import score as S
from . import curve_report
from .data import load_pool, nested_subsets


def finished_runs(out: str) -> list[dict]:
    """Every run folder in `out` with its predictions and provenance note (written by train.write_predictions)."""
    runs = []
    for name in sorted(os.listdir(out)) if os.path.isdir(out) else []:
        note_path = os.path.join(out, name, "PROVENANCE.json")
        if os.path.exists(note_path):
            with open(note_path) as f:
                note = json.load(f)
            if "variant" in note:
                runs.append({"name": name, "variant": note["variant"], "scale": note["base_scale"], "k": note["masks"], "seed": note["seed"]})
    return runs


def main(argv: list[str] | None = None) -> int:
    home = os.path.expanduser("~/code/kestrel-test-photos/maskstick")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pool-manifest", default=os.path.join(home, "pool.json"))
    ap.add_argument("--pool-gt", default=os.path.join(home, "gt-pool-snap-83"), help="a frozen snapshot of the owner's pool masks (the live folder keeps changing while the owner labels)")
    ap.add_argument("--heldout", default=os.path.join(home, "heldout.json"))
    ap.add_argument("--heldout-gt", default=os.path.join(home, "gt"))
    ap.add_argument("--out", default=os.path.join(home, "own"))
    ap.add_argument("--reference", action="append", default=[], metavar="NAME=DIR")
    ap.add_argument("--pool-start-dir", default=os.path.join(home, "pool-proposals", "matte-af"), help="clean matte masks the pool started from (residual variants)")
    ap.add_argument("--heldout-start-dir", default=os.path.join(home, "proposals", "matte-af"), help="the same kind of masks for the held-out photos (residual variants)")
    ap.add_argument("--ks", type=int, nargs="+", default=[10, 20, 0], help="training sizes (0 = every mask)")
    ap.add_argument("--seeds", type=int, nargs="+", default=[0, 1, 2])
    ap.add_argument("--variants", nargs="+", default=["rgb", "rgb+focus"], choices=["rgb", "rgb+focus", "residual", "residual+focus"])
    ap.add_argument("--scales", type=float, nargs="+", default=[1.0], help="base scale: 0.5 half-size view, 1 native, 2 magnified")
    ap.add_argument("--iters", type=int, default=2500)
    ap.add_argument("--device", default="auto")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--report-only", action="store_true", help="train nothing: score every finished run found in --out and write the report")
    a = ap.parse_args(argv)

    truth, _ = S.load_ground_truth(a.heldout_gt)
    runs = []
    if a.report_only:
        for run in finished_runs(a.out):
            run["rows"] = S.score_source(run["name"], os.path.join(a.out, run["name"]), truth, missing="empty")["rows"]
            runs.append(run)
        plan = []
    else:
        from .train import parse_variant, pick_device, train, write_predictions  # imports torch
        device = pick_device(a.device)
        plan = list(itertools.product(a.variants, a.scales, a.ks, a.seeds))
    for variant, scale, k, seed in plan:
        focus, residual = parse_variant(variant)
        pool = nested_subsets(load_pool(a.pool_manifest, a.pool_gt, a.heldout, start_dir=a.pool_start_dir if residual else None), seed)
        used = pool[:k] if k else pool
        name = f"own-{variant}-x{scale:g}-k{len(used)}-seed{seed}"
        folder = os.path.join(a.out, name)
        if a.force or not os.path.exists(os.path.join(folder, "PROVENANCE.json")):
            print(f"{name}: training on {len(used)} masks", flush=True)
            model = train(used, iters=a.iters, seed=seed, with_focus=focus, base_scale=scale, device=device, residual=residual)
            write_predictions(model, a.heldout, folder, with_focus=focus, base_scale=scale, start_dir=a.heldout_start_dir,
                              note={"masks": len(used), "seed": seed, "variant": variant, "base_scale": scale, "iters": a.iters})
        rows = S.score_source(name, folder, truth, missing="empty")["rows"]
        runs.append({"name": name, "variant": variant, "scale": scale, "k": len(used), "seed": seed, "rows": rows})
        print(f"{name}: IoU {curve_report.photo_means(rows, 'iou'):.3f}  F@4 {curve_report.photo_means(rows, 'f4'):.3f}", flush=True)
    refs = {}
    for spec in a.reference:
        label, _, folder = spec.partition("=")
        refs[label] = S.score_source(label, os.path.expanduser(folder), truth, missing="empty")["rows"]
    with open(a.heldout) as f:
        backgrounds = {p["key"]: "defocused background (focus statistic)" if p.get("likely_defocused") else "sharp or busy background (focus statistic)"
                       for p in json.load(f)["photos"]}
    text = curve_report.markdown(runs, refs, len(truth), backgrounds)
    print(text)
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "learning-curve.md"), "w") as f:
        f.write(text)
    with open(os.path.join(a.out, "learning-curve.json"), "w") as f:
        json.dump({"runs": [{k: v for k, v in r.items() if k != "rows"} | {"summary": {c: curve_report.photo_means(r["rows"], c) for c in curve_report.COLUMNS}} for r in runs],
                   "aggregate": curve_report.aggregate(runs)}, f, indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
