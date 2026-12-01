"""End-to-end private clustering (dp_clustering.py), synthetic data only."""
from __future__ import annotations

import json
import math
import sys
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from dp_clustering import DPSettings, build_pack_dp, pack_epsilon, public_seeds  # noqa: E402
from proof import MATCHED, match  # noqa: E402
from styles_pipeline import LIMITS, STYLE_KEYS  # noqa: E402
from synthetic import HEAVY_EXTREME, generate, vec  # noqa: E402

FAST = dict(people=100, per_person=200, seed=3)


class Accounting(unittest.TestCase):
    def test_sigmas_spend_exactly_the_pack_budget(self):
        for eps in (1.0, 4.0, 8.0, 16.0):
            s = DPSettings(epsilon=eps)
            self.assertAlmostEqual(pack_epsilon(s), eps, places=6)

    def test_more_budget_means_less_noise_and_more_rounds_mean_more(self):
        a, b = DPSettings(epsilon=4).sigmas(), DPSettings(epsilon=8).sigmas()
        self.assertGreater(a[0], b[0])
        self.assertGreater(DPSettings(iterations=8).sigmas()[0], DPSettings(iterations=4).sigmas()[0])

    def test_zcdp_conversion_matches_the_formula(self):
        s = DPSettings(epsilon=4, delta=1e-6)
        rho = s.rho()
        self.assertAlmostEqual(rho + 2 * math.sqrt(rho * math.log(1e6)), 4, places=9)

    def test_seeds_use_no_data(self):
        seeds = public_seeds()
        self.assertEqual(seeds.shape, (13, len(STYLE_KEYS)))
        self.assertTrue(np.array_equal(seeds, public_seeds()))


class Recovery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.records, cls.truth = generate(**FAST)

    def test_clustering_from_public_seeds_finds_the_archetypes(self):
        _, _, published = build_pack_dp(self.records, DPSettings(noise=False))
        rows = [r for r in match(self.truth, published) if r['followers'] >= 30 and r['genre'] != 'night-astro']
        self.assertTrue(rows)
        for row in rows:
            self.assertTrue(row['published'] and row['l2'] < 0.1, row)

    def test_small_genres_are_never_published_and_the_pack_states_one_epsilon(self):
        pack, report, _ = build_pack_dp(self.records, DPSettings(epsilon=16))
        self.assertNotIn('night-astro', {g for s in pack['styles'] for g in s['genres']})
        self.assertTrue(pack['privacy']['endToEnd'])
        self.assertEqual(pack['privacy']['epsilon'], 16)
        self.assertAlmostEqual(report['privacy']['checkedEpsilon'], 16, places=3)
        for s in pack['styles']:
            self.assertGreaterEqual(s['people'], 25)
        text = json.dumps(pack)
        self.assertNotIn(self.records[0]['subject'], text)

    def test_a_heavy_user_is_one_bounded_voice(self):
        records, _ = generate(**FAST, heavy_user=5000, heavy_style=HEAVY_EXTREME)
        _, _, published = build_pack_dp(records, DPSettings(noise=False))
        for p in published:
            self.assertGreater(np.linalg.norm((vec(p['delta']) - vec(HEAVY_EXTREME)) / LIMITS), 0.5)

    def test_more_people_recover_better_at_the_same_epsilon(self):
        big, truth = generate(people=400, per_person=50, seed=4)
        _, _, published = build_pack_dp(big, DPSettings(epsilon=8))
        rows = [r for r in match(truth, published) if r['followers'] >= 60]
        self.assertTrue(all(r['published'] and r['l2'] <= MATCHED for r in rows), rows)


if __name__ == '__main__':
    unittest.main()
