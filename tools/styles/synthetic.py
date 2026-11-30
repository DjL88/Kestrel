"""Synthetic proof data for the community styles pipeline: 100 made-up people x 1000 made-up edits each.

No real person, photo or catalogue is involved. Each genre has known style archetypes with a popularity; each person
shoots a few genres, prefers one archetype per genre (some switch between two), adds a small personal bias, and every
edit adds noise. A few edits are outliers, some are 'accepted' (no change) and are ignored by the pipeline. One rare
archetype (too few followers) and one small genre (too few people) must be suppressed. ``heavy_user`` makes one
person with a very large number of edits in an extreme style, to show they cannot create or skew a style.
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from styles_pipeline import LEARNED_KEYS, LIMITS, STYLE_KEYS  # noqa: E402

# genre -> (subjectKind, scene) used in the records, and its archetypes: (name, delta in slider units, popularity).
# Only K's nine learned sliders (exposure, contrast, highlights, shadows, whites, blacks, warmth, tint, vibrance).
ARCHETYPES = {
    'landscape': (('landscape', 'landscape'), [
        ('Bright and open', {'exposure': 0.3, 'highlights': -0.45, 'shadows': 0.35, 'vibrance': 0.3, 'whites': 0.2}, 0.55),
        ('Low-key and warm', {'exposure': -0.4, 'warmth': 0.2, 'contrast': 0.35, 'blacks': -0.3}, 0.33),
        ('Muted and flat (rare)', {'vibrance': -0.6, 'contrast': -0.35, 'blacks': 0.35}, 0.12),
    ]),
    'perched-birds': (('bird', None), [
        ('Punchy and vivid', {'contrast': 0.5, 'vibrance': 0.5, 'blacks': -0.2, 'whites': 0.2}, 0.55),
        ('Soft and bright', {'exposure': 0.3, 'contrast': -0.35, 'highlights': -0.3, 'shadows': 0.2}, 0.45),
    ]),
    'architecture': ((None, 'building'), [
        ('Cool and clean', {'warmth': -0.2, 'tint': 0.1, 'contrast': 0.3, 'highlights': -0.3, 'shadows': 0.3}, 0.5),
        ('Warm and soft', {'warmth': 0.25, 'contrast': -0.3, 'exposure': 0.2}, 0.5),
    ]),
    'aircraft-motorsport': (('aircraft', 'sky'), [
        ('Punchy and cool', {'warmth': -0.15, 'contrast': 0.4, 'vibrance': 0.25, 'highlights': -0.3}, 1.0),
    ]),
    'mammals': (('mammal', None), [
        ('Warm and low-key', {'warmth': 0.2, 'vibrance': -0.25, 'shadows': 0.3, 'exposure': -0.25}, 1.0),
    ]),
    'night-astro': ((None, 'night-sky'), [
        ('Deep night (small genre)', {'exposure': -0.3, 'contrast': 0.4, 'warmth': -0.2}, 1.0),
    ]),
}
# How likely a person is to shoot each genre (night-astro is rare on purpose: too few people to publish).
GENRE_TAKE_UP = {'landscape': 0.8, 'perched-birds': 0.65, 'architecture': 0.55, 'aircraft-motorsport': 0.45,
                 'mammals': 0.5, 'night-astro': 0.1}
SLIDERS = np.array(list(STYLE_KEYS))


def vec(delta: dict) -> np.ndarray:
    return np.array([delta.get(k, 0.0) for k in STYLE_KEYS], dtype=float)


def pseudonym(i: int) -> str:
    return hashlib.sha256(f'learning:synthetic-{i}'.encode()).hexdigest()


def record(person: int, genre: str, style: np.ndarray, rng: np.random.Generator, action: str = 'edited') -> dict:
    """One document shaped like K's learning_signals docs (learningSignal.ts, capability 'auto-edit')."""
    kind, scene = ARCHETYPES[genre][0]
    proposal = {k: round(float(v), 3) for k, v in zip(STYLE_KEYS, rng.normal(0, 0.25, len(STYLE_KEYS)) * LIMITS) if k in LEARNED_KEYS}
    final = dict(proposal) if action != 'edited' else {k: round(proposal[k] + float(s), 3) for k, s in zip(STYLE_KEYS, style) if k in LEARNED_KEYS}
    cameras = [('Nikon', 'Z 8'), ('Canon', 'EOS R5'), ('Sony', 'ILCE-1'), ('OM System', 'OM-1'), ('Fujifilm', 'X-H2S')]
    make, model = cameras[person % len(cameras)] if person % 17 else ('Rarecam', 'One')
    return {'subject': pseudonym(person), 'receivedDay': '2026-11-30', 'source': 'on-device', 'capability': 'auto-edit',
            'action': action, 'proposal': proposal, 'final': final, 'appVersion': '26.12.0',
            'ref': f'r{int(rng.integers(0, 2**62)):x}', 'cameraKey': f'{make}|{model}'.lower(),
            'context': {'camera': {'make': make, 'model': model}, 'lens': 'zoom' if person % 2 else 'prime',
                        'iso': [400, 3200, 12800][person % 3], 'shutter': '1/500-1/125', 'subjectKind': kind,
                        'scene': scene, 'strength': 1, 'tuning': None}}


HEAVY_EXTREME = {'exposure': -0.9, 'contrast': 1.1, 'vibrance': -1.1, 'warmth': -0.45}
# Close to 'Bright and open' but pulled towards more contrast and less colour: joins that style's cluster.
HEAVY_NEARBY = {'exposure': 0.3, 'highlights': -0.45, 'shadows': 0.35, 'vibrance': 0.1, 'whites': 0.2, 'contrast': 0.5}


def generate(people: int = 100, per_person: int = 1000, seed: int = 11, heavy_user: int = 0, heavy_style: dict | None = None) -> tuple[list[dict], dict]:
    """Returns (records, truth). truth[genre] = list of (name, delta, followers)."""
    rng = np.random.default_rng(seed)
    records: list[dict] = []
    truth = {g: [[name, delta, 0] for name, delta, _ in arch] for g, (_, arch) in ARCHETYPES.items()}
    for person in range(people):
        genres = [g for g in ARCHETYPES if rng.random() < GENRE_TAKE_UP[g]] or ['landscape']
        share = rng.dirichlet(np.ones(len(genres)) * 2)
        for genre, part in zip(genres, share):
            arch = ARCHETYPES[genre][1]
            pop = np.array([p for _, _, p in arch])
            main = int(rng.choice(len(arch), p=pop / pop.sum()))
            truth[genre][main][2] += 1
            switch = len(arch) > 1 and rng.random() < 0.08
            other = int(rng.choice([i for i in range(len(arch)) if i != main])) if switch else main
            bias = rng.normal(0, 0.03, len(STYLE_KEYS)) * LIMITS
            for _ in range(max(1, int(round(part * per_person)))):
                if rng.random() < 0.1:
                    records.append(record(person, genre, np.zeros(len(STYLE_KEYS)), rng, action='accepted'))
                    continue
                pick = other if switch and rng.random() < 0.3 else main
                style = vec(arch[pick][1]) + bias + rng.normal(0, 0.06, len(STYLE_KEYS)) * LIMITS
                if rng.random() < 0.03:  # an outlier edit: anything within the limits
                    style = rng.uniform(-1, 1, len(STYLE_KEYS)) * LIMITS
                records.append(record(person, genre, style, rng))
    if heavy_user:
        extreme = vec(heavy_style or HEAVY_EXTREME)
        for _ in range(heavy_user):
            records.append(record(people, 'landscape', extreme + rng.normal(0, 0.02, len(STYLE_KEYS)) * LIMITS, rng))
    return records, truth


if __name__ == '__main__':
    out = Path(sys.argv[1] if len(sys.argv) > 1 else 'synthetic-records.jsonl')
    recs, _ = generate()
    out.write_text('\n'.join(json.dumps(r) for r in recs) + '\n', encoding='utf-8')
    print(f'{len(recs)} synthetic records -> {out}')
