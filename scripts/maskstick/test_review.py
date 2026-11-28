"""Tests for the second round of owner-facing tools: the blind A/B picker, the scorer's pick and unchanged-save reports,
the training-pool picker and the fixer's pool mode (clean start sources only)."""
import io
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

try:
    import numpy as np
    import scipy  # noqa: F401
    from PIL import Image
except ImportError as e:
    raise unittest.SkipTest(f"needs numpy, scipy and pillow: {e}")

from http.server import ThreadingHTTPServer

from . import fixer, picker
from . import score as S
from . import select_pool as P


def write_png(path, array):
    Image.fromarray(np.asarray(array, np.uint8)).save(path)


def write_json(path, value):
    with open(path, "w") as f:
        json.dump(value, f)


def read_json(path):
    with open(path) as f:
        return json.load(f)


class PickerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        r = self.tmp.name
        self.previews = os.path.join(r, "previews")
        os.makedirs(self.previews)
        self.keys = [f"{i:020x}_{i:020x}" for i in range(1, 7)]
        for k in self.keys:
            Image.fromarray(np.full((30, 50, 3), 100, np.uint8)).save(os.path.join(self.previews, k + "_raw.jpg"))
        for name, value in (("shipped", 255), ("matte", 128)):
            os.makedirs(os.path.join(r, name))
            for k in self.keys[:5]:  # the sixth key has no mask from either source; the fifth none from matte (below)
                write_png(os.path.join(r, name, k + ".png"), np.full((30, 50), value, np.uint8))
        os.remove(os.path.join(r, "matte", self.keys[4] + ".png"))
        write_json(os.path.join(r, "m.json"), {"previews": self.previews, "suffix": "_raw", "photos": [{"key": k} for k in self.keys]})
        self.out = os.path.join(r, "picks")
        self.p = picker.Picker(os.path.join(r, "m.json"), {"shipped": os.path.join(r, "shipped"), "matte": os.path.join(r, "matte")}, self.out)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), picker.handler(self.p, b"<html></html>"))
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def url(self, path):
        return f"http://127.0.0.1:{self.port}{path}"

    def test_sides_are_stable_balanced_and_independent_of_argument_order(self):
        keys = [f"k{i}" for i in range(400)]
        left = [picker.side_order(k, ["matte", "shipped"])[0] for k in keys]
        self.assertEqual(left, [picker.side_order(k, ["shipped", "matte"])[0] for k in keys])
        self.assertTrue(150 < left.count("matte") < 250)
        self.assertEqual(set(picker.side_order("k1", ["matte", "shipped"])), {"matte", "shipped"})

    def test_the_page_is_never_told_which_side_is_which(self):
        queue = urllib.request.urlopen(self.url("/api/queue")).read().decode()
        info = urllib.request.urlopen(self.url(f"/info/{self.keys[0]}")).read().decode()
        for text in (queue, info):
            self.assertNotIn("shipped", text)
            self.assertNotIn("matte", text)

    def test_each_side_serves_the_mask_of_its_hidden_source(self):
        for k in self.keys[:4]:
            for side in ("left", "right"):
                body = urllib.request.urlopen(self.url(f"/mask/{k}/{side}")).read()
                value = int(np.asarray(Image.open(io.BytesIO(body)))[0, 0])
                self.assertEqual(value, 255 if self.p.source_on(k, side) == "shipped" else 128)

    def test_a_source_with_no_mask_gives_a_blank_mask_and_says_so(self):
        k = self.keys[4]  # matte made none
        side = "left" if self.p.source_on(k, "left") == "matte" else "right"
        body = urllib.request.urlopen(self.url(f"/mask/{k}/{side}")).read()
        self.assertEqual(int(np.asarray(Image.open(io.BytesIO(body))).max()), 0)
        self.assertEqual(np.asarray(Image.open(io.BytesIO(body))).shape, (30, 50))
        info = json.loads(urllib.request.urlopen(self.url(f"/info/{k}")).read())
        self.assertFalse(info[f"{side}_made"])

    def test_saving_maps_the_side_back_to_the_source(self):
        k = self.keys[0]
        left, right = picker.side_order(k, ["shipped", "matte"])
        for choice, winner in (("left", left), ("right", right), ("both", "both"), ("neither", "neither")):
            req = urllib.request.Request(self.url(f"/save/{k}?choice={choice}&ms=4200"), data=b"", method="POST")
            self.assertEqual(urllib.request.urlopen(req).status, 200)
            record = read_json(os.path.join(self.out, k + ".json"))
            self.assertEqual((record["choice"], record["winner"], record["ms"]), (choice, winner, 4200))
            self.assertEqual({record["left"], record["right"]}, {"shipped", "matte"})
        self.assertEqual(json.loads(urllib.request.urlopen(self.url("/api/queue")).read())[0]["done"], True)

    def test_bad_choice_and_unknown_key_are_refused(self):
        for path in (f"/save/{self.keys[0]}?choice=maybe", "/save/nope?choice=left"):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(urllib.request.Request(self.url(path), data=b"", method="POST"))
            self.assertEqual(cm.exception.code, 400)

    def test_it_writes_only_to_its_own_folder_and_needs_exactly_two_sources(self):
        urllib.request.urlopen(urllib.request.Request(self.url(f"/save/{self.keys[1]}?choice=both"), data=b"", method="POST"))
        self.assertEqual(sorted(os.listdir(self.out)), [self.keys[1] + ".json"])
        with self.assertRaises(ValueError):
            picker.Picker(os.path.join(self.tmp.name, "m.json"), {"a": "x"}, self.out)


class PickScoringTests(unittest.TestCase):
    def test_sign_test_numbers(self):
        r = S.sign_test(8, 2)
        self.assertEqual(r["n"], 10)
        self.assertAlmostEqual(r["p"], 0.109375, places=6)
        self.assertLess(r["lo"], 0.8)
        self.assertGreater(r["hi"], 0.8)
        self.assertLess(r["lo"], 0.5)  # 8 of 10 cannot exclude a coin toss
        self.assertTrue(S.sign_test(20, 2)["lo"] > 0.5)
        self.assertTrue(np.isnan(S.sign_test(0, 0)["p"]))

    def test_win_rates_per_stratum_and_the_both_made_a_mask_row(self):
        photos = [{"key": f"k{i}", "likely_defocused": i < 6, "lens_group": "tele" if i % 2 else "macro"} for i in range(10)]
        picks = {}
        for i in range(10):
            winner = "matte" if i < 3 else "shipped" if i < 7 else "both" if i < 9 else "neither"
            picks[f"k{i}"] = {"left": "matte", "right": "shipped", "choice": "x", "winner": winner, "ms": 3000,
                              "made": {"matte": True, "shipped": i != 5}}
        report = S.pick_report(picks, {"photos": photos}, "matte", "shipped")
        rows = {r["stratum"]: r for r in report["rows"]}
        total = rows["all photos"]
        self.assertEqual((total["a_better"], total["b_better"], total["both_fine"], total["neither"]), (3, 4, 2, 1))
        self.assertEqual(total["n"], 7)
        easy = rows["defocused background (focus statistic)"]
        self.assertEqual((easy["photos"], easy["a_better"], easy["b_better"]), (6, 3, 3))
        hard = rows["sharp or busy background (focus statistic)"]
        self.assertEqual(hard["photos"], 4)
        self.assertEqual(rows["all photos (both made a mask)"]["photos"], 9)
        self.assertEqual(report["median_seconds"], 3.0)
        self.assertIn("lens: macro", rows)

    def test_pick_report_needs_exactly_two_sources(self):
        picks = {"k": {"left": "a", "right": "b", "winner": "a", "made": {}, "ms": 1}, "j": {"left": "c", "right": "a", "winner": "a", "made": {}, "ms": 1}}
        with self.assertRaises(ValueError):
            S.pick_report(picks, {"photos": []})

    def test_cli_with_picks_alone(self):
        with tempfile.TemporaryDirectory() as r:
            os.makedirs(os.path.join(r, "picks"))
            write_json(os.path.join(r, "m.json"), {"photos": [{"key": "k1", "likely_defocused": True, "lens_group": "tele"}]})
            write_json(os.path.join(r, "picks", "k1.json"), {"left": "matte", "right": "shipped", "choice": "left", "winner": "matte",
                                                              "ms": 2500, "made": {"matte": True, "shipped": True}})
            self.assertEqual(S.main(["--picks", os.path.join(r, "picks"), "--manifest", os.path.join(r, "m.json"), "--out", os.path.join(r, "out")]), 0)
            with open(os.path.join(r, "out", "report.md")) as f:
                text = f.read()
            self.assertIn("Blind A/B picks", text)
            self.assertIn("sign-test p", text)


class UnchangedAndEmptyTests(unittest.TestCase):
    def make_truth(self):
        def gt(kind):
            a = np.zeros((100, 200), np.uint8)
            if kind == "normal":
                a[20:80, 30:150] = 255
            elif kind == "tiny":
                a[50:55, 50:55] = 255  # 25 px of 20000: 0.125 % but under the 0.05 % rule? no: see threshold below
            return a
        metas = {"a": ("shipped", 0, "normal"), "b": ("shipped", 6, "normal"), "c": ("matte", 0, "normal"), "d": ("matte", 0, "normal"),
                 "e": ("matte", 9, "normal"), "f": (None, 0, "empty"), "g": ("matte", 0, "tiny")}
        return {k: {"gt": gt(kind), "meta": {"status": "ok", "start_source": start, "strokes": strokes, "seconds": 10.0 + strokes}}
                for k, (start, strokes, kind) in metas.items()}

    def test_accept_unchanged_rate_per_start_source(self):
        report = S.unchanged_report(self.make_truth())
        self.assertEqual((report["shipped"]["started"], report["shipped"]["unchanged"]), (2, 1))
        self.assertEqual((report["matte"]["started"], report["matte"]["unchanged"]), (4, 3))
        self.assertEqual(report["blank"]["started"], 1)
        self.assertAlmostEqual(report["matte"]["rate"], 0.75)

    def test_empty_and_almost_empty_masks_are_listed(self):
        flagged = S.empty_subject(self.make_truth(), tiny=0.002)
        self.assertEqual(flagged["empty"], ["f"])
        self.assertEqual(flagged["tiny"], ["g"])

    def test_report_has_both_sections_and_the_comparison_without_unchanged_photos(self):
        truth = self.make_truth()
        with tempfile.TemporaryDirectory() as r:
            for name in ("shipped", "matte"):
                os.makedirs(os.path.join(r, name))
                for k, item in truth.items():
                    mask = item["gt"] if item["meta"]["start_source"] == name else np.zeros_like(item["gt"])
                    write_png(os.path.join(r, name, k + ".png"), mask)
            results = [S.score_source(n, os.path.join(r, n), truth) for n in ("shipped", "matte")]
            text = S.markdown(results, ("matte", "shipped"), [], None, truth)
        self.assertIn("Starting masks and unchanged saves", text)
        self.assertIn("Fixed masks to confirm", text)
        self.assertIn("leaving out the", text)
        self.assertIn("`f", text)

    def test_unchanged_flag_and_blank_start(self):
        self.assertTrue(S.is_unchanged({"status": "ok", "strokes": 0}))
        self.assertFalse(S.is_unchanged({"status": "ok", "strokes": 3}))
        self.assertFalse(S.is_unchanged({"status": "skip", "strokes": 0}))
        self.assertFalse(S.is_unchanged({"status": "ok"}))


class PoolTests(unittest.TestCase):
    def test_disjoint_from_the_held_out_set_by_key_and_by_time(self):
        cands = [{"key": "h1", "time": 1000.0}, {"key": "near", "time": 1000.0 + 200}, {"key": "far", "time": 1000.0 + 3600}, {"key": "none", "time": None}]
        kept, removed = P.disjoint_from(cands, {"h1"}, [1000.0], 15 * 60)
        self.assertEqual([c["key"] for c in kept], ["far", "none"])
        self.assertEqual(removed, {"in_heldout": 1, "near_in_time": 1})

    def test_a_preview_without_orientation_gets_the_raws(self):
        buf = io.BytesIO()
        Image.fromarray(np.zeros((40, 60, 3), np.uint8)).save(buf, "JPEG")  # landscape, no EXIF
        image, why = P.upright_preview(buf.getvalue(), 8)  # the RAW says portrait
        self.assertEqual(why, "ok")
        self.assertEqual(image.size, (40, 60))
        image, why = P.upright_preview(buf.getvalue(), 1)
        self.assertEqual((why, image.size), ("ok", (60, 40)))

    def test_a_preview_that_disagrees_with_the_raw_is_refused(self):
        buf = io.BytesIO()
        Image.fromarray(np.zeros((60, 40, 3), np.uint8)).save(buf, "JPEG")  # already portrait, no EXIF
        image, why = P.upright_preview(buf.getvalue(), 8)  # rotating it would make it landscape: it was pre-rotated or the data is wrong
        self.assertIsNone(image)
        self.assertEqual(why, "orientation-mismatch")


class PoolFixerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.r = self.tmp.name
        self.previews = os.path.join(self.r, "previews")
        os.makedirs(self.previews)
        self.keys = [f"{i:020x}_{i:020x}" for i in range(1, 201)]
        for k in self.keys[:3]:
            Image.fromarray(np.full((20, 30, 3), 90, np.uint8)).save(os.path.join(self.previews, k + "_raw.jpg"))
        self.manifest = os.path.join(self.r, "pool.json")
        write_json(self.manifest, {"role": "training-pool", "previews": self.previews, "suffix": "_raw", "photos": [{"key": k} for k in self.keys]})
        for name, clean in (("matte", True), ("shipped", False), ("unlabelled", None)):
            d = os.path.join(self.r, name)
            os.makedirs(d)
            for k in self.keys:
                write_png(os.path.join(d, k + ".png"), np.full((20, 30), 255, np.uint8))
            if clean is not None:
                write_json(os.path.join(d, "PROVENANCE.json"), {"source": name, "clean": clean})
        self.heldout = {"zzzz"}

    def tearDown(self):
        self.tmp.cleanup()

    def state(self, proposals, **kw):
        folders = {n: os.path.join(self.r, n) for n in proposals}
        return fixer.State(self.manifest, folders, os.path.join(self.r, "gt"), pool=True, heldout_keys=kw.pop("heldout", self.heldout), **kw)

    def test_a_clean_source_is_accepted_and_recorded(self):
        st = self.state(["matte"], blank_share=0.0)
        self.assertEqual({st.start_source(k) for k in self.keys}, {"matte"})

    def test_the_shipped_mask_or_an_unlabelled_folder_is_refused(self):
        for bad in (["shipped"], ["matte", "shipped"], ["unlabelled"]):
            with self.assertRaises(fixer.ProvenanceError):
                self.state(bad)

    def test_pool_needs_a_pool_manifest_the_heldout_set_and_no_overlap(self):
        write_json(self.manifest, {"previews": self.previews, "photos": [{"key": self.keys[0]}]})
        with self.assertRaises(fixer.ProvenanceError):
            self.state(["matte"])
        write_json(self.manifest, {"role": "training-pool", "previews": self.previews, "photos": [{"key": self.keys[0]}]})
        with self.assertRaises(fixer.ProvenanceError):
            fixer.State(self.manifest, {"matte": os.path.join(self.r, "matte")}, os.path.join(self.r, "gt"), pool=True)
        with self.assertRaises(fixer.ProvenanceError):
            self.state(["matte"], heldout={self.keys[0]})

    def test_blank_share_is_about_right_and_stable(self):
        st = self.state(["matte"], blank_share=0.15)
        starts = [st.start_source(k) for k in self.keys]
        self.assertEqual(starts, [st.start_source(k) for k in self.keys])
        self.assertTrue(10 <= starts.count("blank") <= 55)
        self.assertEqual(set(starts) - {"blank"}, {"matte"})

    def test_saved_json_records_the_start_and_whether_it_was_unchanged(self):
        st = self.state(["matte"], blank_share=0.0)
        buf = io.BytesIO()
        Image.fromarray(np.zeros((20, 30, 4), np.uint8)).save(buf, "PNG")
        st.save(self.keys[0], buf.getvalue(), 7.0, 0, "ok")
        meta = read_json(os.path.join(st.gt_dir, self.keys[0] + ".json"))
        self.assertEqual((meta["start_source"], meta["pool"], meta["unchanged"]), ("matte", True, True))
        self.assertEqual(meta["start_provenance"]["clean"], True)
        st.save(self.keys[1], buf.getvalue(), 7.0, 4, "ok")
        self.assertFalse(read_json(os.path.join(st.gt_dir, self.keys[1] + ".json"))["unchanged"])

    def test_blank_start_is_recorded_as_blank_and_clean(self):
        st = self.state(["matte"], blank_share=1.0)
        buf = io.BytesIO()
        Image.fromarray(np.zeros((20, 30, 4), np.uint8)).save(buf, "PNG")
        st.save(self.keys[0], buf.getvalue(), 3.0, 2, "ok")
        meta = read_json(os.path.join(st.gt_dir, self.keys[0] + ".json"))
        self.assertEqual(meta["start_source"], "blank")
        self.assertTrue(meta["start_provenance"]["clean"])

    def test_only_resolves_unique_prefixes(self):
        self.assertEqual(fixer.resolve_keys([self.keys[0][:20]], self.keys), [self.keys[0]])
        with self.assertRaises(ValueError):
            fixer.resolve_keys(["0000"], self.keys)  # matches many
        with self.assertRaises(ValueError):
            fixer.resolve_keys(["ffffffffffff"], self.keys)  # matches none
        st = fixer.State(self.manifest, {}, os.path.join(self.r, "gt"), only=[self.keys[1][:20]], pool=False)
        self.assertEqual(st.keys, [self.keys[1]])

    def test_held_out_mode_still_starts_from_the_shipped_source(self):
        # The guard is for the pool only: the held-out comparison needs the shipped mask as a start.
        st = fixer.State(self.manifest, {"shipped": os.path.join(self.r, "shipped")}, os.path.join(self.r, "gt"))
        self.assertEqual(st.start_source(self.keys[0]), "shipped")


if __name__ == "__main__":
    unittest.main()
