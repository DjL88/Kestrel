"""End-to-end private community styles: the clustering itself is differentially private (owner follow-up, 30 Nov 2026).

``build_pack`` in styles_pipeline.py picks clusters on raw data and only noises what it releases. This module removes
that gap. Every number that depends on more than one person goes through a Gaussian mechanism, and one zero-
concentrated DP (zCDP) budget covers the whole pack, converted to a single (epsilon, delta).

How it works:
  * The start is public. Clustering starts from fixed seed centres that use no data: neutral, plus +/- a gentle step
    along six photographic directions (exposure, contrast, warmth, vibrance, tint, open shadows/highlights).
  * Each person is bounded. A person contributes to at most ``max_genres`` genres (their busiest). In each genre they
    contribute their one or two personal modes (local, from their own edits only), with weights that sum to 1, each
    clipped to L2 <= ``clip``. Across the whole pack, one person can therefore move the vector of all cluster sums by
    at most sqrt(max_genres) * clip in L2, and the vector of all counts by at most sqrt(max_genres).
  * DP Lloyd. Each of ``iterations`` rounds assigns every mode to its nearest centre, then releases each cluster's sum
    and count with Gaussian noise. The new centre is noisy sum / noisy count; a cluster under a quarter of the bar keeps
    its centre (a small group stays apart, and is suppressed rather than absorbed). Centres within ``merge_gap`` are then
    merged by adding their noisy sums and counts (post-processing, free), so one group is never split under the bar.
  * The release is the last round's noisy numbers. A style is published only if its noisy people count is at least
    ``k_min``.
  * Accounting. Each round costs rho = max_genres * (clip^2 / (2 sigma_s^2) + 1 / (2 sigma_c^2)), and the pack costs
    iterations * that. zCDP converts to (epsilon, delta) by epsilon = rho + 2 sqrt(rho ln(1/delta)) (Bun & Steinke
    2016, Prop. 1.3). The settings take the pack's target epsilon and delta and solve for the sigmas.

Not covered: the owner-only report.json (counts per genre and camera, never published). Personal modes are computed
from one person's own edits, so they cost nothing at the person level.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable

import numpy as np

from styles_pipeline import (
    GENRES, LEARNED_MASK, LIMITS, PACK_FORMAT, PACK_VERSION, STYLE_KEYS, Report, Settings, anonymise, clip, personal_modes,
    read_records, slug, style_name,
)

# Directions over the sliders K's records carry (LEARNED_KEYS).
AXES = {
    'exposure': {'exposure': 1.0},
    'contrast': {'contrast': 1.0},
    'warmth': {'warmth': 1.0},
    'vibrance': {'vibrance': 1.0},
    'tint': {'tint': 1.0},
    'open': {'highlights': -0.7, 'shadows': 0.7},
}


def public_seeds(step: float = 0.35) -> np.ndarray:
    """Data-independent start centres in normalised units: neutral, and +/- step along each direction."""
    seeds = [np.zeros(len(STYLE_KEYS))]
    for direction in AXES.values():
        v = np.array([direction.get(k, 0.0) for k in STYLE_KEYS])
        v = v / np.linalg.norm(v)
        seeds += [step * v, -step * v]
    return np.array(seeds)


def merge_close(centres: np.ndarray, sums: np.ndarray, counts: np.ndarray, gap: float):
    """Combine clusters whose centres are within `gap` (largest noisy count first). Post-processing of released numbers."""
    groups: list[list[int]] = []
    for i in np.argsort(-counts):
        for group in groups:
            if np.linalg.norm(centres[i] - centres[group[0]]) < gap:
                group.append(int(i)); break
        else:
            groups.append([int(i)])
    new_sums = np.stack([sums[g].sum(0) for g in groups])
    new_counts = np.array([counts[g].sum() for g in groups])
    new_centres = np.stack([centres[g[0]] if new_counts[k] <= 0 else np.clip(new_sums[k] / new_counts[k], -1, 1)
                            for k, g in enumerate(groups)])
    return new_centres, new_sums, new_counts


@dataclass
class DPSettings:
    epsilon: float = 4.0       # the whole pack, end to end
    delta: float = 1e-6
    k_min: int = 25            # noisy people count a published style needs
    min_edits: int = 10        # edits a person needs in a genre to count there (local rule: ~250+ photos per style)
    max_genres: int = 4        # genres one person can contribute to (their busiest)
    clip: float = 1.0
    iterations: int = 4
    sum_share: float = 0.8     # share of the budget spent on sums (the rest on counts)
    merge_gap: float = 0.25    # normalised L2 under which two published centres are one style
    seed: int = 7
    noise: bool = True

    def rho(self) -> float:
        """The zCDP budget that gives (epsilon, delta): solve epsilon = rho + 2 sqrt(rho ln(1/delta))."""
        log = math.log(1 / self.delta)
        root = -math.sqrt(log) + math.sqrt(log + self.epsilon)
        return root * root

    def sigmas(self) -> tuple[float, float]:
        per_round = self.rho() / self.iterations
        g = self.max_genres
        sigma_sum = self.clip * math.sqrt(g / (2 * self.sum_share * per_round))
        sigma_count = math.sqrt(g / (2 * (1 - self.sum_share) * per_round))
        return sigma_sum, sigma_count


def pack_epsilon(settings: DPSettings) -> float:
    """The pack's epsilon recomputed from the sigmas actually used (a check on the accounting)."""
    s, c = settings.sigmas()
    rho = settings.iterations * settings.max_genres * (settings.clip ** 2 / (2 * s * s) + 1 / (2 * c * c))
    return rho + 2 * math.sqrt(rho * math.log(1 / settings.delta))


def build_pack_dp(raw_records: Iterable[dict], settings: DPSettings, revision: int = 1, day: str = '2026-11-30'):
    """Returns (pack, report, published) like styles_pipeline.build_pack, with one end-to-end (epsilon, delta)."""
    report = Report()
    rng = np.random.default_rng(settings.seed)
    noise = np.random.default_rng(settings.seed + 1)
    rows = anonymise(read_records(raw_records, report), Settings(k_min=settings.k_min), report)
    sigma_sum, sigma_count = settings.sigmas()

    # Each person: their busiest max_genres genres with at least min_edits edits; one or two local modes in each.
    by_person: dict[int, dict[str, list[np.ndarray]]] = {}
    for row in rows:
        by_person.setdefault(row.person, {}).setdefault(row.genre, []).append(row.vector)
    modes: dict[str, list[tuple[np.ndarray, float, int]]] = {g: [] for g in GENRES}
    for person, genres in sorted(by_person.items()):
        busiest = sorted(((len(v), g) for g, v in genres.items() if len(v) >= settings.min_edits), reverse=True)
        for dropped in [g for g, v in genres.items() if len(v) < settings.min_edits]:
            report.drop(f'fewer than {settings.min_edits} edits by one person in a genre')
        if len(busiest) > settings.max_genres:
            report.drop('genres past the per-person limit')
        for _, genre in busiest[:settings.max_genres]:
            for mode, share, _ in personal_modes(np.stack(genres[genre]), rng):
                modes[genre].append((clip(mode, settings.clip), share, person))

    styles, published = [], []
    seeds = public_seeds()
    for genre in GENRES:
        entry = {'genre': genre, 'published': 0}
        report.genres.append(entry)
        if not modes[genre]:
            continue
        points = np.stack([m for m, _, _ in modes[genre]])
        weights = np.array([w for _, w, _ in modes[genre]])
        centres = seeds.copy()
        sums = counts = None
        for _ in range(settings.iterations):
            labels = np.sqrt(((points[:, None, :] - centres[None, :, :]) ** 2).sum(-1)).argmin(1)
            sums = np.stack([(points[labels == c] * weights[labels == c][:, None]).sum(0) for c in range(len(centres))])
            counts = np.array([weights[labels == c].sum() for c in range(len(centres))])
            if settings.noise:
                sums = sums + noise.normal(0, sigma_sum, sums.shape) * LEARNED_MASK  # unlearned sliders are a public 0
                counts = counts + noise.normal(0, sigma_count, counts.shape)
            # A small cluster keeps its centre rather than being dropped, so a small genuine group is suppressed at
            # the end instead of being absorbed into a neighbouring style (post-processing of the noisy numbers).
            movable = counts >= settings.k_min / 4
            centres = centres.copy()
            centres[movable] = np.clip(sums[movable] / counts[movable][:, None], -1, 1)
            # Two seeds drawn to the same group become one cluster (so a group is never split under the bar).
            centres, sums, counts = merge_close(centres, sums, counts, settings.merge_gap)
        if sums is not None:
            keep = counts >= settings.k_min
            centres, sums, counts = centres[keep], sums[keep], counts[keep]
        if sums is None or not len(centres):
            report.suppressed.append({'genre': genre, 'why': f'no cluster reached {settings.k_min} people (noisy count)', 'people': f'<{settings.k_min}'})
            continue
        names_used: set[str] = set()
        for centre, n in zip(centres, counts):
            n = float(n)
            values = np.clip(centre, -1, 1) * LIMITS
            delta = {k: round(float(v), 2) for k, v in zip(STYLE_KEYS, values) if abs(v) >= 0.02}
            name = style_name(delta)
            base, i = name, 2
            while name in names_used:
                name = f'{base} {i}'; i += 1
            names_used.add(name)
            styles.append({'id': slug(f'{genre}-{name}'), 'name': name, 'genres': [genre], 'delta': delta, 'people': int(n // 5 * 5)})
            published.append({'genre': genre, 'name': name, 'delta': delta, 'people': round(n, 1)})
            entry['published'] += 1

    privacy = {
        'minPeople': settings.k_min, 'epsilon': settings.epsilon, 'delta': settings.delta, 'endToEnd': True,
        'accounting': 'zCDP, Gaussian mechanism, DP Lloyd from public seeds', 'iterations': settings.iterations,
        'maxGenresPerPerson': settings.max_genres, 'clip': settings.clip,
        'sigmaSum': round(sigma_sum, 4), 'sigmaCount': round(sigma_count, 4), 'noise': settings.noise,
    }
    report.privacy = {**privacy, 'checkedEpsilon': round(pack_epsilon(settings), 4)}
    pack = {'format': PACK_FORMAT, 'version': PACK_VERSION, 'revision': revision, 'day': day, 'privacy': privacy, 'styles': styles}
    return pack, report.__dict__, published
