"""Leave-one-shoot-out evaluation of transparent recipe predictors.

  python3 scripts/recipe-predictor/loso.py <colour-sense dir>

Reads table.json (build_table.py). Writes preds.json (per photo, per model, bounded 10-slider recipe) and
metrics.json (per-slider MAE, per split). Everything stays in the local folder; nothing is committed.
"""
from __future__ import annotations
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import warnings; warnings.filterwarnings('ignore', category=RuntimeWarning)  # spurious Accelerate matmul warnings
from models import Standardiser, Ridge, Lasso, Stumps, wmedian, wquantile

W_TIER = {'TOP': 3.0, 'MIDDLE': 1.0, 'BOTTOM': 0.0}   # BOTTOM (judge's weakest 20%) is not imitated
ALPHAS = [0.3, 1, 3, 10, 30, 100, 300]
LAMS = [0.002, 0.005, 0.01, 0.02, 0.04]


def inner_pick(make, grid, X, y, w, groups):
    """Choose the hyper-parameter by leave-one-shoot-out inside the training set only."""
    best, score = grid[0], 1e18
    ug = np.unique(groups)
    fold = {s: i % 6 for i, s in enumerate(ug)}          # 6 shoot-disjoint folds inside the training set
    gf = np.array([fold[s] for s in groups])
    for g in grid:
        err = 0.0
        for s in range(6):
            te = gf == s
            tr = ~te & (w > 0)
            if tr.sum() < 20 or not (te & (w > 0)).any(): continue
            m = make(g).fit(X[tr], y[tr], w[tr])
            err += float((w[te] * np.abs(m.predict(X[te]) - y[te])).sum())
        if err < score: best, score = g, err
    return best


def run(table_dir: str) -> None:
    T = json.load(open(os.path.join(table_dir, 'table.json')))
    rows, sliders = T['rows'], T['sliders']
    names = sorted(rows[0]['x'])
    X = np.array([[r['x'][n] for n in names] for r in rows])
    Y = np.array([r['y'] for r in rows])
    tier = np.array([r['tier'] for r in rows]); shoot = np.array([r['shoot'] for r in rows])
    w0 = np.array([W_TIER[t] for t in tier])
    models = ['zero', 'global_median', 'top_median', 'ridge', 'lasso', 'stumps']
    P = {m: np.zeros_like(Y) for m in models}
    chosen = {'ridge': [], 'lasso': []}
    for s in np.unique(shoot):
        te = shoot == s; tr = ~te
        w = w0[tr]; keep = w > 0
        sc = Standardiser().fit(X[tr][keep], w[keep])
        Xtr, Xte = sc(X[tr]), sc(X[te])
        for k in range(Y.shape[1]):
            y = Y[tr, k]
            lo, hi = wquantile(y[keep], w[keep], 0.05), wquantile(y[keep], w[keep], 0.95)
            P['global_median'][te, k] = wmedian(y[keep], w[keep])
            top = tier[tr] == 'TOP'
            P['top_median'][te, k] = wmedian(y[top], np.ones(top.sum()))
            a = inner_pick(Ridge, ALPHAS, Xtr, y, w, shoot[tr]); chosen['ridge'].append(a)
            P['ridge'][te, k] = Ridge(a).fit(Xtr[keep], y[keep], w[keep]).predict(Xte)
            l = inner_pick(Lasso, LAMS, Xtr, y, w, shoot[tr]); chosen['lasso'].append(l)
            P['lasso'][te, k] = Lasso(l).fit(Xtr[keep], y[keep], w[keep]).predict(Xte)
            P['stumps'][te, k] = Stumps().fit(Xtr[keep], y[keep], w[keep]).predict(Xte)
            for m in ('ridge', 'lasso', 'stumps'):
                P[m][te, k] = np.clip(P[m][te, k], lo, hi)   # bounded: never beyond the owner's own 5th/95th percentile
    out = {r['key']: {m: [float(v) for v in P[m][i]] for m in models} for i, r in enumerate(rows)}
    json.dump({'sliders': sliders, 'models': models, 'preds': out}, open(os.path.join(table_dir, 'preds.json'), 'w'))
    json.dump({'ridge_alpha_counts': {str(a): chosen['ridge'].count(a) for a in ALPHAS},
               'lasso_lam_counts': {str(a): chosen['lasso'].count(a) for a in LAMS}}, open(os.path.join(table_dir, 'hyper.json'), 'w'))
    # per-slider MAE on TOP+MIDDLE (the imitation target) and TOP only
    for label, mask in (('TOP+MIDDLE', tier != 'BOTTOM'), ('TOP', tier == 'TOP')):
        print(label, mask.sum())
        print('%-14s' % 'model', ' '.join('%9s' % s[:9] for s in sliders), '   mean')
        for m in models:
            mae = np.abs(P[m][mask] - Y[mask]).mean(0)
            print('%-14s' % m, ' '.join('%9.3f' % v for v in mae), '%8.3f' % mae.mean())


if __name__ == '__main__':
    run(sys.argv[1])
