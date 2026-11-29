"""Tests for the pilot net's data side (no torch needed): the pool loader's safeguards, nested subsets, augmentation, the curve report."""
import json
import os
import tempfile
import unittest

try:
    import numpy as np
    import scipy  # noqa: F401
    from PIL import Image
except ImportError as e:
    raise unittest.SkipTest(f"needs numpy, scipy and pillow: {e}")

from .seg import augment, curve_report
from .seg.data import PoolError, Sample, load_pool, nested_subsets

CLEAN = {"source": "matte-af", "clean": True}


def write_json(path, value):
    with open(path, "w") as f:
        json.dump(value, f)


def sample(key="k", h=120, w=160, square=(40, 60, 70, 100), band=None):
    target = np.zeros((h, w), np.float32)
    weight = np.ones((h, w), np.float32)
    if square:
        y0, y1, x0, x1 = square
        target[y0:y1, x0:x1] = 1
    if band:
        weight[band[0]:band[1], band[2]:band[3]] = 0
    image = np.full((h, w, 3), 60, np.uint8)
    image[target > 0] = 230
    return Sample(key, image, target, weight, "matte-af", False)


class PoolFixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        r = self.tmp.name
        self.previews, self.gt = os.path.join(r, "previews"), os.path.join(r, "gt")
        os.makedirs(self.previews)
        os.makedirs(self.gt)
        self.keys = [f"{i:020x}_{i:020x}" for i in range(1, 9)]
        self.pool = os.path.join(r, "pool.json")
        self.held = os.path.join(r, "held.json")
        write_json(self.pool, {"role": "training-pool", "previews": self.previews, "suffix": "_raw", "excluded_heldout_sha256": "abc",
                               "photos": [{"key": k} for k in self.keys]})
        write_json(self.held, {"keys_sha256": "abc", "photos": [{"key": "9" * 20 + "_" + "9" * 20}]})
        for i, k in enumerate(self.keys):
            Image.fromarray(np.full((20, 30, 3), 100, np.uint8)).save(os.path.join(self.previews, k + "_raw.jpg"))
            label = np.zeros((20, 30), np.uint8)
            if i % 4 != 3:
                label[5:10, 8:14] = 255
            if i == 0:
                label[0:3, 0:3] = 128
            Image.fromarray(label).save(os.path.join(self.gt, k + ".png"))
            write_json(os.path.join(self.gt, k + ".json"), {"status": "skip" if i == 7 else "ok", "start_source": "matte-af", "strokes": 3,
                                                           "unchanged": False, "start_provenance": CLEAN})

    def tearDown(self):
        self.tmp.cleanup()


class LoaderTests(PoolFixture):
    def test_loads_saved_photos_keeps_empty_masks_drops_skipped_and_ignores_the_band(self):
        samples = load_pool(self.pool, self.gt, self.held)
        self.assertEqual(len(samples), 7)  # the skipped one is out
        self.assertEqual(sum(s.target.sum() == 0 for s in samples), 1)  # one 'no subject' photo among the first seven (index 3)
        first = next(s for s in samples if s.key == self.keys[0])
        self.assertEqual(float(first.weight[1, 1]), 0.0)  # "can't tell" is ignored
        self.assertEqual(float(first.weight[7, 10]), 1.0)
        self.assertEqual(float(first.target[7, 10]), 1.0)

    def test_refuses_a_pool_that_shares_a_photo_with_the_held_out_set(self):
        write_json(self.held, {"keys_sha256": "abc", "photos": [{"key": self.keys[2]}]})
        with self.assertRaises(PoolError):
            load_pool(self.pool, self.gt, self.held)

    def test_refuses_masks_whose_start_was_not_clean(self):
        meta = os.path.join(self.gt, self.keys[1] + ".json")
        write_json(meta, {"status": "ok", "start_source": "shipped", "strokes": 0, "start_provenance": {"source": "shipped", "clean": False}})
        with self.assertRaises(PoolError):
            load_pool(self.pool, self.gt, self.held)
        write_json(meta, {"status": "ok", "start_source": "shipped", "strokes": 0})  # nothing recorded
        with self.assertRaises(PoolError):
            load_pool(self.pool, self.gt, self.held)

    def test_refuses_other_manifests_and_other_held_out_sets(self):
        write_json(self.pool, {"role": "heldout", "previews": self.previews, "photos": [{"key": k} for k in self.keys]})
        with self.assertRaises(PoolError):
            load_pool(self.pool, self.gt, self.held)
        write_json(self.pool, {"role": "training-pool", "previews": self.previews, "excluded_heldout_sha256": "other", "photos": [{"key": k} for k in self.keys]})
        with self.assertRaises(PoolError):
            load_pool(self.pool, self.gt, self.held)

    def test_refuses_a_mask_for_a_photo_that_is_not_in_the_pool(self):
        write_json(os.path.join(self.gt, "f" * 20 + "_" + "f" * 20 + ".json"), {"status": "ok", "start_provenance": CLEAN})
        with self.assertRaises(PoolError):
            load_pool(self.pool, self.gt, self.held)


class AuxTests(PoolFixture):
    def test_the_matte_start_is_loaded_and_unknown_where_the_matte_declined(self):
        start = os.path.join(self.tmp.name, "start")
        os.makedirs(start)
        mask = np.zeros((20, 30), np.uint8)
        mask[5:10, 8:14] = 255
        Image.fromarray(mask).save(os.path.join(start, self.keys[0] + ".png"))
        samples = {s.key: s for s in load_pool(self.pool, self.gt, self.held, start_dir=start)}
        self.assertEqual(float(samples[self.keys[0]].aux[7, 10]), 1.0)
        self.assertEqual(float(samples[self.keys[0]].aux[0, 0]), 0.0)
        self.assertTrue((samples[self.keys[1]].aux == 0.5).all())  # no start mask: unknown, not "background"
        self.assertIsNone(load_pool(self.pool, self.gt, self.held)[0].aux)

    def test_the_start_mask_moves_with_the_image_in_a_crop(self):
        s = sample()
        s.aux = s.target.copy()
        for seed in range(8):
            img, tgt, wgt, aux = augment.crop(s, np.random.default_rng(seed), 96, p_subject=1.0, return_aux=True)
            self.assertTrue(((aux > 0.5) == (tgt > 0.5))[wgt > 0].mean() > 0.97, f"seed {seed}")

    def test_input_channels(self):
        img = np.zeros((16, 16, 3), np.float32)
        aux = np.full((16, 16), 1.0, np.float32)
        self.assertEqual(augment.to_input(img).shape[0], 3)
        x = augment.to_input(img, with_focus=True, aux=aux)
        self.assertEqual(x.shape[0], 5)
        self.assertTrue((x[-1] == 1.0).all())  # the start mask is the LAST channel, scaled to -1..1
        s = sample()
        s.aux = s.target.copy()
        bx, _, _ = augment.batch([s], np.random.default_rng(0), 2, 64)
        self.assertEqual(bx.shape, (2, 4, 64, 64))


class SubsetTests(unittest.TestCase):
    def make(self, n=38, empties=4):
        return [sample(f"k{i:03d}", square=None if i < empties else (10, 20, 10, 20)) for i in range(n)]

    def test_subsets_are_nested_and_seeded(self):
        s = self.make()
        a, b = nested_subsets(s, 0), nested_subsets(s, 1)
        self.assertEqual([x.key for x in a], [x.key for x in nested_subsets(s, 0)])
        self.assertNotEqual([x.key for x in a], [x.key for x in b])
        self.assertEqual(sorted(x.key for x in a), sorted(x.key for x in s))
        for k in (10, 20):
            self.assertEqual({x.key for x in a[:k]}, set(x.key for x in a[:k]))
            self.assertTrue({x.key for x in a[:10]} <= {x.key for x in a[:20]})

    def test_empty_masks_are_spread_not_bunched(self):
        order = nested_subsets(self.make(), 3)
        empties = [i for i, x in enumerate(order) if x.target.sum() == 0]
        self.assertEqual(len(empties), 4)
        self.assertEqual(sum(i < 10 for i in empties), 1)
        self.assertEqual(sum(i < 20 for i in empties), 2)


class AugmentTests(unittest.TestCase):
    def test_crop_keeps_image_mask_and_weight_in_step(self):
        s = sample()
        for seed in range(12):
            img, tgt, wgt = augment.crop(s, np.random.default_rng(seed), 96, p_subject=1.0)
            self.assertEqual((img.shape, tgt.shape, wgt.shape), ((96, 96, 3), (96, 96), (96, 96)))
            self.assertTrue(tgt.sum() > 0)
            bright = img.mean(axis=2) > 150
            overlap = (bright & (tgt > 0)).sum() / max(tgt.sum(), 1)
            self.assertGreater(overlap, 0.85, f"seed {seed}")  # the mask follows the pixels through scale, rotation and flip

    def test_outside_the_photo_is_ignored_by_the_loss(self):
        s = sample()
        img, tgt, wgt = augment.crop(s, np.random.default_rng(0), 96, scale=(0.4, 0.4), p_subject=0.0, max_rotation=0, flip=False)
        self.assertTrue((wgt == 0).any() or wgt.mean() == 1.0)
        corner = Sample("c", s.image, s.target, s.weight, "x", False)
        # a crop far bigger than the photo reaches outside it: those pixels must carry no weight
        _, _, w2 = augment.crop(corner, np.random.default_rng(1), 96, scale=(0.25, 0.25), p_subject=0.0, max_rotation=0, flip=False)
        self.assertLess(float(w2.mean()), 1.0)

    def test_the_ignored_band_stays_ignored_in_the_crop(self):
        s = sample(band=(40, 60, 60, 100))
        _, _, wgt = augment.crop(s, np.random.default_rng(2), 96, scale=(1.0, 1.0), p_subject=1.0, max_rotation=0, flip=False)
        self.assertTrue((wgt == 0).any())

    def test_same_seed_same_crop_different_seed_different(self):
        s = sample()
        a = augment.crop(s, np.random.default_rng(5), 64)[0]
        b = augment.crop(s, np.random.default_rng(5), 64)[0]
        c = augment.crop(s, np.random.default_rng(6), 64)[0]
        self.assertTrue(np.array_equal(a, b))
        self.assertFalse(np.array_equal(a, c))

    def test_jitter_range_shape_and_determinism(self):
        img = np.random.default_rng(0).integers(0, 255, (40, 50, 3), dtype=np.uint8)
        a = augment.jitter(img, np.random.default_rng(3))
        self.assertEqual((a.shape, a.dtype), ((40, 50, 3), np.float32))
        self.assertTrue(0.0 <= a.min() and a.max() <= 1.0)
        self.assertTrue(np.array_equal(a, augment.jitter(img, np.random.default_rng(3))))

    def test_batch_shapes_with_and_without_the_focus_channel(self):
        samples = [sample("a"), sample("b", square=None)]
        x, y, w = augment.batch(samples, np.random.default_rng(0), 4, 64)
        self.assertEqual((x.shape, y.shape, w.shape), ((4, 3, 64, 64), (4, 1, 64, 64), (4, 1, 64, 64)))
        x, _, _ = augment.batch(samples, np.random.default_rng(0), 3, 64, with_focus=True)
        self.assertEqual(x.shape, (3, 4, 64, 64))
        self.assertTrue(np.isfinite(x).all())

    def test_a_sample_with_no_subject_still_gives_crops(self):
        img, tgt, wgt = augment.crop(sample(square=None), np.random.default_rng(0), 64, p_subject=1.0)
        self.assertEqual(float(tgt.sum()), 0.0)


class CurveReportTests(unittest.TestCase):
    def rows(self, iou, share):
        return {f"p{i}": {"iou": iou, "f2": iou / 2, "f4": iou / 2, "f8": iou / 2, "effort_strokes": 10, "subject_frac": s} for i, s in enumerate(share)}

    def test_aggregate_averages_seeds_and_reports_the_spread(self):
        runs = [{"name": f"r{s}", "variant": "rgb", "scale": 1.0, "k": 10, "seed": s, "rows": self.rows(0.1 + 0.1 * s, [0.01])} for s in range(3)]
        runs += [{"name": "big", "variant": "rgb", "scale": 1.0, "k": 38, "seed": 0, "rows": self.rows(0.5, [0.01])}]
        lines = curve_report.aggregate(runs)
        self.assertEqual([(l["k"], l["seeds"]) for l in lines], [(10, 3), (38, 1)])
        self.assertAlmostEqual(lines[0]["iou"], 0.2)
        self.assertAlmostEqual(lines[0]["iou_min"], 0.1)
        self.assertAlmostEqual(lines[0]["iou_max"], 0.3)

    def test_markdown_has_references_curve_and_size_strata(self):
        shares = [0.0, 0.001, 0.01, 0.1]
        runs = [{"name": "r", "variant": "rgb+focus", "scale": 1.0, "k": 20, "seed": 0, "rows": self.rows(0.4, shares)},
                {"name": "q", "variant": "residual", "scale": 1.0, "k": 20, "seed": 0, "rows": self.rows(0.5, shares)}]
        backgrounds = {"p0": "defocused", "p1": "defocused", "p2": "sharp or busy", "p3": "sharp or busy"}
        text = curve_report.markdown(runs, {"shipped": self.rows(0.3, shares), "matte": self.rows(0.2, shares)}, 4, backgrounds)
        for needle in ("shipped (reference)", "own net, rgb+focus, scale 1", "no subject", "under 0.5 % of frame", "2 % or more",
                       "own net residual IoU / F@4", "By background", "sharp or busy"):
            self.assertIn(needle, text)

    def test_by_group(self):
        out = curve_report.by_group(self.rows(0.5, [0.0, 0.01]), {"p0": "a", "p1": "b"})
        self.assertEqual((out["a"]["n"], out["b"]["n"]), (1, 1))

    def test_size_strata_count_the_photos(self):
        out = curve_report.by_size(self.rows(0.5, [0.0, 0.001, 0.004, 0.01, 0.5]))
        self.assertEqual([out[k]["n"] for k in ("no subject", "under 0.5 % of frame", "0.5 to 2 %", "2 % or more")], [1, 2, 1, 1])


class FinishedRunsTests(unittest.TestCase):
    def test_finds_run_folders_by_their_provenance_note(self):
        from .seg.learning_curve import finished_runs
        with tempfile.TemporaryDirectory() as r:
            os.makedirs(os.path.join(r, "own-rgb-x1-k10-seed0"))
            write_json(os.path.join(r, "own-rgb-x1-k10-seed0", "PROVENANCE.json"), {"source": "own-tiny-unet", "clean": True, "variant": "rgb", "base_scale": 1.0, "masks": 10, "seed": 0})
            os.makedirs(os.path.join(r, "shipped"))
            write_json(os.path.join(r, "shipped", "PROVENANCE.json"), {"source": "shipped", "clean": False})  # not a run of the net
            os.makedirs(os.path.join(r, "empty"))
            self.assertEqual(finished_runs(r), [{"name": "own-rgb-x1-k10-seed0", "variant": "rgb", "scale": 1.0, "k": 10, "seed": 0}])
            self.assertEqual(finished_runs(os.path.join(r, "nope")), [])


if __name__ == "__main__":
    unittest.main()
