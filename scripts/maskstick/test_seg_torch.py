"""Tests for the tiny U-Net and its trainer. They need PyTorch and skip themselves without it (like the repo's other training tests)."""
import unittest

try:
    import numpy as np
    import torch
except ImportError as e:
    raise unittest.SkipTest(f"PyTorch is not installed: {e}")

from .seg import augment
from .seg.data import Sample
from .seg.model import TinyUNet, pad8, parameter_count
from .seg.train import loss_fn, predict, train


def sample(key="k", square=(30, 60, 40, 90)):
    target = np.zeros((96, 128), np.float32)
    y0, y1, x0, x1 = square
    target[y0:y1, x0:x1] = 1
    image = np.full((96, 128, 3), 70, np.uint8)
    image[target > 0] = 220
    return Sample(key, image, target, np.ones_like(target), "matte-af", False)


class ModelTests(unittest.TestCase):
    def test_size_is_a_few_hundred_thousand_parameters(self):
        n = parameter_count(TinyUNet(3))
        self.assertTrue(150_000 < n < 350_000, n)
        self.assertGreater(parameter_count(TinyUNet(4)), n)

    def test_forward_shape_and_padding(self):
        m = TinyUNet(3)
        x, (h, w) = pad8(torch.zeros(1, 3, 61, 83))
        self.assertEqual(x.shape[-2:], (64, 88))
        self.assertEqual(m(x).shape, (1, 1, 64, 88))
        self.assertEqual((h, w), (61, 83))

    def test_loss_ignores_zero_weight_pixels(self):
        logits = torch.zeros(1, 1, 8, 8)
        y = torch.zeros(1, 1, 8, 8)
        w = torch.ones(1, 1, 8, 8)
        y2, w2 = y.clone(), w.clone()
        y2[..., :4] = 1
        w2[..., :4] = 0
        self.assertAlmostEqual(float(loss_fn(logits, y2, w2)), float(loss_fn(logits, y, w * 0 + torch.cat([torch.zeros(1, 1, 8, 4), torch.ones(1, 1, 8, 4)], -1))), places=5)


class ResidualTests(unittest.TestCase):
    def test_a_fresh_residual_net_reproduces_its_start_mask(self):
        torch.manual_seed(0)
        m = TinyUNet(4, residual=True).eval()
        x = torch.randn(1, 4, 64, 64) * 0.1
        start = (torch.rand(1, 1, 64, 64) > 0.5).float()
        x[:, -1:] = start * 2 - 1  # the start mask, scaled to -1..1, in the last channel
        with torch.no_grad():
            agree = ((torch.sigmoid(m(x)) > 0.5).float() == start).float().mean().item()
        self.assertGreater(agree, 0.9)  # before any training it copies the start; training learns the correction

    def test_a_plain_net_has_no_prior_and_needs_no_start(self):
        self.assertFalse(TinyUNet(3).residual)

    def test_training_residual_runs_and_demands_start_masks(self):
        s = sample("a")
        with self.assertRaises(ValueError):
            train([s], iters=2, batch_size=2, size=64, device=torch.device("cpu"), workers=1, log_every=0, residual=True)
        s.aux = s.target.copy()
        model = train([s], iters=4, batch_size=2, size=64, device=torch.device("cpu"), workers=1, log_every=0, residual=True)
        self.assertEqual(predict(model, s.image, aux=s.aux, device=torch.device("cpu")).shape, (96, 128))
        self.assertEqual(predict(model, s.image, device=torch.device("cpu")).shape, (96, 128))  # no start: treated as unknown


class TrainTests(unittest.TestCase):
    def test_a_few_steps_run_on_the_cpu_and_prediction_has_the_photos_shape(self):
        s = [sample("a"), sample("b", (20, 50, 30, 80))]
        model = train(s, iters=6, batch_size=4, size=64, seed=0, device=torch.device("cpu"), workers=2, log_every=0)
        prob = predict(model, s[0].image, device=torch.device("cpu"))
        self.assertEqual(prob.shape, (96, 128))
        self.assertTrue(0.0 <= float(prob.min()) and float(prob.max()) <= 1.0)

    def test_it_can_memorise_one_obvious_square(self):
        s = [sample("a")]
        model = train(s, iters=150, batch_size=8, size=64, seed=0, lr=4e-3, device=torch.device("cpu"), workers=2, log_every=0)
        prob = predict(model, s[0].image, device=torch.device("cpu"))
        inside, outside = prob[s[0].target > 0].mean(), prob[s[0].target == 0].mean()
        self.assertGreater(float(inside), float(outside) + 0.3)

    def test_focus_variant_runs(self):
        s = [sample("a")]
        model = train(s, iters=3, batch_size=2, size=64, seed=1, with_focus=True, device=torch.device("cpu"), workers=2, log_every=0)
        self.assertEqual(predict(model, s[0].image, with_focus=True, device=torch.device("cpu")).shape, (96, 128))

    def test_base_scale_changes_the_resolution_the_net_sees_but_not_the_output_size(self):
        s = [sample("a")]
        model = train(s, iters=2, batch_size=2, size=64, seed=2, base_scale=0.5, device=torch.device("cpu"), workers=2, log_every=0)
        self.assertEqual(predict(model, s[0].image, base_scale=0.5, device=torch.device("cpu")).shape, (96, 128))


if __name__ == "__main__":
    unittest.main()
