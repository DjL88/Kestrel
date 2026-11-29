"""Tune the pilot on the POOL only: hold back a few of the pool's own masks, train on the rest, score the held-back ones. Needs PyTorch.

    cd scripts && python3 -m maskstick.seg.validate --variant rgb --iters 3000 --val 8 --seeds 0 1

This is where schedule, loss weights and input variants are chosen. The frozen held-out photos are never opened here (the loader refuses a
pool that overlaps them, and this module has no path to them), so choosing a configuration here cannot leak them into the learning curve.
"""
from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np

from .. import metrics as M
from .data import Sample, load_pool, nested_subsets
from .train import parse_variant, pick_device, predict, train


def gt_from_sample(s: Sample) -> np.ndarray:
    """The 8-bit ground truth the scorer expects (255 subject, 128 ignore, 0 background) from a pool sample."""
    return np.where(s.weight == 0, 128, np.where(s.target > 0.5, 255, 0)).astype(np.uint8)


def evaluate(model, samples: list[Sample], *, with_focus: bool, base_scale: float, residual: bool = False) -> dict:
    rows = []
    for s in samples:
        prob = predict(model, s.image, with_focus=with_focus, base_scale=base_scale, aux=s.aux if residual else None)
        rows.append(M.score_pair(prob, gt_from_sample(s)))
    return {"iou": float(np.mean([r["iou"] for r in rows])), "f4": float(np.mean([r["f4"] for r in rows])), "f8": float(np.mean([r["f8"] for r in rows])),
            "pred_share": float(np.mean([r["pred_frac"] for r in rows])), "true_share": float(np.mean([r["subject_frac"] for r in rows]))}


def evaluate_start(samples: list[Sample]) -> dict:
    """The matte start mask itself against the pool's masks (the baseline the residual net must beat; a photo the matte declined counts as empty)."""
    rows = [M.score_pair(np.where(s.aux > 0.5, 1.0, 0.0).astype(np.float32) * (np.abs(s.aux - 0.5) > 1e-6), gt_from_sample(s)) for s in samples]
    return {"iou": float(np.mean([r["iou"] for r in rows])), "f4": float(np.mean([r["f4"] for r in rows])), "f8": float(np.mean([r["f8"] for r in rows]))}


def split(samples: list[Sample], n_val: int, seed: int) -> tuple[list[Sample], list[Sample]]:
    order = nested_subsets(samples, 1000 + seed)  # empties spread, so the validation part holds about its share
    return order[n_val:], order[:n_val]


def main(argv: list[str] | None = None) -> int:
    home = os.path.expanduser("~/code/kestrel-test-photos/maskstick")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pool-manifest", default=os.path.join(home, "pool.json"))
    ap.add_argument("--pool-gt", default=os.path.join(home, "gt-pool-snap-83"))
    ap.add_argument("--heldout", default=os.path.join(home, "heldout.json"), help="only to refuse overlap; its photos are never read")
    ap.add_argument("--variant", choices=["rgb", "rgb+focus", "residual", "residual+focus"], default="rgb")
    ap.add_argument("--pool-start-dir", default=os.path.join(home, "pool-proposals", "matte-af"), help="the clean matte masks the pool started from")
    ap.add_argument("--out", help="append each finished configuration to this JSON-lines file (a checkpoint)")
    ap.add_argument("--iters", type=int, default=2500)
    ap.add_argument("--lr", type=float, default=2e-3)
    ap.add_argument("--pos-weight", type=float, default=1.0)
    ap.add_argument("--p-subject", type=float, default=0.5)
    ap.add_argument("--size", type=int, default=192)
    ap.add_argument("--batch", type=int, default=12)
    ap.add_argument("--base-scale", type=float, default=1.0)
    ap.add_argument("--val", type=int, default=8)
    ap.add_argument("--seeds", type=int, nargs="+", default=[0])
    a = ap.parse_args(argv)
    focus, residual = parse_variant(a.variant)
    pool = load_pool(a.pool_manifest, a.pool_gt, a.heldout, start_dir=a.pool_start_dir if residual else None)
    device = pick_device()
    results = []
    for seed in a.seeds:
        train_set, val_set = split(pool, a.val, seed)
        started = time.time()
        model = train(train_set, iters=a.iters, batch_size=a.batch, size=a.size, lr=a.lr, seed=seed, with_focus=focus, base_scale=a.base_scale,
                      device=device, pos_weight=a.pos_weight, p_subject=a.p_subject, log_every=0, residual=residual)
        fit = evaluate(model, train_set[: a.val], with_focus=focus, base_scale=a.base_scale, residual=residual)
        held = evaluate(model, val_set, with_focus=focus, base_scale=a.base_scale, residual=residual)
        start = evaluate_start(val_set) if residual else None
        results.append((fit, held))
        print(f"seed {seed}: trained on {len(train_set)} in {time.time() - started:.0f}s | train-side IoU {fit['iou']:.3f} F@4 {fit['f4']:.3f} | "
              f"pool-validation IoU {held['iou']:.3f} F@4 {held['f4']:.3f} F@8 {held['f8']:.3f} (predicts {held['pred_share'] * 100:.2f} % of the frame, truth {held['true_share'] * 100:.2f} %)"
              + (f" | the matte start alone: IoU {start['iou']:.3f} F@4 {start['f4']:.3f}" if start else ""), flush=True)
        if a.out:
            with open(a.out, "a") as f:
                f.write(json.dumps({"variant": a.variant, "iters": a.iters, "lr": a.lr, "pos_weight": a.pos_weight, "p_subject": a.p_subject, "seed": seed,
                                    "train_n": len(train_set), "val_n": len(val_set), "fit": fit, "held": held, "start": start}) + "\n")
    print(f"MEAN {a.variant} iters={a.iters} lr={a.lr} pos_weight={a.pos_weight} p_subject={a.p_subject} size={a.size} scale={a.base_scale}: "
          f"train-side IoU {np.mean([r[0]['iou'] for r in results]):.3f} | pool-validation IoU {np.mean([r[1]['iou'] for r in results]):.3f} "
          f"F@4 {np.mean([r[1]['f4'] for r in results]):.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
