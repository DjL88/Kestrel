"""The training pool for the pilot net: owner photos with the owner's hand-made masks, and nothing else.

Never the held-out photos: `load_pool` refuses a pool that shares a photo with the held-out manifest, and refuses masks that did not
come from a clean start (a start from the shipped U2-Net-P mask or any third-party model would make unchanged saves copies of it).
"""
from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass

import numpy as np
from PIL import Image

FG_MIN = 192
BAND_MIN = 65


@dataclass
class Sample:
    key: str
    image: np.ndarray    # uint8 H x W x 3
    target: np.ndarray   # float32 H x W, 1 = subject
    weight: np.ndarray   # float32 H x W, 0 = ignore ("can't tell"), 1 = counts
    start_source: str
    unchanged: bool
    #: The no-model matte's starting mask for this photo (float32 H x W, 0..1), 0.5 everywhere where the matte declined ("unknown").
    #: Only loaded when `load_pool` is given a start folder; used by the residual variant, which learns the owner's correction of it.
    aux: np.ndarray | None = None

    @property
    def subject_share(self) -> float:
        return float(self.target.mean())


class PoolError(ValueError):
    """The pool would let held-out photos or a third-party model's output into training."""


def _read_json(path: str) -> dict:
    with open(path) as f:
        return json.load(f)


def load_pool(manifest: str, gt_dir: str, heldout_manifest: str, *, allow_unlabelled_provenance: bool = False, start_dir: str | None = None) -> list[Sample]:
    """Every saved (status ok) pool photo with its mask. Skipped photos are left out. Empty masks are kept: they are 'no subject' examples."""
    pool = _read_json(manifest)
    held = _read_json(heldout_manifest)
    held_keys = {p["key"] for p in held["photos"]}
    pool_keys = {p["key"] for p in pool["photos"]}
    if pool.get("role") != "training-pool":
        raise PoolError("not a training-pool manifest")
    if pool_keys & held_keys:
        raise PoolError(f"{len(pool_keys & held_keys)} pool photos are in the held-out set")
    if pool.get("excluded_heldout_sha256") not in (None, held.get("keys_sha256")):
        raise PoolError("the pool was built against a different held-out set")
    out: list[Sample] = []
    for name in sorted(os.listdir(gt_dir)):
        if not name.endswith(".json"):
            continue
        key = name[:-5]
        meta = _read_json(os.path.join(gt_dir, name))
        if key in held_keys:
            raise PoolError(f"{key} is a held-out photo")
        if key not in pool_keys:
            raise PoolError(f"{key} is not in the pool manifest")
        if meta.get("status") != "ok":
            continue
        prov = meta.get("start_provenance")
        if not (prov and prov.get("clean") is True) and not allow_unlabelled_provenance:
            raise PoolError(f"{key}: its start was not recorded as clean")
        with Image.open(os.path.join(pool["previews"], key + pool.get("suffix", "_raw") + ".jpg")) as im:
            image = np.asarray(im.convert("RGB"))
        with Image.open(os.path.join(gt_dir, key + ".png")) as m:
            label = np.asarray(m.convert("L"))
        if label.shape != image.shape[:2]:
            raise PoolError(f"{key}: mask {label.shape} and photo {image.shape[:2]} differ in size")
        target = (label >= FG_MIN).astype(np.float32)
        weight = np.where((label >= BAND_MIN) & (label < FG_MIN), 0.0, 1.0).astype(np.float32)
        out.append(Sample(key, image, target, weight, meta.get("start_source") or "blank", bool(meta.get("unchanged")), aux=load_aux(start_dir, key, label.shape)))
    return out


def load_aux(start_dir: str | None, key: str, shape: tuple[int, int]) -> np.ndarray | None:
    """The matte's starting mask for a photo from `start_dir` (a clean source folder), or a flat 0.5 where it made none. None without a folder."""
    if start_dir is None:
        return None
    path = os.path.join(start_dir, key + ".png")
    if not os.path.exists(path):
        return np.full(shape, 0.5, np.float32)
    with Image.open(path) as im:
        a = np.asarray(im.convert("L"), np.float32) / 255.0
    if a.shape != shape:
        a = np.asarray(Image.fromarray(a).resize((shape[1], shape[0]), Image.BILINEAR))
    return a


def nested_subsets(samples: list[Sample], seed: int) -> list[Sample]:
    """The samples in a fixed, seed-dependent order such that the first k are a subset of the first k + 1 (so a learning curve
    on k = 10, 20, ... is nested) and 'no subject' photos are spread evenly through the order rather than bunched."""
    def h(s: Sample) -> str:
        return hashlib.sha256(f"{seed}:{s.key}".encode()).hexdigest()
    empty = sorted((s for s in samples if s.target.sum() == 0), key=h)
    full = sorted((s for s in samples if s.target.sum() > 0), key=h)
    n, e = len(samples), len(empty)
    order: list[Sample] = []
    ei = fi = 0
    for i in range(n):
        if ei < e and (i + 1) * e // n > ei:  # an empty one whenever the running share falls behind
            order.append(empty[ei])
            ei += 1
        elif fi < len(full):
            order.append(full[fi])
            fi += 1
        else:
            order.append(empty[ei])
            ei += 1
    return order
