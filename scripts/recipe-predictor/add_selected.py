"""Append the 'selected' recipe to preds.json: only the sliders with LOSO evidence are predicted.

  python3 scripts/recipe-predictor/add_selected.py <colour-sense dir>

selected = mean(ridge, stumps) on exposure, shadows, whites, tint; 0 (leave to Auto/the photographer) elsewhere.
The slider list was chosen from the per-slider LOSO skill table (positive 90% shoot-bootstrap interval), see REPORT.
"""
import json, os, sys

PREDICT = ['exposure', 'shadows', 'whites', 'tint']


def main(d: str) -> None:
    P = json.load(open(os.path.join(d, 'preds.json')))
    idx = [P['sliders'].index(s) for s in PREDICT]
    for rec in P['preds'].values():
        r, s = rec['ridge'], rec['stumps']
        rec['selected'] = [0.5 * (r[i] + s[i]) if i in idx else 0.0 for i in range(len(r))]
    if 'selected' not in P['models']:
        P['models'].append('selected')
    json.dump(P, open(os.path.join(d, 'preds.json'), 'w'))
    print('selected added', len(P['preds']))


if __name__ == '__main__':
    main(sys.argv[1])
