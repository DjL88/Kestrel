"""Fit the 'selected' predictor on every good-fit pair and write a LOCAL coefficient file (never committed).

  python3 scripts/recipe-predictor/fit_final.py <colour-sense dir>

Output coefficients.local.json matches the shape src/core/recipePredictor.ts reads (version 1).
"""
import json, os, sys, warnings
import numpy as np
warnings.filterwarnings('ignore', category=RuntimeWarning)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models import Standardiser, Ridge, Stumps, wquantile
from loso import W_TIER, ALPHAS, inner_pick
from add_selected import PREDICT  # noqa: E402  (re-run side effect guarded below)


def main(d: str) -> None:
    T = json.load(open(os.path.join(d, 'table.json')))
    rows, sliders = T['rows'], T['sliders']
    names = sorted(rows[0]['x'])
    X = np.array([[r['x'][n] for n in names] for r in rows]); Y = np.array([r['y'] for r in rows])
    tier = np.array([r['tier'] for r in rows]); shoot = np.array([r['shoot'] for r in rows])
    w = np.array([W_TIER[t] for t in tier]); keep = w > 0
    sc = Standardiser().fit(X[keep], w[keep]); Xs = sc(X)
    model = {'version': 1, 'trainedOn': int(keep.sum()), 'features': names, 'mean': sc.mu.tolist(), 'scale': sc.sd.tolist(), 'clipZ': 4, 'sliders': {}}
    for s in PREDICT:
        k = sliders.index(s); y = Y[:, k]
        a = inner_pick(Ridge, ALPHAS, Xs, y, w, shoot)
        rg = Ridge(a).fit(Xs[keep], y[keep], w[keep]); st = Stumps().fit(Xs[keep], y[keep], w[keep])
        # Mean of the two models, written as one linear part + a list of stumps (each stump's leaf values halved).
        model['sliders'][s] = {
            'intercept': 0.5 * (float(rg.ym - rg.xm @ rg.coef) + st.base), 'coef': (0.5 * rg.coef).tolist(), 'alpha': a,
            'stumps': [{'f': j, 't': t, 'lo': 0.5 * lo, 'hi': 0.5 * hi} for j, t, lo, hi in st.trees],
            'min': wquantile(y[keep], w[keep], 0.05), 'max': wquantile(y[keep], w[keep], 0.95),
        }
    json.dump(model, open(os.path.join(d, 'coefficients.local.json'), 'w'), indent=1)
    # which inputs matter: ridge |standardised coef| and stump counts
    for s, m in model['sliders'].items():
        top = sorted(range(len(names)), key=lambda i: -abs(m['coef'][i]))[:5]
        used = {}
        for t in m['stumps']: used[names[t['f']]] = used.get(names[t['f']], 0) + 1
        print(s, 'ridge alpha', m['alpha'], 'top coef', [(names[i], round(m['coef'][i], 3)) for i in top], 'stump features', sorted(used.items(), key=lambda kv: -kv[1])[:5])


if __name__ == '__main__':
    main(sys.argv[1])
