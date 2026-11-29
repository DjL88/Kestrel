"""Train the tiny U-Net from scratch on the owner's pool masks, and predict whole photos. Needs PyTorch.

    cd scripts && python3 -m maskstick.seg.train --pool-manifest M/pool.json --pool-gt M/gt-pool --heldout M/heldout.json \\
        --k 38 --seed 0 --variant rgb --iters 1200 --out M/own/test

Everything that matters is fixed in advance and never tuned on the held-out photos: the schedule has a set number of iterations (no
early stopping), the loss and learning rate are set here, and the held-out photos are opened only after training, to write predictions.
"""
from __future__ import annotations

import argparse
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

from . import augment
from .data import Sample, load_aux, load_pool, nested_subsets
from .model import TinyUNet, pad8, parameter_count


def parse_variant(name: str) -> tuple[bool, bool]:
    """(with_focus, residual) for a variant name: rgb, rgb+focus, residual, residual+focus. The residual variants are given the no-model
    matte's start mask and learn the correction to it (the owner painted over that start for half of the pool)."""
    if name not in ("rgb", "rgb+focus", "residual", "residual+focus"):
        raise ValueError(f"unknown variant {name!r}")
    return name.endswith("+focus"), name.startswith("residual")


def pick_device(name: str = "auto") -> torch.device:
    if name != "auto":
        return torch.device(name)
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def loss_fn(logits: torch.Tensor, y: torch.Tensor, w: torch.Tensor, pos_weight: float = 1.0) -> torch.Tensor:
    """Weighted BCE (ignored pixels have weight 0, subject pixels count `pos_weight` times) plus a soft Dice over the batch."""
    weight = w * (1 + (pos_weight - 1) * y)
    bce = (F.binary_cross_entropy_with_logits(logits, y, reduction="none") * weight).sum() / w.sum().clamp(min=1.0)
    p = torch.sigmoid(logits)
    inter = (p * y * w).sum()
    dice = 1 - (2 * inter + 1) / ((p * w).sum() + (y * w).sum() + 1)
    return bce + dice


def train(samples: list[Sample], *, iters: int = 2500, batch_size: int = 12, size: int = 192, lr: float = 2e-3, seed: int = 0,
          with_focus: bool = False, base_scale: float = 1.0, device: torch.device | None = None, workers: int = 4, log_every: int = 200,
          pos_weight: float = 1.0, p_subject: float = 0.5, norm: str = "bn", residual: bool = False) -> TinyUNet:
    """Random-init training with heavy augmentation. Deterministic given the seed (up to the device's own arithmetic)."""
    device = device or pick_device()
    torch.manual_seed(seed)
    if residual and any(s.aux is None for s in samples):
        raise ValueError("the residual variant needs the matte start mask for every training photo (load_pool(start_dir=...))")
    model = TinyUNet(3 + int(with_focus) + int(residual), norm=norm, residual=residual).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr, total_steps=iters, pct_start=0.1)

    def make(it: int):
        rng = np.random.default_rng([seed, it])
        return augment.batch(samples, rng, batch_size, size, with_focus=with_focus, base_scale=base_scale, p_subject=p_subject)

    started = time.time()
    recent: list[float] = []
    with ThreadPoolExecutor(workers) as pool:
        pending = [pool.submit(make, it) for it in range(min(iters, workers * 2))]
        for it in range(iters):
            x, y, w = pending[it].result()
            pending[it] = None
            if it + workers * 2 < iters:
                pending.append(pool.submit(make, it + workers * 2))
            else:
                pending.append(None)
            x, y, w = (torch.from_numpy(a).to(device) for a in (x, y, w))
            model.train()
            opt.zero_grad(set_to_none=True)
            loss = loss_fn(model(x), y, w, pos_weight)
            loss.backward()
            recent.append(loss.item())
            opt.step()
            sched.step()
            if log_every and (it % log_every == 0 or it == iters - 1):
                print(f"  iter {it:5d}/{iters} loss {np.mean(recent[-100:]):.3f} (mean of the last 100)  {time.time() - started:.0f}s", flush=True)
    return model


@torch.no_grad()
def predict(model: TinyUNet, image: np.ndarray, *, with_focus: bool = False, base_scale: float = 1.0, device: torch.device | None = None,
            aux: np.ndarray | None = None) -> np.ndarray:
    """Subject probability (float32 H x W, 0..1) for a whole uint8 photo, at the photo's own size. `base_scale` resizes the photo
    for the net (0.5 = half-size view, 2 = magnified), exactly as in training, and the answer is resized back."""
    device = device or next(model.parameters()).device
    h, w = image.shape[:2]
    if base_scale != 1.0:
        im = Image.fromarray(image).resize((max(8, round(w * base_scale)), max(8, round(h * base_scale))), Image.BILINEAR)
        image = np.asarray(im)
        if aux is not None:
            aux = np.asarray(Image.fromarray(aux).resize((image.shape[1], image.shape[0]), Image.BILINEAR))
    if model.residual and aux is None:
        aux = np.full(image.shape[:2], 0.5, np.float32)  # no start mask: "unknown"
    x = torch.from_numpy(augment.to_input(image.astype(np.float32) / 255.0, with_focus, aux)[None]).to(device)
    x, (ph, pw) = pad8(x)
    model.eval()
    prob = torch.sigmoid(model(x))[0, 0, :ph, :pw].float().cpu().numpy()
    if prob.shape != (h, w):
        prob = np.asarray(Image.fromarray(prob).resize((w, h), Image.BILINEAR))
    return np.clip(prob, 0, 1).astype(np.float32)


def write_predictions(model: TinyUNet, manifest: str, out_dir: str, *, with_focus: bool, base_scale: float, note: dict, start_dir: str | None = None) -> None:
    """Predict every photo in a manifest (the held-out set, after training) into <key>.png, with a clean PROVENANCE.json."""
    with open(manifest) as f:
        data = json.load(f)
    os.makedirs(out_dir, exist_ok=True)
    for p in data["photos"]:
        with Image.open(os.path.join(data["previews"], p["key"] + data.get("suffix", "_raw") + ".jpg")) as im:
            image = np.asarray(im.convert("RGB"))
        aux = load_aux(start_dir, p["key"], image.shape[:2]) if model.residual else None
        prob = predict(model, image, with_focus=with_focus, base_scale=base_scale, aux=aux)
        Image.fromarray((prob * 255 + 0.5).astype(np.uint8)).save(os.path.join(out_dir, p["key"] + ".png"))
    with open(os.path.join(out_dir, "PROVENANCE.json"), "w") as f:
        json.dump({"source": "own-tiny-unet", "clean": True, "reason": "trained from random initialisation on the owner's own hand-made masks only; "
                   "no pretrained weights, no third-party model output", **note}, f, indent=1)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pool-manifest", required=True)
    ap.add_argument("--pool-gt", required=True)
    ap.add_argument("--heldout", required=True, help="the held-out manifest: used only to refuse overlap and, after training, to write predictions")
    ap.add_argument("--k", type=int, default=0, help="train on the first k masks of a seeded nested order (0 = all)")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--variant", choices=["rgb", "rgb+focus", "residual", "residual+focus"], default="rgb")
    ap.add_argument("--pool-start-dir", help="the clean matte masks the pool started from (residual variants)")
    ap.add_argument("--heldout-start-dir", help="the same kind of matte masks for the held-out photos (residual variants)")
    ap.add_argument("--base-scale", type=float, default=1.0)
    ap.add_argument("--iters", type=int, default=2500)
    ap.add_argument("--device", default="auto")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    focus, residual = parse_variant(a.variant)
    samples = nested_subsets(load_pool(a.pool_manifest, a.pool_gt, a.heldout, start_dir=a.pool_start_dir if residual else None), a.seed)
    samples = samples[: a.k] if a.k else samples
    device = pick_device(a.device)
    print(f"training on {len(samples)} masks ({sum(s.target.sum() == 0 for s in samples)} with no subject), {a.variant}, base scale {a.base_scale}, {device}")
    model = train(samples, iters=a.iters, seed=a.seed, with_focus=focus, base_scale=a.base_scale, device=device, residual=residual)
    print(f"{parameter_count(model)} parameters")
    write_predictions(model, a.heldout, a.out, with_focus=focus, base_scale=a.base_scale,
                      note={"masks": len(samples), "seed": a.seed, "variant": a.variant, "base_scale": a.base_scale, "iters": a.iters},
                      start_dir=a.heldout_start_dir)
    torch.save(model.state_dict(), os.path.join(a.out, "weights.pt"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
