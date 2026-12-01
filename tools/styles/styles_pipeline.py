"""Community styles from opt-in, anonymised edit records (owner, 30 Nov 2026). Written and proven; NOT deployed.

Input: Worker K's opt-in learning records only (services/control-plane/src/learningSignal.ts, PR #2093: Firestore
collection learning_signals, capability 'auto-edit', exported as JSONL or a JSON array): numbers and fixed words. Those
records carry nine sliders (exposure, contrast, highlights, shadows, whites, blacks, warmth, tint, vibrance), so a
community style moves only those; K's scenes have no "in flight", so birds land in the genre 'birds' (pose unknown, never assumed perched). Output: a community styles pack (format ``kestrel-styles-pack``, read by
``parseStylesPack`` in src/core/styles.ts) and a review report for the owner. Nothing is uploaded or published here; the
owner reviews the report and signs the pack (README.md, "Owner review checklist").

Steps, in order:
 1. Validate: unknown fields, free text, non-finite numbers and non-edited actions are dropped (counted in the report).
 2. Anonymise: the pseudonym is replaced by a run-local index; days and app versions are dropped; cameras and lenses
    with fewer than ``k_min`` distinct contributors become "other" (they are only ever counted in the report).
 3. Per genre (subject kind x scene) each contributor's photos are reduced to at most two personal "modes" (robust
    medians of their style vectors, final - proposal, normalised by the style limits). Each contributor's modes in a
    genre weigh 1 in total, however many photos they edited: a heavy user is one voice.
 4. Cluster the modes per genre with weighted k-medoids (k chosen by weighted silhouette) and keep only clusters that
    reappear in >= ``stability_min`` of bootstrap resamples of contributors.
 5. Privacy gates per cluster: each contributor gives ONE vector, clipped to L2 <= ``clip`` (normalised units). The
    sum and the count of contributors are released with Gaussian noise (analytic Gaussian mechanism, Balle & Wang 2018)
    at (``eps_sum``, ``delta``) and (``eps_count``, ``delta``). A cluster is published only if its NOISY people count
    >= ``k_min`` and its noisy photo count >= ``n_min``. The centroid is noisy_sum / noisy_count.
 6. Name each style from its numbers ("Bright and warm", "Soft and muted"): plain words, never a brand or a person.

What the formal guarantee covers, and what it does not, is written in README.md. Pure numpy; no network.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

import numpy as np

# Kept in step with STYLE_KEYS and STYLE_DELTA_LIMITS in src/core/styles.ts (test_styles_pipeline.py reads that file).
STYLE_KEYS = (
    'exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
    'warmth', 'tint', 'colour', 'vibrance', 'texture', 'clarity', 'dehaze',
)
STYLE_DELTA_LIMITS = {
    'exposure': 1, 'brightness': 1, 'contrast': 1.2, 'highlights': 1.2, 'shadows': 1.2, 'whites': 1.2, 'blacks': 1.2,
    'warmth': 0.5, 'tint': 0.5, 'colour': 1.2, 'vibrance': 1.2, 'texture': 1.2, 'clarity': 1.2, 'dehaze': 0.5,
}
LIMITS = np.array([STYLE_DELTA_LIMITS[k] for k in STYLE_KEYS], dtype=float)

GENRES = (
    'birds', 'birds-in-flight', 'perched-birds', 'mammals', 'macro', 'landscape', 'golden-hour', 'portrait', 'street',
    'architecture', 'night-astro', 'sport', 'aircraft-motorsport', 'food', 'product',
)
# Worker K's learning_signals documents (services/control-plane/src/learningSignal.ts, PR #2093), capability 'auto-edit'.
RECORD_FIELDS = {
    'subject', 'receivedDay', 'source', 'capability', 'action', 'candidateRank', 'proposal', 'final', 'appVersion',
    'ref', 'cameraKey', 'expireAt', 'context',
}
CONTEXT_FIELDS = {'camera', 'lens', 'iso', 'shutter', 'subjectKind', 'scene', 'strength', 'tuning'}
# The sliders K's records carry (AUTO_EDIT_SLIDERS). Community styles can only learn these; the other style keys stay 0.
LEARNED_KEYS = ('exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'warmth', 'tint', 'vibrance')
# Style keys K's records carry; the others are always 0 (public), so they get no noise either.
LEARNED_MASK = np.array([k in LEARNED_KEYS for k in STYLE_KEYS], dtype=float)
SCENES = {'landscape', 'seascape', 'sky', 'night-sky', 'building', 'scene'}
ISO_TOPS = {100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200, 102400}
SHUTTERS = {'faster-1/2000', '1/2000-1/500', '1/500-1/125', '1/125-1/30', '1/30-1/4', 'slower-1/4'}
NAME_PART = re.compile(r'^[A-Za-z0-9 .+\-/()]{1,40}$')
LENS_NAME = re.compile(r'^[A-Za-z0-9 .+\-/()]{1,60}$')
FIXED_WORD = re.compile(r'^[a-z0-9][a-z0-9 ._+/-]{0,47}$', re.IGNORECASE)
PSEUDONYM = re.compile(r'^[0-9a-f]{64}$')
PACK_FORMAT = 'kestrel-styles-pack'
PACK_VERSION = 1
PERSONAL_SAMPLE = 400


@dataclass
class Settings:
    k_min: int = 25            # distinct contributors a published style needs (owner, 30 Nov 2026)
    n_min: int = 500           # photos a published style needs
    clip: float = 1.0          # L2 clip of each contributor's vector, normalised units (a typical style is 0.5-0.8)
    eps_sum: float = 2.0       # privacy budget for the noisy sum of one cluster
    eps_count: float = 1.0     # privacy budget for the noisy people count of one cluster
    delta: float = 1e-6
    k_max: int = 5             # clusters tried per genre
    min_silhouette: float = 0.3
    stability_min: float = 0.7
    bootstraps: int = 20
    seed: int = 7
    noise: bool = True         # False only in tests that measure the clustering alone


@dataclass
class Row:
    person: int
    genre: str
    vector: np.ndarray         # normalised final - proposal
    camera: str
    lens: str


@dataclass
class Report:
    records_in: int = 0
    dropped: dict = field(default_factory=dict)
    genres: list = field(default_factory=list)
    suppressed: list = field(default_factory=list)
    camera_cells: list = field(default_factory=list)
    privacy: dict = field(default_factory=dict)

    def drop(self, reason: str) -> None:
        self.dropped[reason] = self.dropped.get(reason, 0) + 1


# ---------------------------------------------------------------- 1-2. validate and anonymise

def genre_of(kind: object, scene: object) -> str | None:
    """The same first genre as genresForPhoto in src/core/styles.ts. Unknown stays unknown (None)."""
    text = scene.lower() if isinstance(scene, str) else ''
    flying = re.search(r'\b(flight|flying|in-flight)\b', text) is not None
    golden = re.search(r'\b(sunset|sunrise|golden)\b', text) is not None
    table = {
        'bird': 'birds-in-flight' if flying else 'birds',  # pose unknown: never assumed perched
        'mammal': 'mammals', 'animal': 'mammals', 'dog': 'mammals', 'cat': 'mammals', 'horse': 'mammals',
        'insect': 'macro', 'butterfly': 'macro', 'flower': 'macro', 'plant': 'macro',
        'aircraft': 'aircraft-motorsport', 'helicopter': 'aircraft-motorsport', 'vehicle': 'aircraft-motorsport',
        'person': 'portrait', 'night-sky': 'night-astro', 'building': 'architecture',
        'landscape': 'golden-hour' if golden else 'landscape', 'seascape': 'golden-hour' if golden else 'landscape',
        'sky': 'golden-hour' if golden else 'landscape',
    }
    return table.get(kind) if isinstance(kind, str) else None


def _numbers(value: object) -> dict[str, float] | None:
    if not isinstance(value, dict):
        return None
    out: dict[str, float] = {}
    for key, number in value.items():
        if not isinstance(key, str) or not isinstance(number, (int, float)) or isinstance(number, bool) or not math.isfinite(number):
            return None
        out[key] = float(number)
    return out


def _word(value: object) -> str | None:
    return value if isinstance(value, str) and FIXED_WORD.match(value) else None


def _context_ok(c: object) -> bool:
    """K's context: fixed words, buckets and numbers only (the same rules as learningSignal.ts)."""
    if not isinstance(c, dict) or not set(c) <= CONTEXT_FIELDS:
        return False
    cam = c.get('camera')
    if cam is not None and not (isinstance(cam, dict) and set(cam) == {'make', 'model'}
                                and all(isinstance(v, str) and NAME_PART.match(v) for v in cam.values())):
        return False
    lens = c.get('lens')
    if lens is not None and not (isinstance(lens, str) and LENS_NAME.match(lens)):
        return False
    if c.get('iso') is not None and c.get('iso') not in ISO_TOPS:
        return False
    if c.get('shutter') is not None and c.get('shutter') not in SHUTTERS:
        return False
    if c.get('scene') is not None and c.get('scene') not in SCENES:
        return False
    kind = c.get('subjectKind')
    if kind is not None and _word(kind) is None:
        return False
    tuning = c.get('tuning')
    return tuning is None or _numbers(tuning) is not None


def read_records(lines: Iterable[dict], report: Report) -> list[dict]:
    """Keep only well-formed 'auto-edit' edits made of numbers and fixed words; latest wins per (subject, ref).
    Everything else is counted and dropped."""
    kept: dict[object, dict] = {}
    for at, record in enumerate(lines):
        report.records_in += 1
        if not isinstance(record, dict) or not set(record) <= RECORD_FIELDS:
            report.drop('unknown or extra fields'); continue
        if record.get('capability') != 'auto-edit':
            report.drop('not an auto-edit record'); continue
        if not isinstance(record.get('subject'), str) or not PSEUDONYM.match(record['subject']):
            report.drop('no pseudonym'); continue
        if not _context_ok(record.get('context')):
            report.drop('free text or unknown value in context'); continue
        proposal, final = _numbers(record.get('proposal')), _numbers(record.get('final'))
        if proposal is None or final is None or not set(proposal) | set(final) <= set(LEARNED_KEYS):
            report.drop('non-numeric or unknown sliders'); continue
        ref = record.get('ref')
        key = (record['subject'], ref) if isinstance(ref, str) else ('row', at)
        if key in kept:
            report.drop('older version of the same photo (latest wins)')
        kept[key] = record
    out = []
    for record in kept.values():
        if record.get('action') != 'edited':
            report.drop('not an edit (accepted or rejected)'); continue
        out.append(record)
    return out


def anonymise(records: list[dict], settings: Settings, report: Report) -> list[Row]:
    """Pseudonyms -> run-local indices (never written out); day and app version dropped; rare camera/lens -> 'other'."""
    index: dict[str, int] = {}
    people_by: dict[tuple[str, str], set[int]] = {}
    staged = []
    for record in records:
        context = record['context']
        # K's subjectKind first; a photo with no subject kind falls back to its scene word (landscape, building, ...).
        genre = genre_of(context.get('subjectKind') or context.get('scene'), context.get('scene'))
        if genre is None:
            report.drop('genre unknown'); continue
        person = index.setdefault(record['subject'], len(index))
        proposal, final = record['proposal'], record['final']
        raw = np.array([final.get(k, 0.0) - proposal.get(k, 0.0) if k in LEARNED_KEYS else 0.0 for k in STYLE_KEYS], dtype=float)
        vector = np.clip(raw / LIMITS, -1.0, 1.0)
        cam = context.get('camera') or {}
        camera = f"{cam.get('make', '')} {cam.get('model', '')}".strip() or 'unknown'
        lens = context.get('lens') or 'unknown'
        people_by.setdefault(('camera', camera), set()).add(person)
        people_by.setdefault(('lens', lens), set()).add(person)
        staged.append((person, genre, vector, camera, lens))
    rare = lambda kind, name: len(people_by.get((kind, name), ())) < settings.k_min
    return [Row(p, g, v, 'other' if rare('camera', c) else c, 'other' if rare('lens', l) else l) for p, g, v, c, l in staged]


# ---------------------------------------------------------------- 3-4. modes and clustering

def _distances(points: np.ndarray) -> np.ndarray:
    diff = points[:, None, :] - points[None, :, :]
    return np.sqrt((diff * diff).sum(-1))


def kmedoids(d: np.ndarray, w: np.ndarray, k: int, rng: np.random.Generator, n_init: int = 4, iters: int = 40):
    """Weighted k-medoids (alternating). Returns (medoid indices, labels, cost)."""
    n = len(w)
    best = None
    for _ in range(n_init):
        medoids = [int(rng.choice(n, p=w / w.sum()))]
        while len(medoids) < k:  # k-medoids++ seeding
            near = d[:, medoids].min(1) ** 2 * w
            if near.sum() <= 0:
                break
            medoids.append(int(rng.choice(n, p=near / near.sum())))
        medoids = np.array(medoids)
        for _ in range(iters):
            labels = d[:, medoids].argmin(1)
            moved = medoids.copy()
            for c in range(len(medoids)):
                members = np.where(labels == c)[0]
                if len(members):
                    moved[c] = members[(d[np.ix_(members, members)] * w[members][None, :]).sum(1).argmin()]
            if np.array_equal(moved, medoids):
                break
            medoids = moved
        labels = d[:, medoids].argmin(1)
        cost = float((d[np.arange(n), medoids[labels]] * w).sum())
        if best is None or cost < best[2]:
            best = (medoids, labels, cost)
    return best


def silhouette(d: np.ndarray, w: np.ndarray, labels: np.ndarray) -> float:
    groups = np.unique(labels)
    if len(groups) < 2:
        return -1.0
    mean_to = np.stack([(d[:, labels == g] * w[labels == g]).sum(1) / w[labels == g].sum() for g in groups], 1)
    own = np.searchsorted(groups, labels)
    a = mean_to[np.arange(len(w)), own]
    mean_to[np.arange(len(w)), own] = np.inf
    b = mean_to.min(1)
    s = np.where(np.maximum(a, b) > 0, (b - a) / np.maximum(a, b), 0.0)
    return float((s * w).sum() / w.sum())


def personal_modes(vectors: np.ndarray, rng: np.random.Generator) -> list[tuple[np.ndarray, float, int]]:
    """One or two robust modes (coordinate medians) of one contributor's photos in one genre, each with its share."""
    if len(vectors) >= 10:
        # Modes are found on at most PERSONAL_SAMPLE edits (a heavy user costs no more), then every edit is assigned.
        sample = vectors if len(vectors) <= PERSONAL_SAMPLE else vectors[rng.choice(len(vectors), PERSONAL_SAMPLE, replace=False)]
        d = _distances(sample)
        w = np.ones(len(sample))
        medoids, sample_labels, _ = kmedoids(d, w, 2, rng, n_init=2)
        centres = sample[medoids]
        labels = np.sqrt(((vectors[:, None, :] - centres[None, :, :]) ** 2).sum(-1)).argmin(1)
        shares = np.bincount(labels, minlength=2) / len(vectors)
        if shares.min() >= 0.2 and silhouette(d, w, sample_labels) >= 0.5:
            return [(np.median(vectors[labels == c], 0), float(shares[c]), int((labels == c).sum())) for c in (0, 1)]
    return [(np.median(vectors, 0), 1.0, len(vectors))]


def choose_clusters(points: np.ndarray, weights: np.ndarray, settings: Settings, rng: np.random.Generator):
    d = _distances(points)
    best = (1, np.array([int((d * weights[None, :]).sum(1).argmin())]), np.zeros(len(points), dtype=int), -1.0)
    for k in range(2, min(settings.k_max, len(points) - 1) + 1):
        medoids, labels, _ = kmedoids(d, weights, k, rng)
        score = silhouette(d, weights, labels)
        if score > best[3] + 0.02:
            best = (k, medoids, labels, score)
    if best[3] < settings.min_silhouette:
        medoid = int((d * weights[None, :]).sum(1).argmin())
        return 1, points[[medoid]], np.zeros(len(points), dtype=int), best[3]
    return best[0], points[best[1]], best[2], best[3]


def stability(points: np.ndarray, weights: np.ndarray, people: np.ndarray, centres: np.ndarray,
              settings: Settings, rng: np.random.Generator) -> np.ndarray:
    """Share of contributor bootstraps in which each centre reappears (a centre within half the gap to its neighbour)."""
    k = len(centres)
    if k == 1:
        gap = np.full(1, 0.25)
    else:
        cd = _distances(centres)
        np.fill_diagonal(cd, np.inf)
        gap = np.minimum(cd.min(1) / 2, 0.25)
    unique = np.unique(people)
    hits = np.zeros(k)
    for _ in range(settings.bootstraps):
        chosen = rng.choice(unique, size=len(unique), replace=True)
        take = np.concatenate([np.where(people == p)[0] for p in chosen])
        d = _distances(points[take])
        if k == 1:
            found = points[take][[int((d * weights[take][None, :]).sum(1).argmin())]]
        else:
            medoids, _, _ = kmedoids(d, weights[take], k, rng, n_init=2)
            found = points[take][medoids]
        near = np.sqrt(((centres[:, None, :] - found[None, :, :]) ** 2).sum(-1)).min(1)
        hits += near <= gap
    return hits / settings.bootstraps


# ---------------------------------------------------------------- 5. privacy

def _phi(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def analytic_gaussian_sigma(epsilon: float, delta: float, sensitivity: float = 1.0) -> float:
    """Smallest sigma for an (epsilon, delta) Gaussian mechanism (Balle & Wang 2018, Theorem 8), by bisection."""
    def delta_for(sigma: float) -> float:
        a = sensitivity / (2 * sigma)
        b = epsilon * sigma / sensitivity
        return _phi(a - b) - math.exp(epsilon) * _phi(-a - b)
    lo, hi = 1e-6, 1e4
    for _ in range(200):
        mid = (lo + hi) / 2
        if delta_for(mid) > delta:
            lo = mid
        else:
            hi = mid
    return hi


def clip(vector: np.ndarray, bound: float) -> np.ndarray:
    norm = float(np.linalg.norm(vector))
    return vector if norm <= bound or norm == 0 else vector * (bound / norm)


# ---------------------------------------------------------------- 6. names

def style_name(delta: dict[str, float]) -> str:
    """Plain words from the numbers. Never a brand, a camera or a person."""
    v = {k: delta.get(k, 0.0) / STYLE_DELTA_LIMITS[k] for k in STYLE_KEYS}
    light = v['exposure'] + 0.5 * v['brightness']
    words = []
    if light >= 0.2: words.append((abs(light), 'bright'))
    if light <= -0.2: words.append((abs(light), 'low-key'))
    if v['warmth'] >= 0.25: words.append((v['warmth'], 'warm'))
    if v['warmth'] <= -0.25: words.append((-v['warmth'], 'cool'))
    colour = (v['colour'] + v['vibrance']) / 2
    if colour >= 0.2: words.append((colour, 'vivid'))
    if colour <= -0.2: words.append((-colour, 'muted'))
    if v['contrast'] >= 0.25: words.append((v['contrast'], 'punchy'))
    if v['contrast'] <= -0.2: words.append((-v['contrast'], 'soft'))
    crisp = (v['clarity'] + v['texture']) / 2 + 0.5 * v['dehaze']
    if crisp >= 0.25: words.append((crisp, 'crisp'))
    if v['highlights'] <= -0.25 and v['shadows'] >= 0.2: words.append((min(-v['highlights'], v['shadows']), 'open'))
    if not words:
        return 'Natural'
    words.sort(key=lambda w: -w[0])
    chosen = [w for _, w in words[:2]]
    name = chosen[0] if len(chosen) == 1 else f'{chosen[0]} and {chosen[1]}'
    return name[0].upper() + name[1:]


def slug(text: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')[:60]


# ---------------------------------------------------------------- the pipeline

def build_pack(raw_records: Iterable[dict], settings: Settings, revision: int = 1, day: str = '2026-11-30'):
    """Returns (pack dict, report dict, internal list of published clusters for proofs)."""
    report = Report()
    rng = np.random.default_rng(settings.seed)
    noise_rng = np.random.default_rng(settings.seed + 1)
    rows = anonymise(read_records(raw_records, report), settings, report)
    sigma_sum = analytic_gaussian_sigma(settings.eps_sum, settings.delta, settings.clip)
    sigma_count = analytic_gaussian_sigma(settings.eps_count, settings.delta, 1.0)
    styles, published = [], []
    by_genre: dict[str, list[Row]] = {}
    for row in rows:
        by_genre.setdefault(row.genre, []).append(row)

    # Report cells (genre x camera) are counted in people; cells under k_min are suppressed in the report as well.
    for genre, members in sorted(by_genre.items()):
        cams: dict[str, set[int]] = {}
        for r in members:
            cams.setdefault(r.camera, set()).add(r.person)
        for camera, people in sorted(cams.items()):
            report.camera_cells.append({'genre': genre, 'camera': camera,
                                        'people': len(people) if len(people) >= settings.k_min else f'<{settings.k_min}'})

    for genre in GENRES:
        members = by_genre.get(genre, [])
        people_here = {r.person for r in members}
        entry = {'genre': genre, 'people': len(people_here), 'photos': len(members), 'clusters': 0, 'published': 0}
        report.genres.append(entry)
        if len(people_here) < settings.k_min:
            if members:
                report.suppressed.append({'genre': genre, 'why': f'fewer than {settings.k_min} people in the genre',
                                          'people': f'<{settings.k_min}'})
            continue
        points, weights, owners, photos = [], [], [], []
        for person in sorted(people_here):
            vectors = np.stack([r.vector for r in members if r.person == person])
            for mode, share, count in personal_modes(vectors, rng):
                points.append(mode); weights.append(share); owners.append(person); photos.append(count)
        points, weights, owners, photos = np.array(points), np.array(weights), np.array(owners), np.array(photos)
        k, centres, labels, score = choose_clusters(points, weights, settings, rng)
        stable = stability(points, weights, owners, centres, settings, rng)
        entry['clusters'] = int(k)
        entry['silhouette'] = round(score, 3)
        names_used: set[str] = set()
        for c in range(k):
            inside = labels == c
            people = np.unique(owners[inside])
            # One clipped vector per contributor (their modes in this cluster, weighted by share).
            vectors = np.stack([clip(np.average(points[inside & (owners == p)], 0, weights[inside & (owners == p)]), settings.clip)
                                for p in people])
            total = vectors.sum(0)
            count = float(len(people))
            if settings.noise:
                total = total + noise_rng.normal(0, sigma_sum, size=total.shape) * LEARNED_MASK
                count = count + noise_rng.normal(0, sigma_count)
            photo_count = int(photos[inside].sum())
            why = None
            if stable[c] < settings.stability_min:
                why = f'unstable (reappeared in {round(stable[c] * 100)}% of resamples)'
            elif count < settings.k_min:
                why = f'fewer than {settings.k_min} people'
            elif photo_count < settings.n_min:
                why = f'fewer than {settings.n_min} photos'
            if why:
                report.suppressed.append({'genre': genre, 'cluster': c, 'why': why,
                                          'people': f'<{settings.k_min}' if len(people) < settings.k_min else 'hidden'})
                continue
            centre = np.clip(total / max(count, 1.0), -1, 1) * LIMITS
            delta = {key: round(float(value), 2) for key, value in zip(STYLE_KEYS, centre) if abs(value) >= 0.02}
            name = style_name(delta)
            base, n = name, 2
            while name in names_used:
                name = f'{base} {n}'; n += 1
            names_used.add(name)
            people_shown = int(count // 5 * 5)
            photos_shown = int(photo_count // 100 * 100)
            styles.append({'id': slug(f'{genre}-{name}'), 'name': name, 'genres': [genre], 'delta': delta,
                           'people': people_shown, 'photos': photos_shown})
            published.append({'genre': genre, 'name': name, 'delta': delta, 'people': int(len(people)),
                              'max_share': round(1 / len(people), 4), 'stability': round(float(stable[c]), 2)})
            entry['published'] += 1

    privacy = {
        'minPeople': settings.k_min, 'minPhotos': settings.n_min, 'clip': settings.clip,
        'epsilon': round(settings.eps_sum + settings.eps_count, 3), 'delta': 2 * settings.delta,
        'sigmaSum': round(sigma_sum, 4), 'sigmaCount': round(sigma_count, 4), 'noise': settings.noise,
    }
    report.privacy = {**privacy, 'perRelease': 'one cluster: eps_sum + eps_count, 2*delta (basic composition)',
                      'perContributor': 'at most 2 clusters per genre: 2 x genres x per-release epsilon (basic composition)'}
    pack = {'format': PACK_FORMAT, 'version': PACK_VERSION, 'revision': revision, 'day': day,
            'privacy': privacy, 'styles': styles}
    return pack, report.__dict__, published


def manifest_entry(pack_bytes: bytes, revision: int, version: str) -> dict:
    """The asset line for the signed data manifest (src/core/dataUpdateManifest.ts, kind 'styles-pack')."""
    return {'id': 'styles-pack', 'kind': 'styles-pack', 'version': version,
            'path': f'/data/styles/styles-pack-r{revision}.json', 'bytes': len(pack_bytes),
            'sha256': hashlib.sha256(pack_bytes).hexdigest()}


def load(path: Path) -> list[dict]:
    text = path.read_text(encoding='utf-8')
    if text.lstrip().startswith('['):
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Build a community styles pack from exported opt-in learning records (local only).')
    parser.add_argument('--records', type=Path, required=True, help='JSONL or JSON array of learning records')
    parser.add_argument('--out', type=Path, required=True, help='folder for styles-pack.json, report.json, manifest-entry.json')
    parser.add_argument('--revision', type=int, default=1)
    parser.add_argument('--version', default='2026.11.30')
    parser.add_argument('--k-min', type=int, default=25)
    parser.add_argument('--n-min', type=int, default=500, help='thresholded mode only')
    parser.add_argument('--mode', choices=('dp', 'thresholded'), default='dp',
                        help='dp (default): the clustering is private too, one end-to-end epsilon per pack (dp_clustering.py). '
                             'thresholded: the earlier pipeline, where only the released numbers are noised.')
    parser.add_argument('--epsilon', type=float, default=8.0, help='dp mode: the whole pack\'s epsilon (delta 1e-6); the owner approves it')
    args = parser.parse_args(argv)
    if args.mode == 'dp':
        from dp_clustering import DPSettings, build_pack_dp
        pack, report, _ = build_pack_dp(load(args.records), DPSettings(epsilon=args.epsilon, k_min=args.k_min), args.revision)
    else:
        pack, report, _ = build_pack(load(args.records), Settings(k_min=args.k_min, n_min=args.n_min), args.revision)
    args.out.mkdir(parents=True, exist_ok=True)
    pack_bytes = json.dumps(pack, indent=2, ensure_ascii=False).encode('utf-8')
    (args.out / 'styles-pack.json').write_bytes(pack_bytes)
    (args.out / 'report.json').write_text(json.dumps(report, indent=2, default=str), encoding='utf-8')
    (args.out / 'manifest-entry.json').write_text(json.dumps(manifest_entry(pack_bytes, args.revision, args.version), indent=2), encoding='utf-8')
    print(f"{len(pack['styles'])} styles published, {len(report['suppressed'])} suppressed. Review report.json before signing.")
    return 0


if __name__ == '__main__':
    sys.exit(main())
