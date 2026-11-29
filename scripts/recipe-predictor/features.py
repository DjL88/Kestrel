"""Image + EXIF measurements for the recipe predictor. Pure numpy/PIL, no model, no network.

Input: one camera-default-render preview (the camera's embedded JPEG) per photo. Output: a flat dict of
numbers per photo. Nothing here reads or writes originals; callers keep previews and outputs outside Git.
The neutral/background colour measures are the 'subject-aware cast judge' inputs: a cast is read from the
border ring and from low-chroma blocks, never from the whole-frame mean, so an orange kingfisher is not a cast.
"""
from __future__ import annotations
import math
import numpy as np
from PIL import Image

PCTS = (1, 5, 10, 25, 50, 75, 90, 95, 99)
BLOCK = 16


def _srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _oklab(rgb: np.ndarray) -> np.ndarray:
    """rgb: (...,3) in 0..1 gamma-encoded sRGB -> Oklab (L,a,b)."""
    lin = _srgb_to_linear(rgb)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    l = np.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    m = np.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    s = np.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return np.stack([0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
                     1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                     0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s], axis=-1)


def _blocks(a: np.ndarray, size: int = BLOCK) -> np.ndarray:
    h, w = a.shape[:2]
    h2, w2 = h - h % size, w - w % size
    a = a[:h2, :w2]
    return a.reshape(h2 // size, size, w2 // size, size, *a.shape[2:])


def image_features(path: str, max_side: int = 640) -> dict[str, float]:
    im = Image.open(path).convert('RGB')
    im.thumbnail((max_side, max_side), Image.BILINEAR)
    rgb = np.asarray(im, dtype=np.float32) / 255.0
    luma = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)  # display-referred
    lab = _oklab(rgb)
    chroma = np.hypot(lab[..., 1], lab[..., 2])
    out: dict[str, float] = {}
    for p, v in zip(PCTS, np.percentile(luma, PCTS)):
        out[f'l_p{p:02d}'] = float(v)
    out['l_mean'] = float(luma.mean())
    out['l_std'] = float(luma.std())
    out['clip_hi'] = float((rgb.max(axis=2) >= 0.98).mean())
    out['clip_lo'] = float((luma <= 0.02).mean())
    out['dark_share'] = float((luma < 0.12).mean())
    out['bright_share'] = float((luma > 0.75).mean())

    # Noise: residual after a 3x3 box blur, read only where the frame is flat (lowest-gradient blocks).
    pad = np.pad(luma, 1, mode='edge')
    box = sum(pad[i:i + luma.shape[0], j:j + luma.shape[1]] for i in range(3) for j in range(3)) / 9.0
    resid = np.abs(luma - box)
    gy, gx = np.gradient(box)
    grad = np.hypot(gx, gy)
    bg, br = _blocks(grad), _blocks(resid)
    bgrad = bg.mean(axis=(1, 3)).ravel()
    bres = br.mean(axis=(1, 3)).ravel()
    flat = bgrad <= np.percentile(bgrad, 30)
    out['noise_log'] = float(math.log10(max(1e-5, np.median(bres[flat]))))

    # Detail (in-focus textured area) as a stand-in for the subject; no detector is run here.
    detail = bgrad >= max(np.percentile(bgrad, 80), 2.5 * np.median(bgrad[flat]) + 1e-4)
    out['detail_share'] = float(detail.mean())
    bl = _blocks(luma).mean(axis=(1, 3)).ravel()
    out['detail_l'] = float(np.median(bl[detail])) if detail.any() else out['l_p50']
    out['detail_minus_frame'] = out['detail_l'] - out['l_p50']
    out['bg_l'] = float(np.median(bl[~detail])) if (~detail).any() else out['l_p50']

    # Border ring (outer 12%) = background colour; low-chroma blocks = neutral colour. Oklab a (green-red), b (blue-yellow).
    h, w = luma.shape
    ring = np.zeros((h, w), dtype=bool)
    mh, mw = int(h * 0.12), int(w * 0.12)
    ring[:mh, :] = ring[-mh:, :] = True
    ring[:, :mw] = ring[:, -mw:] = True
    out['ring_l'] = float(luma[ring].mean())
    out['ring_a'] = float(lab[..., 1][ring].mean())
    out['ring_b'] = float(lab[..., 2][ring].mean())
    out['ring_chroma'] = float(chroma[ring].mean())
    ba = _blocks(lab[..., 1]).mean(axis=(1, 3)).ravel()
    bb = _blocks(lab[..., 2]).mean(axis=(1, 3)).ravel()
    bc = np.hypot(ba, bb)
    mid = (bl > 0.12) & (bl < 0.9)
    pool = mid & (bc <= np.percentile(bc[mid], 30)) if mid.sum() > 20 else np.ones_like(mid)
    out['neutral_a'] = float(ba[pool].mean())
    out['neutral_b'] = float(bb[pool].mean())
    out['neutral_share'] = float(pool.mean())
    out['frame_a'] = float(lab[..., 1].mean())
    out['frame_b'] = float(lab[..., 2].mean())
    out['chroma_mean'] = float(chroma.mean())
    out['chroma_p90'] = float(np.percentile(chroma, 90))
    out['detail_chroma'] = float(np.median(bc[detail])) if detail.any() else out['chroma_mean']
    # Warm/cool imbalance of the whole frame vs the neutral part (R-B over R+B on linear light).
    lin = _srgb_to_linear(rgb)
    out['frame_rb'] = float((lin[..., 0].mean() - lin[..., 2].mean()) / max(1e-4, lin[..., 0].mean() + lin[..., 2].mean()))
    return out


def exif_features(rec: dict, days_since_start: float | None) -> dict[str, float]:
    iso = float(rec.get('iso') or 100)
    et = float(rec.get('et') or 1 / 500)
    return {
        'log2_iso': math.log2(max(iso, 1.0)),
        'log2_shutter': math.log2(max(et, 1e-6)),
        'aperture': float(rec.get('f') or 5.6),
        'ev_comp': float(rec.get('ev') or 0.0),
        'log2_focal': math.log2(max(float(rec.get('focal') or 100), 1.0)),
        'is_z8': 1.0 if 'Z 8' in str(rec.get('model') or '') else 0.0,
        'recency': float(days_since_start if days_since_start is not None else 0.0) / 365.0,
    }
