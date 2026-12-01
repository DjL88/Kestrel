"""Proof on synthetic data: recovery error table, heavy-user check and suppression table, as Markdown.

    python tools/styles/proof.py            # prints the tables used in the PR and README
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from styles_pipeline import LIMITS, STYLE_KEYS, Settings, build_pack  # noqa: E402
from synthetic import HEAVY_EXTREME, HEAVY_NEARBY, generate, vec  # noqa: E402


def match(truth: dict, published: list[dict]) -> list[dict]:
    """Each true archetype against the nearest published style of its genre (normalised L2), if any."""
    rows = []
    for genre, archetypes in truth.items():
        mine = [p for p in published if p['genre'] == genre]
        for name, delta, followers in archetypes:
            t = vec(delta)
            if not mine:
                rows.append({'genre': genre, 'archetype': name, 'followers': followers, 'published': None})
                continue
            errs = [np.linalg.norm((vec(p['delta']) - t) / LIMITS) for p in mine]
            best = mine[int(np.argmin(errs))]
            diff = np.abs(vec(best['delta']) - t)
            rows.append({'genre': genre, 'archetype': name, 'followers': followers, 'published': best['name'],
                         'people': best['people'], 'l2': float(min(errs)), 'max_abs': float(diff.max()),
                         'worst': STYLE_KEYS[int(diff.argmax())]})
    return rows


def recovery(seed: int = 11, noise: bool = True):
    records, truth = generate(seed=seed)
    pack, report, published = build_pack(records, Settings(noise=noise))
    return match(truth, published), pack, report, published


MATCHED = 0.5  # a published style further than this (normalised L2) from an archetype did not recover it


def table(clean: list[dict], noisy: list[dict]) -> str:
    out = ['| Genre | True archetype | People who prefer it | Published as (noise on) | Error, noise off (L2 / largest slider) | Error, noise on (L2 / largest slider) |',
           '|---|---|---|---|---|---|']
    for a, b in zip(clean, noisy):
        cell = lambda r: '–' if r['published'] is None or r['l2'] > MATCHED else f"{r['l2']:.3f} / {r['max_abs']:.2f} ({r['worst']})"
        name = 'suppressed' if b['published'] is None or b['l2'] > MATCHED else b['published']
        out.append(f"| {a['genre']} | {a['archetype']} | {a['followers']} | {name} | {cell(a)} | {cell(b)} |")
    return '\n'.join(out)


def scale_check() -> str:
    """The same world with ten times the people (100 edits each): DP noise shrinks roughly as 1/people."""
    records, truth = generate(people=1000, per_person=100, seed=5)
    rows = match(truth, build_pack(records, Settings())[2])
    kept = [r for r in rows if r['published'] is not None and r['l2'] <= MATCHED]
    return (f"1000 synthetic people × 100 edits, noise on: {len(kept)} of {len(rows)} archetypes recovered, "
            f"mean L2 {np.mean([r['l2'] for r in kept]):.3f}, worst slider error {max(r['max_abs'] for r in kept):.2f}.")


def heavy_user_check(seed: int = 11) -> str:
    """One person with 20,000 edits, noise off (so only the pipeline's own weighting is measured)."""
    base_records, _ = generate(seed=seed)
    _, _, before = build_pack(base_records, Settings(noise=False))
    lines = ['| Heavy user\'s look | Landscape styles published | Nearest published style to that look (normalised L2) | Largest centroid change (slider units) | Bound: one person in n=25 (clip x limit / n) |',
             '|---|---|---|---|---|']
    for label, style in (('extreme (far from everyone)', HEAVY_EXTREME), ('near "Bright and open", more contrast', HEAVY_NEARBY)):
        records, _ = generate(seed=seed, heavy_user=20_000, heavy_style=style)
        _, _, after = build_pack(records, Settings(noise=False))
        la = [p for p in before if p['genre'] == 'landscape']
        lb = [p for p in after if p['genre'] == 'landscape']
        near = min(np.linalg.norm((vec(p['delta']) - vec(style)) / LIMITS) for p in lb)
        shift = max(min(np.abs(vec(p['delta']) - vec(q['delta'])).max() for q in la) for p in lb)
        bound = Settings().clip * float(LIMITS.max()) / 25
        lines.append(f"| {label} | {len(la)} → {len(lb)} | {near:.2f} | {shift:.3f} | ≤ {bound:.3f} |")
    return '\n'.join(lines)


def dp_table(seeds: int = 5) -> str:
    """End-to-end private clustering (dp_clustering.py): recovery at 100 and 1000 people for several pack epsilons,
    each the median over `seeds` independent noise draws."""
    from dp_clustering import DPSettings, build_pack_dp, pack_epsilon
    lines = ['| People × edits | Pack ε (δ = 1e-6) | Archetypes recovered (≥25 people) | Mean L2 (normalised) | Worst slider error | Styles published |',
             '|---|---|---|---|---|---|']
    for people, per, seed in ((100, 1000, 11), (1000, 100, 5)):
        records, truth = generate(people=people, per_person=per, seed=seed)
        for eps in (None, 4.0, 8.0, 16.0):
            found, l2s, worst, count = [], [], [], []
            for s in range(seeds if eps else 1):
                settings = DPSettings(epsilon=eps or 4.0, noise=eps is not None, seed=100 + s)
                assert abs(pack_epsilon(settings) - settings.epsilon) < 1e-6
                pack, _, published = build_pack_dp(records, settings)
                rows = [r for r in match(truth, published) if r['followers'] >= 25 and r['genre'] != 'night-astro']
                ok = [r for r in rows if r['published'] and r['l2'] <= MATCHED]
                found.append(len(ok)); count.append(len(pack['styles']))
                l2s.append(np.mean([r['l2'] for r in ok]) if ok else float('nan'))
                worst.append(max((r['max_abs'] for r in ok), default=float('nan')))
            label = 'no noise (clustering only)' if eps is None else f'{eps:g}'
            lines.append(f"| {people} × {per} | {label} | {int(np.median(found))} of {len(rows)} | {np.nanmedian(l2s):.3f} | "
                         f"{np.nanmedian(worst):.2f} | {int(np.median(count))} |")
    return '\n'.join(lines)


if __name__ == '__main__':
    clean = recovery(noise=False)[0]
    rows, pack, report, published = recovery()
    print('## Recovery (100 synthetic people × 1000 edits)\n')
    print(table(clean, rows))
    if '--scale' in sys.argv:
        print('\n' + scale_check())
    if '--dp' in sys.argv:
        print('\n## End-to-end private clustering (median of 5 noise draws)\n')
        print(dp_table())
    print('\n## Suppressed\n')
    print('| Genre | Why | People |\n|---|---|---|')
    for s in report['suppressed']:
        print(f"| {s['genre']} | {s['why']} | {s['people']} |")
    print('\n## One heavy user (20,000 extreme landscape edits) added\n')
    print(heavy_user_check())
    print(f"\nPrivacy: {report['privacy']}")
    print(f"Dropped: {report['dropped']}")
