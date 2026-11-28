#!/usr/bin/env python3
"""Pick a TRAINING POOL of owner previews for hand-made masks, disjoint from the frozen held-out set.

    cd scripts && python3 -m maskstick.select_pool --heldout ~/code/kestrel-test-photos/maskstick/heldout.json [--n 300]

Writes pool.json, pool-keys.txt and pool-raws.tsv (key and RAW path, for `afpoints.py`) next to the held-out manifest. As for the
held-out set, only metadata and measured focus statistics are used; nobody has to look at the photos, and nothing is copied.

The pool never overlaps the held-out set, in three ways: no photo is in both, no photo was taken within `--min-gap-minutes` (15 by
default) of a held-out photo (so no burst or near-identical scene sits on both sides), and the held-out keys' hash is recorded in
the pool manifest so the fixer can check at start-up. Masks made from this pool are meant to become training labels for a small
from-scratch model, so they must start only from CLEAN sources (`fixer.py --pool` enforces it): the no-model matte, or blank.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import time
from datetime import datetime

import io
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageOps

from .select_heldout import choose, focus_stats, interleave, lens_group, load_candidates, parse_time


def disjoint_from(candidates: list[dict], heldout_keys: set[str], heldout_times: list[float], min_gap_seconds: float) -> tuple[list[dict], dict]:
    """Candidates that are not held-out photos and were not taken near one, and how many each rule removed."""
    kept, removed = [], {"in_heldout": 0, "near_in_time": 0}
    for c in candidates:
        if c["key"] in heldout_keys:
            removed["in_heldout"] += 1
        elif c["time"] is not None and any(abs(c["time"] - t) < min_gap_seconds for t in heldout_times):
            removed["near_in_time"] += 1
        else:
            kept.append(c)
    return kept, removed


def other_pairs(pairs_dir: str, have: set[str]) -> list[dict]:
    """Confident RAW/JPEG pairs that have no preview yet, as candidates with metadata only (focus statistics come after extraction).
    `likely_defocused` is a proxy from the aperture until then. Only Nikon NEF files, whose embedded preview exiftool can read."""
    with open(os.path.join(pairs_dir, "pairs.json")) as f:
        pairs = [p for p in json.load(f) if p.get("status") == "confident" and str(p["raw"]).lower().endswith(".nef")]
    when, orient = {}, {}
    with open(os.path.join(pairs_dir, "index.jsonl")) as f:
        for line in f:
            row = json.loads(line)
            if row.get("kind") == "raw" and row.get("hash"):
                when[row["hash"]], orient[row["hash"]] = parse_time(row.get("DateTimeOriginal")), row.get("Orientation")
    out = []
    for p in pairs:
        key = p["raw_hash"] + "_" + p["img_hash"]
        if key in have:
            continue
        out.append({"key": key, "raw_hash": p["raw_hash"], "trip": os.path.basename(os.path.dirname(p["raw"])), "time": when.get(p["raw_hash"]),
                    "raw_path": p["raw"], "orientation": orient.get(p["raw_hash"]), "lens": (p.get("lens") or "").strip(),
                    "lens_group": lens_group(p.get("lens")), "focal": p.get("focal"), "iso": p.get("iso"), "f": p.get("f"), "model": p.get("model"),
                    "likely_defocused": bool(p.get("f") and p["f"] <= 5.6), "priority": 1, "needs_preview": True})
    return out


def upright_preview(data: bytes, orientation: int | None, edge: int = 1024) -> tuple[Image.Image | None, str]:
    """A camera's embedded JPEG made upright, long edge `edge`: (image, "ok") or (None, why). The embedded JPEG often carries no
    orientation, so the RAW's is applied then; a result whose shape disagrees with the RAW's orientation is refused."""
    with Image.open(io.BytesIO(data)) as im:
        im = im.convert("RGB")
        exif = im.getexif()
        if not exif.get(274) and orientation in range(2, 9):
            exif[274] = orientation
            im.info["exif"] = exif.tobytes()
        im = ImageOps.exif_transpose(im)
        im.thumbnail((edge, edge), Image.LANCZOS)
        if (im.size[1] > im.size[0]) != (orientation in (5, 6, 7, 8)):
            return None, "orientation-mismatch"
        return im.copy(), "ok"


def extract_preview(raw_path: str, orientation: int | None, out_path: str, edge: int = 1024) -> str:
    """The camera's embedded JPEG from a RAW (exiftool, read-only), upright, saved as a JPEG. Returns "ok" or why not."""
    data = b""
    for tag in ("-JpgFromRaw", "-PreviewImage", "-OtherImage"):
        data = subprocess.run(["exiftool", "-b", tag, raw_path], capture_output=True, timeout=180, stdin=subprocess.DEVNULL).stdout
        if len(data) > 20000:
            break
    if len(data) <= 20000:
        return "no-embedded-preview"
    image, why = upright_preview(data, orientation, edge)
    if image is None:
        return why
    image.save(out_path, "JPEG", quality=80)
    return "ok"


def main(argv: list[str] | None = None) -> int:
    home = os.path.expanduser("~/code/kestrel-test-photos")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--heldout", default=os.path.join(home, "maskstick", "heldout.json"))
    ap.add_argument("--pairs-dir", default=os.path.join(home, "owner-pairs"))
    ap.add_argument("--out", help="folder for the pool files (default: next to the held-out manifest)")
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--min-gap-minutes", type=float, default=15)
    ap.add_argument("--max-per-trip", type=int, default=40)
    ap.add_argument("--burst-gap-seconds", type=float, default=10)
    ap.add_argument("--defocused-share", type=float, default=0.6, help="share of frames whose focus statistic says defocused background")
    ap.add_argument("--suffix", default="_raw")
    ap.add_argument("--no-extend", action="store_true", help="use only photos that already have an owner-pairs preview (about 210 are usable)")
    ap.add_argument("--workers", type=int, default=4, help="parallel exiftool reads when extending")
    ap.add_argument("--edge", type=int, default=1024, help="long edge of the pool previews in px; anything but 1024 extracts every preview from its RAW "
                    "(the owner-pairs previews are 1024 px, in which half the held-out subjects are under about 60 px across)")
    a = ap.parse_args(argv)
    heldout_path = os.path.expanduser(a.heldout)
    out = os.path.expanduser(a.out) if a.out else os.path.dirname(heldout_path)
    with open(heldout_path) as f:
        held = json.load(f)
    held_keys = {p["key"] for p in held["photos"]}

    started = time.time()
    candidates, sideways, previews = load_candidates(os.path.expanduser(a.pairs_dir), a.suffix)
    for c in candidates:
        c["priority"] = 0
    held_times = [c["time"] for c in candidates if c["key"] in held_keys and c["time"] is not None]
    universe = candidates if a.no_extend else candidates + other_pairs(os.path.expanduser(a.pairs_dir), {c["key"] for c in candidates})
    pool_candidates, removed = disjoint_from(universe, held_keys, held_times, a.min_gap_minutes * 60)
    chosen = interleave(choose(pool_candidates, a.n, a.defocused_share, a.max_per_trip, a.burst_gap_seconds))
    assert not ({c["key"] for c in chosen} & held_keys)

    os.makedirs(out, exist_ok=True)
    pool_previews = previews
    failed: dict[str, str] = {}
    if a.edge != 1024:
        for c in chosen:
            c["needs_preview"] = True
    if any(c.get("needs_preview") for c in chosen):
        # One previews folder for the whole pool: copy the ones that exist, extract the rest from the RAWs (read-only).
        pool_previews = os.path.join(out, "pool-previews")
        os.makedirs(pool_previews, exist_ok=True)
        todo = []
        for c in chosen:
            target = os.path.join(pool_previews, c["key"] + a.suffix + ".jpg")
            if c.get("needs_preview"):
                todo.append((c, target))
            elif not os.path.exists(target):
                shutil.copyfile(os.path.join(previews, c["key"] + a.suffix + ".jpg"), target)
        with ThreadPoolExecutor(a.workers) as pool:
            results = list(pool.map(lambda job: extract_preview(job[0]["raw_path"], job[0]["orientation"], job[1], a.edge), todo))
        for (c, target), why in zip(todo, results):
            if why != "ok":
                failed[c["key"]] = why
            else:
                c.update(focus_stats(target))
                c["likely_defocused"] = c["blurred_share"] >= 0.45 and c["separability"] >= 0.55
                c["needs_preview"] = False
        chosen = [c for c in chosen if c["key"] not in failed]
    keys = [c["key"] for c in chosen]
    digest = hashlib.sha256("\n".join(sorted(keys)).encode()).hexdigest()
    manifest = {
        "version": 1, "role": "training-pool", "frozen": False, "keys_sha256": digest, "created": datetime.now().strftime("%Y-%m-%d"),
        "excluded_heldout_sha256": held.get("keys_sha256"), "min_gap_minutes": a.min_gap_minutes,
        "note": "Pool for hand-made training masks. Disjoint from the held-out set. Start only from clean sources (fixer.py --pool).",
        "previews": pool_previews, "suffix": a.suffix, "candidates_considered": len(universe), "removed_for_disjointness": removed,
        "excluded_sideways_previews": sideways, "extraction_failed": failed,
        "photos": [{k: v for k, v in c.items() if k not in ("time", "raw_path", "priority", "needs_preview", "orientation")} for c in chosen],
    }
    with open(os.path.join(out, "pool.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    with open(os.path.join(out, "pool-keys.txt"), "w") as f:
        f.write("\n".join(keys) + "\n")
    with open(os.path.join(out, "pool-raws.tsv"), "w") as f:
        f.write("".join(f"{c['key']}\t{c['raw_path']}\n" for c in chosen))
    easy = sum(c["likely_defocused"] for c in chosen)
    print(f"{len(chosen)} pool photos ({easy} defocused-looking, {len(chosen) - easy} sharp or busy) from {len(universe)} candidates; "
          f"{len(failed)} previews could not be extracted; "
          f"removed {removed['in_heldout']} held-out and {removed['near_in_time']} taken within {a.min_gap_minutes:g} min of one; "
          f"{time.time() - started:.0f}s -> {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
