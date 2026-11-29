"""Crop-based subject-mask net: a box around the subject goes in, a corrected mask for that box comes out. Needs PyTorch.

    cd scripts && M=~/code/kestrel-test-photos/maskstick && $M/venv/bin/python -u -m maskstick.seg.crop_curve --out $M/own-crop

Why: half the held-out subjects are under 0.5 % of the frame, which a whole-frame net at 1024 px cannot see. Here the net works on a
256 px crop around the subject (the box plus 25 to 50 % context, jittered like an imperfect detector box), with the image, the classical
focus map and the no-model matte's start mask as inputs, and learns the owner's correction of the matte inside the box.
Training: the owner's pool masks only (empty masks have no box and are left out). Scoring: the frozen held-out 40, with (a) the true box,
an upper bound, and (b) a deliberately sloppy box (centre off by up to 30 %, size off by up to 40 %), the realistic number.
Outside the box the prediction is empty. Early stop after 160 masks if it is not clearly above the matte. Resumable (finished runs are files).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import torch
from PIL import Image

from .. import score as S
from ..matte.focus import focus_map
from . import augment
from .curve_report import SIZE_STRATA, by_size, mean
from .data import Sample, load_pool, nested_subsets
from .model import TinyUNet
from .train import loss_fn, pick_device

SIZE = 256


def bbox(mask: np.ndarray) -> tuple[float, float, float, float] | None:
    ys, xs = np.nonzero(mask)
    return None if len(ys) == 0 else (float(xs.min()), float(ys.min()), float(xs.max() + 1), float(ys.max() + 1))


def window(box, rng, *, pad=(0.25, 0.5), shift=0.2, scale=0.25) -> tuple[float, float, float]:
    """A square window (cx, cy, side) around `box` with context padding and a random shift and scale (an imperfect detector box)."""
    x0, y0, x1, y1 = box
    big = max(x1 - x0, y1 - y0)
    side = max(48.0, big * (1 + 2 * rng.uniform(*pad)) * math.exp(rng.uniform(-scale, scale)))
    return (x0 + x1) / 2 + rng.uniform(-shift, shift) * big, (y0 + y1) / 2 + rng.uniform(-shift, shift) * big, side


def cut(arr: np.ndarray, win, fill, *, rot: float = 0.0, flip: bool = False, nearest: bool = False) -> np.ndarray:
    """Resample a square window of an image-like array to SIZE x SIZE (one affine map; `fill` outside the photo)."""
    cx, cy, side = win
    k = side / SIZE
    c, s = math.cos(rot), math.sin(rot)
    fx = -1.0 if flip else 1.0
    a, b, d, e = c * fx * k, -s * k, s * fx * k, c * k
    coeffs = (a, b, cx - (a + b) * SIZE / 2, d, e, cy - (d + e) * SIZE / 2)
    return np.asarray(Image.fromarray(arr).transform((SIZE, SIZE), Image.AFFINE, coeffs, Image.NEAREST if nearest else Image.BILINEAR, fillcolor=fill))


def make_input(img_u8: np.ndarray, focus: np.ndarray, aux: np.ndarray) -> np.ndarray:
    return np.concatenate([augment.to_input(img_u8.astype(np.float32) / 255.0), ((focus - 0.3) / 0.3)[None], ((aux - 0.5) / 0.5)[None]]).astype(np.float32)


def train_batch(items, rng, n):
    xs, ys, ws = [], [], []
    for _ in range(n):
        s, focus, box = items[int(rng.integers(len(items)))]
        win = window(box, rng)
        rot, flip = math.radians(rng.uniform(-10, 10)), bool(rng.random() < 0.5)
        img = cut(s.image, win, (114, 114, 114), rot=rot, flip=flip)
        img = (augment.jitter(img, rng) * 255 + 0.5).astype(np.uint8)
        x = make_input(img, cut(focus, win, 0.0, rot=rot, flip=flip), cut(s.aux, win, 0.5, rot=rot, flip=flip))
        ys.append((cut(s.target, win, 0.0, rot=rot, flip=flip) >= 0.5).astype(np.float32)[None])
        ws.append(cut(s.weight, win, 0.0, rot=rot, flip=flip, nearest=True)[None])
        xs.append(x)
    return np.stack(xs), np.stack(ys), np.stack(ws)


def train(items, *, iters, seed, device, batch=12, lr=2e-3):
    torch.manual_seed(seed)
    model = TinyUNet(5, residual=True).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr, total_steps=iters, pct_start=0.1)
    ahead = 8
    with ThreadPoolExecutor(4) as pool:
        pending = [pool.submit(train_batch, items, np.random.default_rng([seed, i]), batch) for i in range(min(iters, ahead))]
        for it in range(iters):
            x, y, w = (torch.from_numpy(a).to(device) for a in pending[it].result())
            pending[it] = None
            pending.append(pool.submit(train_batch, items, np.random.default_rng([seed, it + ahead]), batch) if it + ahead < iters else None)
            model.train()
            opt.zero_grad(set_to_none=True)
            loss_fn(model(x), y, w).backward()
            opt.step()
            sched.step()
    return model


@torch.no_grad()
def predict_box(model, image, focus, aux, box, device) -> np.ndarray:
    """Full-frame probability: the net's mask inside the window around `box`, zero outside."""
    h, w = image.shape[:2]
    win = box
    x = torch.from_numpy(make_input(cut(image, win, (114, 114, 114)), cut(focus, win, 0.0), cut(aux, win, 0.5))[None]).to(device)
    model.eval()
    p = torch.sigmoid(model(x))[0, 0].float().cpu().numpy()
    cx, cy, side = win
    n = max(2, int(round(side)))
    patch = np.asarray(Image.fromarray(p).resize((n, n), Image.BILINEAR))
    out = np.zeros((h, w), np.float32)
    x0, y0 = int(round(cx - n / 2)), int(round(cy - n / 2))
    sx0, sy0, sx1, sy1 = max(0, -x0), max(0, -y0), min(n, w - x0), min(n, h - y0)
    if sx1 > sx0 and sy1 > sy0:
        out[y0 + sy0:y0 + sy1, x0 + sx0:x0 + sx1] = patch[sy0:sy1, sx0:sx1]
    return out


def summarise(rows: dict) -> dict:
    return {"iou": mean(r["iou"] for r in rows.values()), "f4": mean(r["f4"] for r in rows.values()), "f8": mean(r["f8"] for r in rows.values()),
            "by_size": by_size(rows)}


def main(argv=None) -> int:
    home = os.path.expanduser("~/code/kestrel-test-photos/maskstick")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=os.path.join(home, "own-crop"))
    ap.add_argument("--pool-manifest", default=os.path.join(home, "pool.json"))
    ap.add_argument("--pool-gt", default=os.path.join(home, "gt-pool-snap-265"))
    ap.add_argument("--heldout", default=os.path.join(home, "heldout.json"))
    ap.add_argument("--heldout-gt", default=os.path.join(home, "gt"))
    ap.add_argument("--pool-start", default=os.path.join(home, "pool-proposals", "matte-af"))
    ap.add_argument("--heldout-start", default=os.path.join(home, "proposals", "matte-af"))
    ap.add_argument("--ks", type=int, nargs="+", default=[40, 80, 160, 0])
    ap.add_argument("--seeds", type=int, nargs="+", default=[0, 1])
    ap.add_argument("--iters", type=int, default=2500)
    ap.add_argument("--smoke", action="store_true", help="3 iterations on 8 masks, one seed: a wiring check only")
    a = ap.parse_args(argv)
    os.makedirs(a.out, exist_ok=True)
    device = pick_device()
    pool = [s for s in load_pool(a.pool_manifest, a.pool_gt, a.heldout, start_dir=a.pool_start) if s.target.sum() > 0]
    focus = {s.key: focus_map(s.image.astype(np.float32) / 255.0).score for s in pool}
    truth, _ = S.load_ground_truth(a.heldout_gt)
    with open(a.heldout) as f:
        manifest = json.load(f)
    held = {}
    for p in manifest["photos"]:
        with Image.open(os.path.join(manifest["previews"], p["key"] + "_raw.jpg")) as im:
            img = np.asarray(im.convert("RGB"))
        held[p["key"]] = (img, focus_map(img.astype(np.float32) / 255.0).score, load_aux_for(a.heldout_start, p["key"], img.shape[:2]),
                          bbox(truth[p["key"]]["gt"] >= 192))
    refs = {n: S.score_source(n, os.path.join(home, "proposals", n), truth, "empty")["rows"] for n in ("shipped", "matte")}
    (a.ks, a.seeds, a.iters) = ([8], [0], 3) if a.smoke else (a.ks, a.seeds, a.iters)
    results = []
    for k in a.ks:
        for seed in a.seeds:
            name = f"crop-k{k or len(pool)}-seed{seed}"
            path = os.path.join(a.out, name + ".json")
            if os.path.exists(path) and not a.smoke:
                results.append(json.load(open(path)))
                continue
            order = nested_subsets(pool, seed)
            used = order[:k] if k else order
            items = [(s, focus[s.key], bbox(s.target)) for s in used]
            started = time.time()
            model = train(items, iters=a.iters, seed=seed, device=device)
            rec = {"name": name, "k": len(used), "seed": seed, "iters": a.iters, "minutes": round((time.time() - started) / 60, 1)}
            for mode, kw in (("gt", dict(pad=(0.375, 0.375), shift=0.0, scale=0.0)), ("jit", dict(pad=(0.25, 0.5), shift=0.3, scale=0.4))):
                folder = os.path.join(a.out, name + "-" + mode)
                os.makedirs(folder, exist_ok=True)
                rng = np.random.default_rng([99, seed])
                for key, (img, fo, aux, box) in held.items():
                    if box is None:
                        continue  # no subject in the truth: no box, empty mask (scored as such)
                    prob = predict_box(model, img, fo, aux, window(box, rng, **kw), device)
                    Image.fromarray((prob * 255 + 0.5).astype(np.uint8)).save(os.path.join(folder, key + ".png"))
                rec[mode] = summarise(S.score_source(name, folder, truth, "empty")["rows"])
            results.append(rec)
            if not a.smoke:
                with open(path, "w") as f:
                    json.dump(rec, f)
            print(f"{name}: true box IoU {rec['gt']['iou']:.3f}  sloppy box IoU {rec['jit']['iou']:.3f}  ({rec['minutes']} min)", flush=True)
        done = [r for r in results if r["k"] == (k or len(pool))]
        if k == 160 and len(done) == len(a.seeds) and not a.smoke:
            big = mean(r["jit"]["by_size"]["2 % or more"]["iou"] for r in done)
            matte_iou = summarise(refs["matte"])["iou"]
            if mean(r["jit"]["iou"] for r in done) < matte_iou and big < 0.59:
                with open(os.path.join(a.out, "STOPPED.md"), "w") as f:
                    f.write(f"Stopped after 160 masks: with sloppy boxes the crop net's IoU is {mean(r['jit']['iou'] for r in done):.3f} (matte {matte_iou:.3f}) and its 2%+ IoU is {big:.3f} (matte 0.59).\n")
                break
    write_report(a.out, results, refs)
    return 0


def load_aux_for(start_dir, key, shape):
    from .data import load_aux
    return load_aux(start_dir, key, shape)


def write_report(out, results, refs) -> None:
    ms, ss = summarise(refs["matte"]), summarise(refs["shipped"])
    labels = [l for l, *_ in SIZE_STRATA]
    lines = ["# Crop-based net on the frozen held-out 40", "",
             "Inputs: crop around the box, image + focus map + matte start; output the corrected mask in the box (empty outside). `true box` = the owner's own box (upper bound); `sloppy box` = centre off up to 30 %, size off up to 40 %. Mean of seeds.", "",
             "| source | IoU | F@4 | F@8 | " + " | ".join(f"{l} IoU" for l in labels) + " |", "|---|---|---|---|" + "---|" * len(labels),
             f"| matte alone | {ms['iou']:.3f} | {ms['f4']:.3f} | {ms['f8']:.3f} | " + " | ".join(f"{ms['by_size'][l]['iou']:.2f}" for l in labels) + " |",
             f"| shipped | {ss['iou']:.3f} | {ss['f4']:.3f} | {ss['f8']:.3f} | " + " | ".join(f"{ss['by_size'][l]['iou']:.2f}" for l in labels) + " |"]
    for k in sorted({r["k"] for r in results}):
        rs = [r for r in results if r["k"] == k]
        for mode, label in (("gt", "true box"), ("jit", "sloppy box")):
            lines.append(f"| crop net, {k} masks, {label} ({len(rs)} seeds) | {mean(r[mode]['iou'] for r in rs):.3f} | {mean(r[mode]['f4'] for r in rs):.3f} | {mean(r[mode]['f8'] for r in rs):.3f} | "
                         + " | ".join(f"{mean(r[mode]['by_size'][l]['iou'] for r in rs):.2f}" for l in labels) + " |")
    with open(os.path.join(out, "crop-curve.md"), "w") as f:
        f.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    raise SystemExit(main())
