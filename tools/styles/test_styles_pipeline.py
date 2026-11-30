"""Unit tests for the community styles pipeline (synthetic data only). Run: python -m pytest tools/styles
(or python -m unittest discover -s tools/styles -p 'test_*.py')."""
from __future__ import annotations

import hashlib
import json
import re
import sys
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from styles_pipeline import (  # noqa: E402
    LIMITS, STYLE_DELTA_LIMITS, STYLE_KEYS, Report, Settings, analytic_gaussian_sigma, anonymise, build_pack, clip,
    genre_of, manifest_entry, read_records, style_name,
)
from synthetic import HEAVY_EXTREME, HEAVY_NEARBY, generate, vec  # noqa: E402
from proof import match  # noqa: E402

REPO = HERE.parent.parent
FAST = dict(people=100, per_person=200, seed=3)


class Shared:
    records = truth = None
    results: dict = {}

    @classmethod
    def run(cls, noise: bool):
        if cls.records is None:
            cls.records, cls.truth = generate(**FAST)
        if noise not in cls.results:
            cls.results[noise] = build_pack(cls.records, Settings(noise=noise, bootstraps=10))
        return cls.results[noise]


class SchemaAndAnonymity(unittest.TestCase):
    def test_limits_match_the_app(self):
        text = (REPO / 'src/core/styles.ts').read_text(encoding='utf-8')
        block = re.search(r'STYLE_DELTA_LIMITS[^{]*\{([^}]*)\}', text).group(1)
        app = {k: float(v) for k, v in re.findall(r'(\w+):\s*([0-9.]+)', block)}
        self.assertEqual(app, {k: float(v) for k, v in STYLE_DELTA_LIMITS.items()})
        keys = re.search(r'STYLE_KEYS = \[([^\]]*)\]', text).group(1)
        self.assertEqual(tuple(re.findall(r"'(\w+)'", keys)), STYLE_KEYS)

    def test_free_text_unknown_fields_and_non_edits_are_dropped(self):
        good = generate(people=1, per_person=5, seed=1)[0]
        edited = next(r for r in good if r['action'] == 'edited')
        ctx = edited['context']
        bad = [
            {**edited, 'fileName': 'IMG_0001.NEF', 'ref': 'a'},
            {**edited, 'context': {**ctx, 'lens': 'my lens, bought in Leeds on 3 May!'}, 'ref': 'b'},
            {**edited, 'context': {**ctx, 'camera': {'make': 'Nikon', 'model': 'Z 8', 'serial': '123'}}, 'ref': 'c'},
            {**edited, 'context': {**ctx, 'iso': 123}, 'ref': 'd'},
            {**edited, 'context': {**ctx, 'scene': 'my back garden'}, 'ref': 'e'},
            {**edited, 'final': {'exposure': float('nan')}, 'ref': 'f'},
            {**edited, 'final': {'clarity': 0.5}, 'ref': 'g'},
            {**edited, 'subject': 'alice@example.com', 'ref': 'h'},
            {**edited, 'capability': 'colour', 'ref': 'i'},
            {**edited, 'action': 'accepted', 'ref': 'j'},
        ]
        report = Report()
        self.assertEqual(read_records(bad + [edited], report), [edited])
        self.assertEqual(sum(report.dropped.values()), len(bad))

    def test_latest_version_of_a_photo_wins(self):
        edited = next(r for r in generate(people=1, per_person=5, seed=1)[0] if r['action'] == 'edited')
        newer = {**edited, 'final': {**edited['final'], 'exposure': 9.0}}
        report = Report()
        self.assertEqual(read_records([edited, newer], report), [newer])
        self.assertEqual(report.dropped, {'older version of the same photo (latest wins)': 1})

    def test_pseudonyms_days_and_rare_cameras_never_leave(self):
        records = generate(people=30, per_person=20, seed=2)[0]
        report = Report()
        rows = anonymise(read_records(records, report), Settings(), report)
        self.assertTrue(all(isinstance(r.person, int) for r in rows))
        self.assertIn('other', {r.camera for r in rows})  # 'Rarecam One' has fewer than 25 people
        pack, rep, _ = build_pack(records, Settings(k_min=5, n_min=10, bootstraps=4))
        text = json.dumps(pack) + json.dumps(rep, default=str)
        for record in records[:50]:
            self.assertNotIn(record['subject'], text)
        self.assertNotIn('2026-11-30T', text)
        self.assertNotIn('Rarecam', text)
        self.assertNotIn('Nikon', json.dumps(pack), 'cameras are never in the pack')

    def test_genre_follows_the_app_and_unknown_stays_unknown(self):
        self.assertEqual(genre_of('bird', 'in-flight'), 'birds-in-flight')
        self.assertEqual(genre_of('building', 'building'), 'architecture')
        self.assertEqual(genre_of('bird', None), 'perched-birds')
        self.assertEqual(genre_of('landscape', 'sunset'), 'golden-hour')
        self.assertIsNone(genre_of('scene', None))
        self.assertIsNone(genre_of(None, 'in-flight'))


class Privacy(unittest.TestCase):
    def test_analytic_gaussian_is_smaller_than_the_classic_bound_and_monotone(self):
        classic = np.sqrt(2 * np.log(1.25 / 1e-6)) / 0.5
        self.assertLess(analytic_gaussian_sigma(0.5, 1e-6), classic)
        self.assertGreater(analytic_gaussian_sigma(0.5, 1e-6), analytic_gaussian_sigma(2.0, 1e-6))
        self.assertAlmostEqual(analytic_gaussian_sigma(1.0, 1e-6, 2.0), 2 * analytic_gaussian_sigma(1.0, 1e-6, 1.0), places=3)

    def test_clipping_bounds_one_person(self):
        self.assertAlmostEqual(float(np.linalg.norm(clip(np.ones(14) * 5, 1.0))), 1.0)
        v = np.array([0.1] * 14)
        self.assertTrue(np.array_equal(clip(v, 1.0), v))

    def test_every_published_style_meets_the_bars_and_states_them(self):
        pack, report, published = Shared.run(noise=True)
        self.assertGreaterEqual(pack['privacy']['minPeople'], 25)
        for style in pack['styles']:
            self.assertGreaterEqual(style['people'], 25)
            self.assertGreaterEqual(style['photos'], 500)
            self.assertEqual(style['people'] % 5, 0, 'people are shown in coarse steps')
        for p in published:
            self.assertLessEqual(p['max_share'], 1 / 25, 'no one is more than 1/25 of a style')

    def test_small_genres_and_rare_styles_are_suppressed_and_reported(self):
        pack, report, _ = Shared.run(noise=True)
        genres = {g for s in pack['styles'] for g in s['genres']}
        self.assertNotIn('night-astro', genres)
        whys = [(s['genre'], s['why']) for s in report['suppressed']]
        self.assertIn(('night-astro', 'fewer than 25 people in the genre'), whys)
        self.assertTrue(any(g == 'landscape' for g, _ in whys), 'the rare landscape look is suppressed')
        for cell in report['camera_cells']:
            self.assertTrue(cell['people'] == '<25' or cell['people'] >= 25)


class Recovery(unittest.TestCase):
    def test_clustering_recovers_every_archetype_with_enough_people(self):
        _, _, published = Shared.run(noise=False)
        rows = match(Shared.truth, published)
        for row in rows:
            if row['followers'] >= 30 and row['genre'] != 'night-astro':
                self.assertIsNotNone(row['published'], row)
                self.assertLess(row['l2'], 0.1, row)

    def test_noise_keeps_published_styles_near_their_archetypes(self):
        _, _, published = Shared.run(noise=True)
        rows = match(Shared.truth, published)
        strong = [r for r in rows if r['followers'] >= 40 and r['published']]
        self.assertTrue(strong)
        for row in strong:
            self.assertLess(row['max_abs'], 0.35, row)

    def test_a_heavy_user_cannot_create_or_skew_a_style(self):
        _, _, before = Shared.run(noise=False)
        for style in (HEAVY_EXTREME, HEAVY_NEARBY):
            records, _ = generate(**FAST, heavy_user=5000, heavy_style=style)
            _, _, after = build_pack(records, Settings(noise=False, bootstraps=10))
            la = [p for p in before if p['genre'] == 'landscape']
            lb = [p for p in after if p['genre'] == 'landscape']
            self.assertEqual(len(la), len(lb), 'no new style')
            for p in lb:
                self.assertGreater(np.linalg.norm((vec(p['delta']) - vec(style)) / LIMITS), 0.4)
                shift = min(np.abs(vec(p['delta']) - vec(q['delta'])).max() for q in la)
                self.assertLessEqual(shift, Settings().clip * LIMITS.max() / 25 + 0.011)


class Output(unittest.TestCase):
    def test_names_are_plain_words(self):
        self.assertEqual(style_name({}), 'Natural')
        self.assertEqual(style_name({'exposure': 0.4, 'warmth': 0.2}), 'Bright and warm')
        self.assertEqual(style_name({'exposure': -0.4}), 'Low-key')
        pack, _, _ = Shared.run(noise=True)
        for s in pack['styles']:
            self.assertRegex(s['name'], r'^[A-Z][a-z-]+( and [a-z-]+)?( \d)?$')

    def test_pack_shape_matches_the_app_parser_and_the_manifest(self):
        pack, _, _ = Shared.run(noise=True)
        self.assertEqual((pack['format'], pack['version']), ('kestrel-styles-pack', 1))
        self.assertRegex(pack['day'], r'^\d{4}-\d{2}-\d{2}$')
        for s in pack['styles']:
            self.assertRegex(s['id'], r'^[a-z0-9-]{1,60}$')
            self.assertTrue(set(s['delta']) <= set(STYLE_KEYS))
            for k, v in s['delta'].items():
                self.assertLessEqual(abs(v), STYLE_DELTA_LIMITS[k])
        data = json.dumps(pack).encode()
        entry = manifest_entry(data, 1, '2026.11.30')
        self.assertEqual(entry['sha256'], hashlib.sha256(data).hexdigest())
        self.assertRegex(entry['path'], r'^/data/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,179}$')
        self.assertEqual(entry['kind'], 'styles-pack')


if __name__ == '__main__':
    unittest.main()
