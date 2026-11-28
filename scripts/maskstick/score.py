#!/usr/bin/env python3
"""Score one or more mask sources against hand-fixed masks.

    cd scripts && python3 -m maskstick.score --gt DIR --source shipped=DIR --source matte=DIR \
        --compare matte shipped --out report/

Folders hold one 8-bit grey PNG per photo, named <key>.png. A ground-truth folder may also hold <key>.json written by
the fixer (status, start_source, seconds). Predictions are any size with the photo's aspect; they are resized to the
ground truth. Nothing is uploaded and nothing outside --out is written.

Two things a head-to-head against fixed masks cannot settle by itself, and so are reported next to it:
  * a photo saved with zero strokes makes its START source look perfect (the mask was accepted as the truth), so the report
    gives the accept-unchanged rate per start source and repeats the paired comparison without those photos;
  * `--picks DIR --manifest heldout.json` reads the blind A/B picks (picker.py) and gives win rates with a sign-test interval
    per stratum: the comparison that does not depend on where each photo started.
`--gt`/`--source` and `--picks` can be used together or alone.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import sys

import numpy as np
from PIL import Image

from . import metrics as M

METRIC_COLUMNS = ["iou", "soft_iou", "f2", "f4", "f8", "effort_strokes", "effort_regions"]
HIGHER_IS_BETTER = {"effort_strokes": False, "effort_regions": False}


def read_gray(path: str) -> np.ndarray:
    with Image.open(path) as im:
        return np.asarray(im.convert("L"))


def load_ground_truth(gt_dir: str) -> tuple[dict[str, dict], list[str]]:
    """({key: {'gt': uint8 array, 'meta': dict}}, skipped keys). Photos the owner marked skip are left out and listed."""
    out: dict[str, dict] = {}
    skipped: list[str] = []
    for name in sorted(os.listdir(gt_dir)):
        if not name.endswith(".png"):
            continue
        key = name[:-4]
        meta_path = os.path.join(gt_dir, key + ".json")
        meta = {}
        if os.path.exists(meta_path):
            with open(meta_path) as f:
                meta = json.load(f)
        if meta.get("status") == "skip":
            skipped.append(key)
            continue
        out[key] = {"gt": read_gray(os.path.join(gt_dir, name)), "meta": meta}
    return out, skipped


def is_unchanged(meta: dict) -> bool:
    """Saved without a single stroke: the start mask was accepted as it was (or, with a blank start, nothing was painted)."""
    return meta.get("status", "ok") == "ok" and meta.get("strokes") == 0


def score_source(name: str, pred_dir: str, truth: dict[str, dict], missing: str = "error") -> dict:
    """Per-photo rows for one source. `missing` is 'error' (stop), 'skip' (leave the photo out) or 'empty' (score as an empty mask)."""
    rows: dict[str, dict] = {}
    absent: list[str] = []
    for key, item in truth.items():
        path = os.path.join(pred_dir, key + ".png")
        if not os.path.exists(path):
            absent.append(key)
            if missing == "error":
                raise FileNotFoundError(f"{name}: no mask for {key} in {pred_dir} (use --missing skip|empty)")
            if missing == "skip":
                continue
            alpha = np.zeros(item["gt"].shape, np.float32)
        else:
            alpha = read_gray(path).astype(np.float32) / 255.0
        row = M.score_pair(alpha, item["gt"])
        start = item["meta"].get("start_source")
        row["anchored"] = start == name  # the owner began from this source's own mask: its score is flattered
        row["unchanged"] = is_unchanged(item["meta"])
        if "seconds" in item["meta"]:
            row["owner_seconds"] = item["meta"]["seconds"]
        rows[key] = row
    return {"name": name, "rows": rows, "missing": absent}


def summarise(rows: dict[str, dict]) -> dict:
    out: dict = {"n": len(rows)}
    for col in METRIC_COLUMNS:
        out[col] = M.mean_or_nan([r[col] for r in rows.values()])
    out["f_mean"] = M.mean_or_nan([(r["f2"] + r["f4"] + r["f8"]) / 3 for r in rows.values()])
    fresh = {k: r for k, r in rows.items() if not r["anchored"]}
    out["n_unanchored"] = len(fresh)
    for col in ("iou", "f4", "effort_strokes"):
        out[col + "_unanchored"] = M.mean_or_nan([r[col] for r in fresh.values()])
    return out


def bootstrap_difference(a: dict[str, dict], b: dict[str, dict], column: str, rounds: int = 4000, seed: int = 1) -> dict:
    """Paired difference a - b on the photos both have, with a percentile bootstrap 95 % interval and win/loss counts."""
    keys = sorted(set(a) & set(b))
    d = np.array([a[k][column] - b[k][column] for k in keys], dtype=float)
    if len(d) == 0:
        return {"n": 0, "mean": float("nan"), "lo": float("nan"), "hi": float("nan"), "wins": 0, "losses": 0, "ties": 0}
    rng = random.Random(seed)
    means = sorted(sum(d[rng.randrange(len(d))] for _ in range(len(d))) / len(d) for _ in range(rounds))
    better_is_higher = HIGHER_IS_BETTER.get(column, True)
    wins = int((d > 1e-9).sum() if better_is_higher else (d < -1e-9).sum())
    losses = int((d < -1e-9).sum() if better_is_higher else (d > 1e-9).sum())
    return {"n": len(d), "mean": float(d.mean()), "lo": means[int(0.025 * rounds)], "hi": means[int(0.975 * rounds) - 1],
            "wins": wins, "losses": losses, "ties": len(d) - wins - losses}


def spearman(x: list[float], y: list[float]) -> float:
    if len(x) < 4:
        return float("nan")
    rx = np.argsort(np.argsort(x)).astype(float)
    ry = np.argsort(np.argsort(y)).astype(float)
    if rx.std() == 0 or ry.std() == 0:
        return float("nan")
    return float(np.corrcoef(rx, ry)[0, 1])


def effort_check(rows: dict[str, dict]) -> dict:
    """Does the effort proxy track the owner's real seconds? Only rows the owner started from this source qualify."""
    pairs = [(r["effort_strokes"], r["owner_seconds"]) for r in rows.values() if r["anchored"] and "owner_seconds" in r]
    return {"n": len(pairs), "spearman": spearman([p[0] for p in pairs], [p[1] for p in pairs]) if pairs else float("nan")}


def af_on_subject(truth: dict[str, dict], af: dict[str, dict]) -> dict:
    """How often the camera's AF box lies on the owner's subject: its centre inside, and the average share of the box inside.
    Only photos with a usable AF box (see afpoints.py) and a fixed mask count; the rest are listed by reason."""
    from . import afpoints as AF
    from . import metrics as MM
    centre, share, reasons = [], [], {}
    for key, item in truth.items():
        record = af.get(key)
        if record is None:
            continue
        subject, _ = MM.split_ground_truth(item["gt"])
        area, why = AF.area_for_preview(record, subject.shape[1], subject.shape[0])
        if area is None:
            reasons[why] = reasons.get(why, 0) + 1
            continue
        stats = AF.box_stats(area, subject)
        centre.append(stats["centre_inside"])
        share.append(stats["share_inside"])
    return {"n": len(centre), "centre_inside": float(np.mean(centre)) if centre else float("nan"),
            "share_inside": float(np.mean(share)) if share else float("nan"), "unusable": reasons}


def unchanged_report(truth: dict[str, dict]) -> dict:
    """Per start source: photos started from it, saved unchanged, the rate, and the owner's median seconds."""
    groups: dict[str, dict] = {}
    for item in truth.values():
        meta = item["meta"]
        g = groups.setdefault(meta.get("start_source") or "blank", {"started": 0, "unchanged": 0, "seconds": []})
        g["started"] += 1
        g["unchanged"] += int(is_unchanged(meta))
        if isinstance(meta.get("seconds"), (int, float)):
            g["seconds"].append(float(meta["seconds"]))
    return {name: {"started": g["started"], "unchanged": g["unchanged"], "rate": g["unchanged"] / g["started"],
                   "median_seconds": float(np.median(g["seconds"])) if g["seconds"] else float("nan")} for name, g in sorted(groups.items())}


def empty_subject(truth: dict[str, dict], tiny: float = 0.0005) -> dict:
    """Fixed masks with no subject pixels at all, and with almost none (under `tiny` of the frame): the owner should confirm them."""
    exact, small = [], []
    for key, item in truth.items():
        subject, _ = M.split_ground_truth(item["gt"])
        share = float(np.count_nonzero(subject)) / subject.size
        if share == 0:
            exact.append(key)
        elif share < tiny:
            small.append(key)
    return {"empty": sorted(exact), "tiny": sorted(small), "tiny_threshold": tiny}


def pick_strata(manifest: dict) -> dict[str, set[str]]:
    """Photo sets to report win rates on: everything, then by focus statistic and by lens."""
    photos = manifest["photos"]
    strata = {"all photos": {p["key"] for p in photos},
              "defocused background (focus statistic)": {p["key"] for p in photos if p.get("likely_defocused")},
              "sharp or busy background (focus statistic)": {p["key"] for p in photos if not p.get("likely_defocused")}}
    for group in sorted({p.get("lens_group") for p in photos if p.get("lens_group")}):
        strata[f"lens: {group}"] = {p["key"] for p in photos if p.get("lens_group") == group}
    return strata


def sign_test(wins_a: int, wins_b: int) -> dict:
    """Two-sided exact sign test on the decided photos (ties dropped) and a 95 % Clopper-Pearson interval for A's share of them."""
    from scipy.stats import binomtest
    n = wins_a + wins_b
    if n == 0:
        return {"n": 0, "share": float("nan"), "lo": float("nan"), "hi": float("nan"), "p": float("nan")}
    res = binomtest(wins_a, n, 0.5)
    ci = res.proportion_ci(confidence_level=0.95, method="exact")
    return {"n": n, "share": wins_a / n, "lo": float(ci.low), "hi": float(ci.high), "p": float(res.pvalue)}


def load_picks(picks_dir: str) -> dict[str, dict]:
    out = {}
    for name in sorted(os.listdir(picks_dir)):
        if name.endswith(".json"):
            with open(os.path.join(picks_dir, name)) as f:
                out[name[:-5]] = json.load(f)
    return out


def pick_report(picks: dict[str, dict], manifest: dict, a: str | None = None, b: str | None = None) -> dict:
    """Win rates of source `a` against `b` from the blind picks, per stratum. Default: the two sources in the picks, alphabetical."""
    names = sorted({r["left"] for r in picks.values()} | {r["right"] for r in picks.values()})
    if len(names) != 2:
        raise ValueError(f"the picks name {len(names)} sources, expected 2: {names}")
    a, b = a or names[0], b or names[1]
    rows = []
    for stratum, keys in pick_strata(manifest).items():
        for label, only_both_made in (("", False), (" (both made a mask)", True)):
            sel = [r for k, r in picks.items() if k in keys and (not only_both_made or all(r["made"].values()))]
            if only_both_made and stratum != "all photos":
                continue
            wins_a, wins_b = sum(r["winner"] == a for r in sel), sum(r["winner"] == b for r in sel)
            rows.append({"stratum": stratum + label, "photos": len(sel), "a_better": wins_a, "b_better": wins_b,
                         "both_fine": sum(r["winner"] == "both" for r in sel), "neither": sum(r["winner"] == "neither" for r in sel),
                         **sign_test(wins_a, wins_b)})
    ms = [r["ms"] for r in picks.values() if "ms" in r]
    return {"a": a, "b": b, "rows": rows, "n_picked": len(picks), "n_manifest": len(manifest["photos"]),
            "median_seconds": float(np.median(ms)) / 1000 if ms else float("nan")}


def fmt(v: float, digits: int = 3) -> str:
    return "n/a" if v is None or (isinstance(v, float) and math.isnan(v)) else f"{v:.{digits}f}"


def markdown(results: list[dict], compare: tuple[str, str] | None, skipped: list[str], af_rate: dict | None = None,
             truth: dict[str, dict] | None = None) -> str:
    lines = ["# Mask measuring stick", ""]
    n = max((len(r["rows"]) for r in results), default=0)
    lines.append(f"Photos scored: {n}. Skipped by the owner: {len(skipped)}. Boundary F is at 2, 4 and 8 px of the ground truth's own size.")
    lines.append("")
    lines.append("| source | n | mean IoU | soft IoU | F@2 | F@4 | F@8 | strokes to fix | regions | IoU, not own-start | F@4, not own-start |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|---|")
    for r in results:
        s = summarise(r["rows"])
        lines.append(f"| {r['name']} | {s['n']} | {fmt(s['iou'])} | {fmt(s['soft_iou'])} | {fmt(s['f2'])} | {fmt(s['f4'])} | {fmt(s['f8'])} | "
                     f"{fmt(s['effort_strokes'], 1)} | {fmt(s['effort_regions'], 1)} | {fmt(s['iou_unanchored'])} (n={s['n_unanchored']}) | {fmt(s['f4_unanchored'])} |")
    lines.append("")
    lines.append("`strokes to fix` is a proxy (lower is better). `not own-start` leaves out photos where the owner began from that source's own mask, "
                 "because starting from a mask flatters it. **Each source's `not own-start` columns use different photos** (the photos the other source "
                 "or a blank start began), so do not compare them across rows.")
    if compare:
        a = next(r for r in results if r["name"] == compare[0])
        b = next(r for r in results if r["name"] == compare[1])
        lines += ["", f"## {compare[0]} minus {compare[1]} (paired, 95 % bootstrap interval)", "",
                  "| metric | mean difference | 95 % interval | wins | losses | ties |", "|---|---|---|---|---|---|"]
        for col in ["iou", "f2", "f4", "f8", "effort_strokes"]:
            d = bootstrap_difference(a["rows"], b["rows"], col)
            lines.append(f"| {col} | {fmt(d['mean'], 3)} | {fmt(d['lo'], 3)} to {fmt(d['hi'], 3)} | {d['wins']} | {d['losses']} | {d['ties']} |")
        lines.append("")
        lines.append("A difference counts only when its interval stays on one side of zero. For `effort_strokes` a negative difference is better.")
        changed_a = {k: v for k, v in a["rows"].items() if not v["unchanged"]}
        changed_b = {k: v for k, v in b["rows"].items() if not v["unchanged"]}
        both_changed = sorted(set(changed_a) & set(changed_b))
        if len(both_changed) < len(a["rows"]):
            lines += ["", f"### The same, leaving out the {len(a['rows']) - len(both_changed)} photos saved with zero strokes (n={len(both_changed)})", "",
                      "| metric | mean difference | 95 % interval | wins | losses | ties |", "|---|---|---|---|---|---|"]
            for col in ["iou", "f2", "f4", "f8", "effort_strokes"]:
                d = bootstrap_difference({k: a["rows"][k] for k in both_changed}, {k: b["rows"][k] for k in both_changed}, col)
                lines.append(f"| {col} | {fmt(d['mean'], 3)} | {fmt(d['lo'], 3)} to {fmt(d['hi'], 3)} | {d['wins']} | {d['losses']} | {d['ties']} |")
            lines.append("")
            lines.append("Photos the owner accepted unchanged are copies of their start source's mask, so that source scores perfectly on them by construction. "
                         "Leaving them out removes that, but it selects photos whose start mask needed corrections, so it is biased against whichever source "
                         "started more photos. Neither this table nor the one above settles the head-to-head when the start source varies by photo; "
                         "the blind A/B picks (`--picks`) do.")
    if truth is not None:
        started = unchanged_report(truth)
        lines += ["", "## Starting masks and unchanged saves", "",
                  "| start source | photos started | saved with zero strokes | rate | median seconds |", "|---|---|---|---|---|"]
        for name, g in started.items():
            lines.append(f"| {name} | {g['started']} | {g['unchanged']} | {fmt(g['rate'] * 100, 0)} % | {fmt(g['median_seconds'], 0)} |")
        lines.append("")
        lines.append("A high rate for one source can mean its masks were good, or that accepting was quicker than checking. It cannot tell which: "
                     "use the blind A/B picks (`--picks`) for the head-to-head.")
        flagged = empty_subject(truth)
        if flagged["empty"] or flagged["tiny"]:
            lines += ["", "## Fixed masks to confirm", "",
                      f"{len(flagged['empty'])} saved masks have no subject pixels and {len(flagged['tiny'])} have almost none (under {flagged['tiny_threshold'] * 100:.2f} % of the frame). "
                      "Each is either a photo with no subject, a very small one, or a mask that was saved before it was painted. Please re-open and confirm:", ""]
            for label, keys in (("empty", flagged["empty"]), ("almost empty", flagged["tiny"])):
                for k in keys:
                    lines.append(f"- {label}: `{k}` (`python3 -m maskstick.fixer ... --only {k[:12]}`)")
    for r in results:
        check = effort_check(r["rows"])
        if check["n"]:
            lines.append(f"\nEffort proxy against the owner's seconds, {r['name']}: Spearman {fmt(check['spearman'], 2)} over {check['n']} photos started from it.")
    if af_rate is not None:
        lines += ["", "## Does the camera's AF box lie on the subject?", "",
                  f"Of {af_rate['n']} fixed photos with a usable AF box, the box centre is on the owner's subject for {fmt(af_rate['centre_inside'] * 100, 0)} % "
                  f"and on average {fmt(af_rate['share_inside'] * 100, 0)} % of the box is on it. Unusable boxes: "
                  + (", ".join(f"{k} {v}" for k, v in af_rate["unusable"].items()) or "none") + "."]
    lines += ["", "## Worst photos per source (lowest IoU)", ""]
    for r in results:
        worst = sorted(r["rows"].items(), key=lambda kv: kv[1]["iou"])[:5]
        lines.append(f"- **{r['name']}**: " + ", ".join(f"{k[:8]} ({fmt(v['iou'], 2)})" for k, v in worst))
    return "\n".join(lines) + "\n"


def pick_markdown(report: dict) -> str:
    a, b = report["a"], report["b"]
    lines = ["# Blind A/B picks", "",
             f"{report['n_picked']} of {report['n_manifest']} photos picked; median {fmt(report['median_seconds'], 1)} s per photo. "
             f"Sides were randomised per photo and unlabelled. \"{a} better\" and \"{b} better\" are the owner's choices; the sign test uses only those "
             f"(both-fine and neither are ties) and the interval is for {a}'s share of the decided photos (exact, 95 %).", "",
             f"| stratum | photos | {a} better | {b} better | both fine | neither | {a} share of decided (95 % interval) | sign-test p |",
             "|---|---|---|---|---|---|---|---|"]
    for r in report["rows"]:
        share = "n/a" if r["n"] == 0 else f"{r['share'] * 100:.0f} % ({r['lo'] * 100:.0f} to {r['hi'] * 100:.0f} %, n={r['n']})"
        lines.append(f"| {r['stratum']} | {r['photos']} | {r['a_better']} | {r['b_better']} | {r['both_fine']} | {r['neither']} | {share} | {fmt(r['p'], 3)} |")
    lines += ["", "An interval that includes 50 % means these picks cannot say which is better. Small strata have wide intervals: read them as hints, not results.",
              "A high \"neither\" count means both sources fail on those photos, whichever wins the rest."]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--gt", help="folder of hand-fixed masks (<key>.png, optional <key>.json)")
    ap.add_argument("--source", action="append", default=[], metavar="NAME=DIR", help="a mask source; repeat for several")
    ap.add_argument("--picks", help="folder of blind A/B picks (picker.py); needs --manifest")
    ap.add_argument("--manifest", help="the held-out manifest, for the strata of the picks")
    ap.add_argument("--compare", nargs=2, metavar=("A", "B"), help="paired difference A minus B")
    ap.add_argument("--missing", choices=["error", "skip", "empty"], default="error")
    ap.add_argument("--af", help="afpoints.json (afpoints.py): also report how often the AF box lies on the owner's subject")
    ap.add_argument("--out", help="folder for report.md and report.json")
    a = ap.parse_args(argv)

    if not a.gt and not a.picks:
        ap.error("give --gt with --source, or --picks with --manifest")
    if a.gt and not a.source:
        ap.error("--gt needs at least one --source")
    if a.picks and not a.manifest:
        ap.error("--picks needs --manifest")
    text, extras = "", {}
    results = []
    if a.gt:
        truth, skipped = load_ground_truth(a.gt)
        if not truth:
            print("No ground-truth masks found. Run the fixer first.", file=sys.stderr)
            return 2
        for spec in a.source:
            name, _, folder = spec.partition("=")
            results.append(score_source(name, folder, truth, a.missing))
        af_rate = None
        if a.af:
            with open(a.af) as f:
                af_rate = af_on_subject(truth, json.load(f))
        text += markdown(results, tuple(a.compare) if a.compare else None, skipped, af_rate, truth)
        extras["unchanged_by_start_source"] = unchanged_report(truth)
        extras["fixed_masks_to_confirm"] = empty_subject(truth)
    if a.picks:
        with open(a.manifest) as f:
            manifest = json.load(f)
        report = pick_report(load_picks(a.picks), manifest, *(a.compare or (None, None)))
        text += ("\n" if text else "") + pick_markdown(report)
        extras["picks"] = report
    print(text)
    if a.out:
        os.makedirs(a.out, exist_ok=True)
        with open(os.path.join(a.out, "report.md"), "w") as f:
            f.write(text)
        if results:
            with open(os.path.join(a.out, "report.json"), "w") as f:
                json.dump({r["name"]: {"summary": summarise(r["rows"]), "rows": r["rows"], "missing": r["missing"]} for r in results}, f, indent=1)
        with open(os.path.join(a.out, "checks.json"), "w") as f:
            json.dump(extras, f, indent=1)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
