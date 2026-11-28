"""Pilot: a tiny segmentation net trained FROM SCRATCH on the owner's hand-made masks. Research tooling, not wired into the app.

No pretrained weights of any kind, no downloads, no third-party model output as a label. `data.py` and `augment.py` need only
numpy, scipy and Pillow; `model.py` and `train.py` need PyTorch (not installed by this repository; ask before installing).
"""
