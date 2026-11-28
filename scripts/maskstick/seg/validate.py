"""Tune the pilot on the POOL only: hold back a few of the pool's own masks, train on the rest, score the held-back ones. Needs PyTorch.

    cd scripts && python3 -m maskstick.seg.validate --variant rgb --iters 3000 --val 8 --seeds 0 1

This is where schedule, loss weights and input variants are chosen. The frozen held-out photos are never opened here (the loader refuses a
pool that overlaps them, and this module has no path to them), so choosing a configuration here cannot leak them into the learning curve.
"""
from __future__ import annotations

import argparse
import os
import time

import numpy as np

from .. import metrics as M
from .data import Sample, load_pool, nested_subsets
from .train import pick_device, predict, train


def gt_from_sample(s: Sample) -> np.ndarray:
    """The 8-bit ground truth the scorer expects (255 subject, 128 ignore, 0 background) from a pool sample."""
    return np.where(s.weight == 0, 128, np.where(s.target > 0.5, 255, 0)).astype(np.uint8)


def evaluate(model, samples: list[Sample], *, with_focus: bool, base_scale: float) -> dict:
    rows = []
    for s in samples:
        prob = predict(model, s.image, with_focus=with_focus, base_scale=base_scale)
        rows.append(M.score_pair(prob, gt_from_sample(s)))
    return {"iou": float(np.mean([r["iou"] for r in rows])), "f4": float(np.mean([r["f4"] for r in rows])), "f8": float(np.mean([r["f8"] for r in rows])),
            "pred_share": float(np.mean([r["pred_frac"] for r in rows])), "true_share": float(np.mean([r["subject_frac"] for r in rows]))}


def split(samples: list[Sample], n_val: int, seed: int) -> tuple[list[Sample], list[Sample]]:
    order = nested_subsets(samples, 1000 + seed)  # empties spread, so the validation part holds about its share
    return order[n_val:], order[:n_val]


def main(argv: list[str] | None = None) -> int:
    home = os.path.expanduser("~/code/kestrel-test-photos/maskstick")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pool-manifest", default=os.path.join(home, "pool.json"))
    ap.add_argument("--pool-gt", default=os.path.join(home, "gt-pool-snap-83"))
    ap.add_argument("--heldout", default=os.path.join(home, "heldout.json"), help="only to refuse overlap; its photos are never read")
    ap.add_argument("--variant", choices=["rgb", "rgb+focus"], default="rgb")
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
    pool = load_pool(a.pool_manifest, a.pool_gt, a.heldout)
    device = pick_device()
    focus = a.variant == "rgb+focus"
    results = []
    for seed in a.seeds:
        train_set, val_set = split(pool, a.val, seed)
        started = time.time()
        model = train(train_set, iters=a.iters, batch_size=a.batch, size=a.size, lr=a.lr, seed=seed, with_focus=focus, base_scale=a.base_scale,
                      device=device, pos_weight=a.pos_weight, p_subject=a.p_subject, log_every=0)
        fit = evaluate(model, train_set[: a.val], with_focus=focus, base_scale=a.base_scale)
        held = evaluate(model, val_set, with_focus=focus, base_scale=a.base_scale)
        results.append((fit, held))
        print(f"seed {seed}: trained on {len(train_set)} in {time.time() - started:.0f}s | train-side IoU {fit['iou']:.3f} F@4 {fit['f4']:.3f} | "
              f"pool-validation IoU {held['iou']:.3f} F@4 {held['f4']:.3f} F@8 {held['f8']:.3f} (predicts {held['pred_share'] * 100:.2f} % of the frame, truth {held['true_share'] * 100:.2f} %)", flush=True)
    print(f"MEAN {a.variant} iters={a.iters} lr={a.lr} pos_weight={a.pos_weight} p_subject={a.p_subject} size={a.size} scale={a.base_scale}: "
          f"train-side IoU {np.mean([r[0]['iou'] for r in results]):.3f} | pool-validation IoU {np.mean([r[1]['iou'] for r in results]):.3f} "
          f"F@4 {np.mean([r[1]['f4'] for r in results]):.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
