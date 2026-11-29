"""Small transparent regressors in numpy: weighted ridge, weighted lasso, boosted stumps. No other dependency."""
from __future__ import annotations
import numpy as np


def wmedian(v: np.ndarray, w: np.ndarray) -> float:
    o = np.argsort(v); v, w = v[o], w[o]
    c = np.cumsum(w)
    return float(v[np.searchsorted(c, 0.5 * c[-1])])


def wquantile(v: np.ndarray, w: np.ndarray, q: float) -> float:
    o = np.argsort(v); v, w = v[o], w[o]
    c = np.cumsum(w)
    return float(v[min(len(v) - 1, np.searchsorted(c, q * c[-1]))])


class Standardiser:
    def fit(self, X, w):
        self.mu = np.average(X, axis=0, weights=w)
        sd = np.sqrt(np.average((X - self.mu) ** 2, axis=0, weights=w))
        self.sd = np.where(sd < 1e-9, 1.0, sd)
        return self

    def __call__(self, X):
        return np.clip((X - self.mu) / self.sd, -4.0, 4.0)  # clip: one odd frame must not drive a coefficient


class Ridge:
    def __init__(self, alpha: float): self.alpha = alpha

    def fit(self, X, y, w):
        w = w / w.sum()
        self.xm = (w[:, None] * X).sum(0); self.ym = float((w * y).sum())
        Xc, yc = X - self.xm, y - self.ym
        A = Xc.T @ (w[:, None] * Xc) + self.alpha * np.eye(X.shape[1]) / max(1, len(y))
        self.coef = np.linalg.solve(A, Xc.T @ (w * yc))
        return self

    def predict(self, X): return (X - self.xm) @ self.coef + self.ym


class Lasso:
    def __init__(self, lam: float, iters: int = 100): self.lam, self.iters = lam, iters

    def fit(self, X, y, w):
        w = w / w.sum()
        self.xm = (w[:, None] * X).sum(0); self.ym = float((w * y).sum())
        Xc, yc = X - self.xm, y - self.ym
        n, p = Xc.shape
        beta = np.zeros(p)
        r = yc.copy()
        z = (w[:, None] * Xc ** 2).sum(0)
        for _ in range(self.iters):
            moved = 0.0
            for j in range(p):
                if z[j] < 1e-12: continue
                rho = (w * Xc[:, j] * (r + Xc[:, j] * beta[j])).sum()
                nb = np.sign(rho) * max(abs(rho) - self.lam, 0.0) / z[j]
                if nb != beta[j]:
                    r -= Xc[:, j] * (nb - beta[j]); moved = max(moved, abs(nb - beta[j])); beta[j] = nb
            if moved < 1e-6: break
        self.coef = beta
        return self

    def predict(self, X): return (X - self.xm) @ self.coef + self.ym


class Stumps:
    """Gradient boosting of depth-1 trees (each is one threshold on one feature). Fully readable."""
    def __init__(self, rounds: int = 40, lr: float = 0.15, min_leaf: int = 8, n_thr: int = 12):
        self.rounds, self.lr, self.min_leaf, self.n_thr = rounds, lr, min_leaf, n_thr

    def fit(self, X, y, w):
        w = w / w.sum()
        self.base = float((w * y).sum())
        r = y - self.base
        self.trees = []
        for _ in range(self.rounds):
            best = None
            for j in range(X.shape[1]):
                col = X[:, j]
                for t in np.unique(np.quantile(col, np.linspace(0.1, 0.9, self.n_thr))):
                    L = col <= t
                    if L.sum() < self.min_leaf or (~L).sum() < self.min_leaf: continue
                    wl, wr = w[L].sum(), w[~L].sum()
                    vl, vr = (w[L] * r[L]).sum() / wl, (w[~L] * r[~L]).sum() / wr
                    gain = wl * vl * vl + wr * vr * vr
                    if best is None or gain > best[0]: best = (gain, j, float(t), float(vl), float(vr))
            if best is None: break
            _, j, t, vl, vr = best
            self.trees.append((j, t, self.lr * vl, self.lr * vr))
            r = r - np.where(X[:, j] <= t, self.lr * vl, self.lr * vr)
        return self

    def predict(self, X):
        out = np.full(len(X), self.base)
        for j, t, vl, vr in self.trees: out += np.where(X[:, j] <= t, vl, vr)
        return out
