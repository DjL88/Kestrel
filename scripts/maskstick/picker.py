#!/usr/bin/env python3
"""Blind A/B mask picker: which of two mask sources is better on each held-out photo, with nothing to tell them apart.

    cd scripts && python3 -m maskstick.picker \
        --manifest ~/code/kestrel-test-photos/maskstick/heldout.json \
        --proposals shipped=~/code/kestrel-test-photos/maskstick/proposals/shipped \
        --proposals matte=~/code/kestrel-test-photos/maskstick/proposals/matte \
        --out ~/code/kestrel-test-photos/maskstick/picks

then open http://127.0.0.1:8766 . Each photo is shown twice side by side with one source's mask on each side. Which source is on the
left is a fixed hash of the photo's key, so it varies from photo to photo and the page is never told the names. Pick one of
Left / Right / Both fine / Neither (about five seconds a photo; arrow keys). Results go to --out as <key>.json; `score.py --picks`
turns them into win rates. This tool has no access to the ground-truth masks and never writes to them: it exists because a head-to-head
scored against masks the owner fixed starting from one of the two sources is confounded by where each photo started.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import numpy as np
from PIL import Image

from .fixer import read_bytes, read_json

CHOICES = ("left", "right", "both", "neither")
MAX_PICK_MS = 10 * 60 * 1000


def side_order(key: str, sources: list[str]) -> tuple[str, str]:
    """(left source, right source) for a photo: a fixed hash of the key, so it is stable, varies per photo and is not 'matte first'."""
    a, b = sorted(sources)
    flip = int(hashlib.sha256(("pick:" + key).encode()).hexdigest(), 16) % 2
    return (a, b) if flip == 0 else (b, a)


class Picker:
    def __init__(self, manifest: str, proposals: dict[str, str], out_dir: str, previews: str | None = None):
        if len(proposals) != 2:
            raise ValueError("the picker compares exactly two sources")
        with open(manifest) as f:
            data = json.load(f)
        self.keys = [p["key"] for p in data["photos"]]
        self.previews = previews or data["previews"]
        self.suffix = data.get("suffix", "_raw")
        self.proposals = proposals
        self.sources = sorted(proposals)
        self.out_dir = out_dir
        os.makedirs(out_dir, exist_ok=True)

    def preview_path(self, key: str) -> str:
        return os.path.join(self.previews, key + self.suffix + ".jpg")

    def source_on(self, key: str, side: str) -> str:
        left, right = side_order(key, self.sources)
        return left if side == "left" else right

    def mask_path(self, key: str, side: str) -> str:
        return os.path.join(self.proposals[self.source_on(key, side)], key + ".png")

    def made(self, key: str, side: str) -> bool:
        return os.path.exists(self.mask_path(key, side))

    def mask_png(self, key: str, side: str) -> bytes:
        """The mask for one side; an empty (all-background) mask the size of the photo when that source made none."""
        if self.made(key, side):
            return read_bytes(self.mask_path(key, side))
        with Image.open(self.preview_path(key)) as photo:
            blank = np.zeros((photo.size[1], photo.size[0]), np.uint8)
        buf = io.BytesIO()
        Image.fromarray(blank).save(buf, "PNG")
        return buf.getvalue()

    def queue(self) -> list[dict]:
        """Keys and whether each is done. No source names: the page must not be able to learn which side is which."""
        out = []
        for key in self.keys:
            path = os.path.join(self.out_dir, key + ".json")
            done = os.path.exists(path)
            out.append({"key": key, "done": done, "choice": read_json(path)["choice"] if done else None})
        return out

    def save(self, key: str, choice: str, ms: float) -> dict:
        if choice not in CHOICES:
            raise ValueError("choice")
        left, right = side_order(key, self.sources)
        winner = {"left": left, "right": right, "both": "both", "neither": "neither"}[choice]
        record = {"left": left, "right": right, "choice": choice, "winner": winner, "ms": int(min(max(ms, 0), MAX_PICK_MS)),
                  "made": {s: os.path.exists(os.path.join(self.proposals[s], key + ".png")) for s in self.sources},
                  "saved_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "tool": "maskstick-picker-1"}
        with open(os.path.join(self.out_dir, key + ".json"), "w") as f:
            json.dump(record, f, indent=1)
        return record


def handler(picker: Picker, page: bytes):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send(self, code: int, body: bytes, kind: str):
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = urlparse(self.path).path
            if path == "/":
                return self.send(200, page, "text/html; charset=utf-8")
            if path == "/api/queue":
                return self.send(200, json.dumps(picker.queue()).encode(), "application/json")
            parts = path.strip("/").split("/")
            if len(parts) < 2 or parts[1] not in picker.keys:
                return self.send(404, b"not found", "text/plain")
            key = parts[1]
            if parts[0] == "photo" and len(parts) == 2:
                return self.send(200, read_bytes(picker.preview_path(key)), "image/jpeg")
            if parts[0] == "mask" and len(parts) == 3 and parts[2] in ("left", "right"):
                return self.send(200, picker.mask_png(key, parts[2]), "image/png")
            if parts[0] == "info" and len(parts) == 2:
                return self.send(200, json.dumps({"left_made": picker.made(key, "left"), "right_made": picker.made(key, "right")}).encode(), "application/json")
            return self.send(404, b"not found", "text/plain")

        def do_POST(self):
            url = urlparse(self.path)
            parts = url.path.strip("/").split("/")
            if len(parts) != 2 or parts[0] != "save" or parts[1] not in picker.keys:
                return self.send(400, b"bad request", "text/plain")
            q = parse_qs(url.query)
            try:
                picker.save(parts[1], q.get("choice", [""])[0], float(q.get("ms", ["0"])[0]))
            except Exception as e:
                return self.send(400, str(e).encode(), "text/plain")
            return self.send(200, b"saved", "text/plain")

    return H


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--proposals", action="append", required=True, metavar="NAME=DIR", help="exactly two")
    ap.add_argument("--out", required=True, help="folder for the picks (NOT the ground-truth folder)")
    ap.add_argument("--previews")
    ap.add_argument("--port", type=int, default=8766)
    a = ap.parse_args(argv)
    proposals = {}
    for spec in a.proposals:
        name, _, folder = spec.partition("=")
        proposals[name] = os.path.expanduser(folder)
    picker = Picker(os.path.expanduser(a.manifest), proposals, os.path.expanduser(a.out), a.previews and os.path.expanduser(a.previews))
    page = read_bytes(os.path.join(os.path.dirname(os.path.abspath(__file__)), "pick.html"))
    server = ThreadingHTTPServer(("127.0.0.1", a.port), handler(picker, page))
    print(f"Blind A/B picker on http://127.0.0.1:{a.port}  ({len(picker.keys)} photos, saving to {a.out}). Ctrl-C to stop.", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
