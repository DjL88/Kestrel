"""Learning-curve tables for the pilot net, from per-photo scores of runs on the frozen held-out photos. numpy only.

A run is one (variant, scale, number of training masks, seed). Rows are `score.score_source` rows (one per held-out photo). Reported:
the mean over photos of IoU, F@2/4/8 and strokes to fix, averaged over seeds with the spread across seeds, per training size, next to
reference sources (shipped, matte) on the same photos; and IoU by subject size, because half the held-out subjects are tiny.
"""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np

SIZE_STRATA = [("no subject", 0.0, 1e-12), ("under 0.5 % of frame", 1e-12, 0.005), ("0.5 to 2 %", 0.005, 0.02), ("2 % or more", 0.02, 2.0)]
COLUMNS = ["iou", "f2", "f4", "f8", "effort_strokes"]


def mean(values) -> float:
    v = [x for x in values if x is not None and not math.isnan(x)]
    return float(np.mean(v)) if v else float("nan")


def photo_means(rows: dict[str, dict], col: str) -> float:
    return mean(r[col] for r in rows.values())


def by_size(rows: dict[str, dict]) -> dict[str, dict]:
    out = {}
    for label, lo, hi in SIZE_STRATA:
        sel = [r for r in rows.values() if lo <= r["subject_frac"] < hi] if lo > 0 else [r for r in rows.values() if r["subject_frac"] == 0]
        out[label] = {"n": len(sel), **{c: mean(r[c] for r in sel) for c in ("iou", "f4")}}
    return out


def aggregate(runs: list[dict]) -> list[dict]:
    """One line per (variant, scale, k): mean over seeds of each column, and the min and max over seeds of IoU."""
    groups = defaultdict(list)
    for run in runs:
        groups[(run["variant"], run["scale"], run["k"])].append(run)
    lines = []
    for (variant, scale, k), rs in sorted(groups.items()):
        per_seed = {c: [photo_means(r["rows"], c) for r in rs] for c in COLUMNS}
        lines.append({"variant": variant, "scale": scale, "k": k, "seeds": len(rs),
                      **{c: mean(per_seed[c]) for c in COLUMNS},
                      "iou_min": float(np.min(per_seed["iou"])), "iou_max": float(np.max(per_seed["iou"]))})
    return lines


def fmt(v: float, d: int = 3) -> str:
    return "n/a" if v is None or (isinstance(v, float) and math.isnan(v)) else f"{v:.{d}f}"


def markdown(runs: list[dict], refs: dict[str, dict[str, dict]], n_photos: int) -> str:
    lines = ["# Pilot: tiny U-Net from scratch, learning curve on the frozen held-out photos", "",
             f"Scored on the {n_photos} held-out hand-fixed masks, a refusal counting as an empty mask. Each row is the mean over photos, then over seeds; "
             "`IoU range` is the lowest and highest seed. Nothing was tuned on these photos.", "",
             "| source | masks trained on | seeds | IoU | IoU range | F@2 | F@4 | F@8 | strokes to fix |", "|---|---|---|---|---|---|---|---|---|"]
    for name, rows in refs.items():
        lines.append(f"| {name} (reference) | none | | {fmt(photo_means(rows, 'iou'))} | | {fmt(photo_means(rows, 'f2'))} | {fmt(photo_means(rows, 'f4'))} | "
                     f"{fmt(photo_means(rows, 'f8'))} | {fmt(photo_means(rows, 'effort_strokes'), 1)} |")
    for line in aggregate(runs):
        label = f"own net, {line['variant']}, scale {line['scale']:g}"
        lines.append(f"| {label} | {line['k']} | {line['seeds']} | {fmt(line['iou'])} | {fmt(line['iou_min'], 2)} to {fmt(line['iou_max'], 2)} | "
                     f"{fmt(line['f2'])} | {fmt(line['f4'])} | {fmt(line['f8'])} | {fmt(line['effort_strokes'], 1)} |")
    biggest = max((r["k"] for r in runs), default=0)
    best = [r for r in runs if r["k"] == biggest]
    if best:
        lines += ["", f"## By subject size (held-out masks), own nets trained on {biggest} masks against the references", "",
                  "| subject size | photos | " + " | ".join(f"{n} IoU / F@4" for n in refs) + " | own net, all configurations IoU / F@4 |", "|---|---|" + "---|" * (len(refs) + 1)]
        sizes = {n: by_size(rows) for n, rows in refs.items()}
        own = defaultdict(list)
        for r in best:
            for label, v in by_size(r["rows"]).items():
                own[label].append(v)
        for label, *_ in SIZE_STRATA:
            n = next(iter(sizes.values()))[label]["n"] if sizes else next(iter(own[label]))["n"]
            cells = [f"{fmt(sizes[name][label]['iou'], 2)} / {fmt(sizes[name][label]['f4'], 2)}" for name in refs]
            cells.append(f"{fmt(mean(v['iou'] for v in own[label]), 2)} / {fmt(mean(v['f4'] for v in own[label]), 2)}")
            lines.append(f"| {label} | {n} | " + " | ".join(cells) + " |")
    return "\n".join(lines) + "\n"
