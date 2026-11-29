"""A tiny U-Net, random initialisation, no pretrained weights of any kind. Needs PyTorch.

About 220 thousand parameters: four resolutions (1, 1/2, 1/4, 1/8), two 3x3 convolutions per block, batch normalisation (group
normalisation is the alternative: it behaves the same on a batch of crops and on a whole photo, but it runs about twice as slowly on
the Apple GPU), bilinear upsampling then concatenation (no transposed convolutions, so no checkerboard).
"""
from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F


def block(i: int, o: int, norm: str = "bn") -> nn.Sequential:
    make = (lambda c: nn.BatchNorm2d(c)) if norm == "bn" else (lambda c: nn.GroupNorm(4, c))
    return nn.Sequential(
        nn.Conv2d(i, o, 3, padding=1, bias=False), make(o), nn.ReLU(inplace=True),
        nn.Conv2d(o, o, 3, padding=1, bias=False), make(o), nn.ReLU(inplace=True))


class TinyUNet(nn.Module):
    def __init__(self, in_ch: int = 3, widths: tuple[int, int, int, int] = (16, 32, 48, 64), norm: str = "bn", residual: bool = False,
                 prior_strength: float = 4.0):
        """With `residual` the LAST input channel is a starting mask scaled to -1..1; the net's output is its own logits PLUS
        `prior_strength` times that channel, so at the start it reproduces the start mask and learns only the correction."""
        super().__init__()
        self.residual, self.prior_strength = residual, prior_strength
        a, b, c, d = widths
        self.e1, self.e2, self.e3, self.mid = block(in_ch, a, norm), block(a, b, norm), block(b, c, norm), block(c, d, norm)
        self.d3, self.d2, self.d1 = block(d + c, c, norm), block(c + b, b, norm), block(b + a, a, norm)
        self.head = nn.Conv2d(a, 1, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """Logits, same height and width as x (which must be a multiple of 8 on both sides: see `pad8`)."""
        e1 = self.e1(x)
        e2 = self.e2(F.max_pool2d(e1, 2))
        e3 = self.e3(F.max_pool2d(e2, 2))
        m = self.mid(F.max_pool2d(e3, 2))
        up = lambda t: F.interpolate(t, scale_factor=2, mode="bilinear", align_corners=False)  # noqa: E731
        d3 = self.d3(torch.cat([up(m), e3], 1))
        d2 = self.d2(torch.cat([up(d3), e2], 1))
        d1 = self.d1(torch.cat([up(d2), e1], 1))
        out = self.head(d1)
        if self.residual:
            out = out + self.prior_strength * x[:, -1:, :, :]
        return out


def parameter_count(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters())


def pad8(x: torch.Tensor) -> tuple[torch.Tensor, tuple[int, int]]:
    """Reflect-pad height and width up to a multiple of 8; returns the padded tensor and the original (h, w)."""
    h, w = x.shape[-2:]
    ph, pw = (-h) % 8, (-w) % 8
    return (F.pad(x, (0, pw, 0, ph), mode="reflect") if ph or pw else x), (h, w)
