"""Heavy augmentation for a tiny net trained on a few dozen masks: numpy, scipy and Pillow only.

One crop is one affine resampling of the photo (scale, rotation, flip, position) so the image, the mask and the "counts" weight stay
in step; then colour, blur and noise are applied to the image alone. Anything the crop reaches outside the photo is ignored by the loss.
"""
from __future__ import annotations

import math

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

from .data import Sample

MEAN, STD = 0.5, 0.25


def crop(sample: Sample, rng: np.random.Generator, size: int = 256, *, scale: tuple[float, float] = (0.6, 1.6), base_scale: float = 1.0,
         p_subject: float = 0.7, max_rotation: float = 15.0, flip: bool = True, return_aux: bool = False):
    """(image uint8 size x size x 3, target float32, weight float32): a random magnified, rotated, flipped crop. With `return_aux`
    a fourth array, the sample's matte start moved the same way (0.5 outside the photo), is returned too.

    `base_scale` is how many output pixels one source pixel gets before the random `scale` (0.5 = a half-size view, 2 = a magnified one).
    With probability `p_subject` the crop is centred (with jitter) on a random subject pixel, otherwise anywhere in the photo.
    """
    h, w = sample.target.shape
    s = base_scale * math.exp(rng.uniform(math.log(scale[0]), math.log(scale[1])))
    theta = math.radians(rng.uniform(-max_rotation, max_rotation))
    fx = -1.0 if (flip and rng.random() < 0.5) else 1.0
    ys, xs = np.nonzero(sample.target > 0.5)
    if len(ys) and rng.random() < p_subject:
        i = int(rng.integers(len(ys)))
        jitter = size / (4 * s)
        cx, cy = xs[i] + rng.uniform(-jitter, jitter), ys[i] + rng.uniform(-jitter, jitter)
    else:
        cx, cy = rng.uniform(0, w), rng.uniform(0, h)
    c, sn = math.cos(theta), math.sin(theta)
    a, b = c * fx / s, -sn / s
    d, e = sn * fx / s, c / s
    half = size / 2
    coeffs = (a, b, cx - (a * half + b * half), d, e, cy - (d * half + e * half))
    img = Image.fromarray(sample.image).transform((size, size), Image.AFFINE, coeffs, Image.BILINEAR, fillcolor=(114, 114, 114))
    tgt = Image.fromarray(sample.target).transform((size, size), Image.AFFINE, coeffs, Image.BILINEAR, fillcolor=0.0)
    wgt = Image.fromarray(sample.weight).transform((size, size), Image.AFFINE, coeffs, Image.NEAREST, fillcolor=0.0)
    out = np.asarray(img), (np.asarray(tgt) >= 0.5).astype(np.float32), np.asarray(wgt, np.float32)
    if not return_aux:
        return out
    aux = Image.fromarray(sample.aux if sample.aux is not None else np.full((h, w), 0.5, np.float32)).transform(
        (size, size), Image.AFFINE, coeffs, Image.BILINEAR, fillcolor=0.5)
    return (*out, np.asarray(aux, np.float32))


def jitter(image: np.ndarray, rng: np.random.Generator, *, blur: float = 0.5, noise: float = 0.03) -> np.ndarray:
    """Colour, defocus-like blur and sensor-like noise on a uint8 image; returns float32 H x W x 3 in 0..1."""
    x = image.astype(np.float32) / 255.0
    x = x * rng.uniform(0.7, 1.3)                                                            # brightness
    mean = x.mean()
    x = (x - mean) * rng.uniform(0.7, 1.3) + mean                                            # contrast
    grey = x.mean(axis=2, keepdims=True)
    x = grey + (x - grey) * rng.uniform(0.6, 1.4)                                            # saturation
    x = x * rng.uniform(0.92, 1.08, size=3)[None, None, :]                                   # colour cast
    x = np.clip(x, 0, 1) ** rng.uniform(0.8, 1.25)                                           # gamma
    if rng.random() < blur:
        sigma = rng.uniform(0.5, 2.0)
        x = np.stack([ndi.gaussian_filter(x[..., k], sigma) for k in range(3)], axis=-1)
    if noise and rng.random() < 0.5:
        x = x + rng.normal(0, rng.uniform(0.0, noise), x.shape)
    return np.clip(x, 0, 1).astype(np.float32)


def to_input(image01: np.ndarray, with_focus: bool = False, aux: np.ndarray | None = None) -> np.ndarray:
    """float32 C x H x W for the net: normalised RGB, then (optionally) the classical focus score, then (optionally) the matte's start
    mask scaled to -1..1 (0 = unknown). The last channel is the one the residual net adds to its output as a prior."""
    chans = [(image01[..., k] - MEAN) / STD for k in range(3)]
    if with_focus:
        from ..matte.focus import focus_map
        chans.append((focus_map(image01).score - 0.3) / 0.3)
    if aux is not None:
        chans.append((aux - 0.5) / 0.5)
    return np.stack(chans).astype(np.float32)


def batch(samples: list[Sample], rng: np.random.Generator, n: int, size: int = 256, *, with_focus: bool = False, base_scale: float = 1.0,
          p_subject: float = 0.7, blur: float = 0.5) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """n random augmented crops from random samples: (X n x C x size x size, Y n x 1 x size x size, W n x 1 x size x size)."""
    xs, ys, ws = [], [], []
    for _ in range(n):
        sample = samples[int(rng.integers(len(samples)))]
        if sample.aux is not None:
            img, tgt, wgt, aux = crop(sample, rng, size, base_scale=base_scale, p_subject=p_subject, return_aux=True)
        else:
            (img, tgt, wgt), aux = crop(sample, rng, size, base_scale=base_scale, p_subject=p_subject), None
        xs.append(to_input(jitter(img, rng, blur=blur), with_focus, aux))
        ys.append(tgt[None])
        ws.append(wgt[None])
    return np.stack(xs), np.stack(ys), np.stack(ws)
