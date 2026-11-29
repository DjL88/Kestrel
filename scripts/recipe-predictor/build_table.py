"""Join fits + tiers + dates + image/EXIF features into one local table (JSON), outside Git.

  python3 scripts/recipe-predictor/build_table.py <owner-pairs dir> <real-eval dir> <out dir>

Keeps hashes and numbers only. Never writes photo paths. Good fit = a fitted edit with lossAfter < 0.06 (the
owner-pairs 'fitted well' rule).
"""
from __future__ import annotations
import json, os, sys, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from features import image_features, exif_features

SLIDERS = ['exposure', 'shadows', 'highlights', 'whites', 'blacks', 'contrast', 'warmth', 'tint', 'vibrance', 'colour']


def main(pairs_dir: str, eval_dir: str, out_dir: str) -> None:
    fits = [json.loads(l) for l in open(os.path.join(pairs_dir, 'fits.jsonl')) if l.strip()]
    ranked = {r['key']: r for r in json.load(open(os.path.join(eval_dir, 'ranked.json')))}
    dates = {r['key']: r for r in json.load(open(os.path.join(eval_dir, 'dates.json')))}
    start = dt.date(2024, 1, 1)
    rows = []
    for f in fits:
        if 'edit' not in f or f.get('lossAfter', 1) >= 0.06:
            continue
        k = f['key']
        rk, dd = ranked.get(k), dates.get(k)
        if not rk or not dd:
            continue
        cap = dt.date.fromisoformat(dd['capture'])
        img = os.path.join(pairs_dir, 'previews', f'{k}_raw.jpg')
        if not os.path.exists(img):
            continue
        feat = {**image_features(img), **exif_features(f, (cap - start).days)}
        rows.append({'key': k, 'tier': rk['tier'], 'overall': rk['overall'], 'species': rk['species'], 'crop': f['crop'],
                     'shoot': dd['capture'], 'ncc': f['ncc'], 'lossBefore': f['lossBefore'], 'lossAfter': f['lossAfter'],
                     'y': [f['edit'][s] for s in SLIDERS], 'x': feat})
    os.makedirs(out_dir, exist_ok=True)
    json.dump({'sliders': SLIDERS, 'rows': rows}, open(os.path.join(out_dir, 'table.json'), 'w'))
    from collections import Counter
    print(len(rows), Counter(r['tier'] for r in rows), len({r['shoot'] for r in rows}), 'shoots')


if __name__ == '__main__':
    main(*sys.argv[1:4])
