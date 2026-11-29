"""Build the colour-sense REPORT tables from table.json, preds.json, render.json (all local). Prints Markdown.

  python3 scripts/recipe-predictor/analyse.py <colour-sense dir>
"""
from __future__ import annotations
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models import Ridge, Standardiser


def spearman(a, b):
    ra, rb = np.argsort(np.argsort(a)), np.argsort(np.argsort(b))
    return float(np.corrcoef(ra, rb)[0, 1])


def boot_ci(per_shoot, rng, n=2000):
    """per_shoot: list of (sum_a, sum_b, count) -> CI of 1 - sum(a)/sum(b) by resampling whole shoots."""
    arr = np.array(per_shoot); out = []
    for _ in range(n):
        s = arr[rng.integers(0, len(arr), len(arr))].sum(0)
        out.append(1 - s[0] / s[1])
    return np.percentile(out, [5, 95])


def main(d: str) -> None:
    T = json.load(open(os.path.join(d, 'table.json'))); P = json.load(open(os.path.join(d, 'preds.json')))
    R = json.load(open(os.path.join(d, 'render.json')))
    rows, sl, models = T['rows'], T['sliders'], P['models']
    Y = np.array([r['y'] for r in rows]); tier = np.array([r['tier'] for r in rows]); shoot = np.array([r['shoot'] for r in rows])
    pred = {m: np.array([P['preds'][r['key']][m] for r in rows]) for m in models}
    auto = np.array([R[r['key']]['auto']['edit'] for r in rows])
    pred['auto_now'] = auto; allm = models + ['auto_now']
    rng = np.random.default_rng(1)
    out = []
    def table(title, mask):
        out.append(f'\n### {title} (n={mask.sum()})\n')
        out.append('| model | ' + ' | '.join(sl) + ' | mean MAE | skill vs global median |')
        out.append('|---|' + '---|' * (len(sl) + 2))
        base = np.abs(pred['global_median'][mask] - Y[mask]).mean(0)
        for m in allm:
            mae = np.abs(pred[m][mask] - Y[mask]).mean(0)
            skill = 1 - mae.mean() / base.mean()
            out.append(f'| {m} | ' + ' | '.join(f'{v:.3f}' for v in mae) + f' | {mae.mean():.3f} | {skill:+.1%} |')
        # per-slider skill for the best transparent model
    nb = tier != 'BOTTOM'
    table('Per-slider MAE vs owner fitted recipe, TOP+MIDDLE', nb)
    table('Per-slider MAE, TOP only', tier == 'TOP')
    table('Per-slider MAE, all tiers incl. BOTTOM', np.ones(len(rows), bool))
    # per-slider skill (TOP+MIDDLE) with shoot-bootstrap CI for ridge, lasso, stumps
    out.append('\n### Per-slider skill vs global median, TOP+MIDDLE (90% CI by resampling shoots)\n')
    out.append('| slider | ridge | lasso | stumps | Auto now |'); out.append('|---|---|---|---|---|')
    for k, s in enumerate(sl):
        cells = []
        for m in ('ridge', 'lasso', 'stumps', 'auto_now'):
            ps = []
            for g in np.unique(shoot[nb]):
                mk = nb & (shoot == g)
                ps.append((np.abs(pred[m][mk, k] - Y[mk, k]).sum(), np.abs(pred['global_median'][mk, k] - Y[mk, k]).sum(), mk.sum()))
            tot = np.array(ps).sum(0); lo, hi = boot_ci(ps, rng)
            cells.append(f'{1 - tot[0] / tot[1]:+.0%} ({lo:+.0%} to {hi:+.0%})')
        out.append(f'| {s} | ' + ' | '.join(cells) + ' |')

    # render-based: does the recipe move the picture toward the owner's final?
    out.append('\n### Moves the photo toward the owner\'s final (rendered with the app\'s own tone maths)\n')
    names = ['identity'] + allm
    def met(m, key):
        return np.array([R[r['key']]['auto' if m == 'auto_now' else m][key] for r in rows])
    ident_loss = met('identity', 'loss'); ident_dL = np.abs(met('identity', 'dL')); ident_dC = np.abs(met('identity', 'dC')); ident_cast = met('identity', 'dCast')
    splits = {
        'all TOP+MIDDLE': nb,
        'dark / low-key (p50 luma<0.25)': nb & (np.array([r['x']['l_p50'] for r in rows]) < 0.25),
        'high ISO (>3200)': nb & (np.array([2 ** r['x']['log2_iso'] for r in rows]) > 3200),
        'bright background (bg luma>0.6)': nb & (np.array([r['x']['bg_l'] for r in rows]) > 0.6),
        'controls (p50 0.35-0.65, clip<1%)': nb & (np.array([r['x']['l_p50'] for r in rows]) >= 0.35) & (np.array([r['x']['l_p50'] for r in rows]) <= 0.65) & (np.array([r['x']['clip_hi'] for r in rows]) < 0.01),
        'kingfisher (orange subject)': nb & (np.array([r['species'] for r in rows]) == 'kingfisher'),
        'TOP only': tier == 'TOP',
    }
    for sname, mask in splits.items():
        out.append(f'\n**{sname}** (n={mask.sum()}, {len(set(shoot[mask]))} shoots)\n')
        out.append('| recipe | mean Oklab loss (lower better) | loss better than doing nothing | lightness closer | colour (chroma) closer | cast closer | mean dL | mean dChroma |')
        out.append('|---|---|---|---|---|---|---|---|')
        orc = np.array([r['lossAfter'] for r in rows])
        out.append(f'| oracle (owner fitted recipe) | {orc[mask].mean():.3f} | - | - | - | - | - | - |')
        for m in names:
            if m in ('zero',): continue
            loss = met(m, 'loss'); dL = met(m, 'dL'); dC = met(m, 'dC'); cast = met(m, 'dCast')
            f = lambda a: f'{a[mask].mean():.3f}'
            out.append(f'| {m} | {f(loss)} | {(loss[mask] < ident_loss[mask] - 1e-4).mean():.0%} | {(np.abs(dL[mask]) < ident_dL[mask]).mean():.0%} | {(np.abs(dC[mask]) < ident_dC[mask]).mean():.0%} | {(cast[mask] < ident_cast[mask]).mean():.0%} | {dL[mask].mean():+.3f} | {dC[mask].mean():+.4f} |')
    # Auto verdicts
    v = [R[r['key']]['auto']['verdict'] for r in rows]
    out.append('\nAuto (current main, no subject mask) verdicts on these frames: ' + ', '.join(f'{k} {v.count(k)}' for k in sorted(set(v))))

    # Cast judge: does reading colour from neutral/background beat the whole-frame mean?
    out.append('\n### Colour-cast judge: where the cast is read from\n')
    X = lambda n: np.array([r['x'][n] for r in rows])
    kf = np.array([r['species'] for r in rows]) == 'kingfisher'
    iw, it = sl.index('warmth'), sl.index('tint')
    out.append('Spearman correlation of the owner\'s fitted warmth (negative = owner cools a warm frame) with each measure, TOP+MIDDLE:\n')
    out.append('| measure | all | kingfisher | not kingfisher |'); out.append('|---|---|---|---|')
    for lab, n, col in (('whole-frame mean b (blue-yellow)', 'frame_b', iw), ('neutral blocks b', 'neutral_b', iw), ('border ring b', 'ring_b', iw), ('whole-frame R-B', 'frame_rb', iw),
                        ('whole-frame mean a (green-red)', 'frame_a', it), ('neutral blocks a (tint)', 'neutral_a', it), ('border ring a (tint)', 'ring_a', it)):
        x, y = X(n), Y[:, col]
        c = lambda m: f'{spearman(x[m], y[m]):+.2f}'
        out.append(f'| {lab} -> {"warmth" if col == iw else "tint"} | {c(nb)} | {c(nb & kf)} | {c(nb & ~kf)} |')
    # Tiny LOSO models: cast read from the whole frame vs from neutral+ring
    def loso_cast(feats, col):
        Xf = np.stack([X(f) for f in feats], 1); err = np.zeros(len(rows)); base = np.zeros(len(rows))
        for g in np.unique(shoot):
            te = shoot == g; tr = (~te) & nb
            sc = Standardiser().fit(Xf[tr], np.ones(tr.sum()))
            m = Ridge(3).fit(sc(Xf[tr]), Y[tr, col], np.ones(tr.sum()))
            err[te] = np.abs(m.predict(sc(Xf[te])) - Y[te, col]); base[te] = np.abs(np.median(Y[tr, col]) - Y[te, col])
        return err, base
    out.append('\nLOSO MAE of warmth / tint from a 2-feature ridge (TOP+MIDDLE), versus predicting the median:\n')
    out.append('| inputs | warmth MAE | tint MAE | all | kingfisher only (warmth) | kingfisher only (tint) |'); out.append('|---|---|---|---|---|---|')
    for lab, fw, ft in (('median only', None, None), ('whole-frame mean (frame_b, frame_a)', ['frame_b', 'frame_a'], ['frame_b', 'frame_a']),
                        ('neutral+ring (neutral_b, ring_b, neutral_a, ring_a)', ['neutral_b', 'ring_b', 'neutral_a', 'ring_a'], ['neutral_b', 'ring_b', 'neutral_a', 'ring_a'])):
        if fw is None:
            _, bw = loso_cast(['frame_b'], iw); _, bt = loso_cast(['frame_b'], it); ew, et = bw, bt
        else:
            ew, _ = loso_cast(fw, iw); et, _ = loso_cast(ft, it)
        out.append(f'| {lab} | {ew[nb].mean():.3f} | {et[nb].mean():.3f} | n={nb.sum()} | {ew[nb & kf].mean():.3f} | {et[nb & kf].mean():.3f} |')
    print('\n'.join(out))


if __name__ == '__main__':
    main(sys.argv[1])
