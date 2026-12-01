#!/usr/bin/env python3
"""A tiny synthetic ONNX graph with an int8 x int8 ConvInteger, the operator the pinned int8 SigLIP 2 and SAM 2.1
encoder graphs need (CI only; no weights, nothing downloaded). ONNX Runtime 1.23.2 has no kernel for it, 1.31 does, so
running it proves which runtime a Mac build links can run those graphs natively.

    python3 scripts/macos/make-convinteger-probe.py <out.onnx>
    ort_smoke <out.onnx> --input x --shape 1,1,4,4
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

out = sys.argv[1]
weight = numpy_helper.from_array(np.ones((1, 1, 2, 2), dtype=np.int8), "w")
scale = numpy_helper.from_array(np.array(0.05, dtype=np.float32), "scale")
zero = numpy_helper.from_array(np.array(0, dtype=np.int8), "zero")
graph = helper.make_graph(
    [
        helper.make_node("QuantizeLinear", ["x", "scale", "zero"], ["xq"]),
        helper.make_node("ConvInteger", ["xq", "w"], ["acc"]),
        helper.make_node("Cast", ["acc"], ["y"], to=TensorProto.FLOAT),
    ],
    "convinteger_probe",
    [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 1, 4, 4])],
    [helper.make_tensor_value_info("y", TensorProto.FLOAT, [1, 1, 3, 3])],
    [weight, scale, zero],
)
model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
model.ir_version = 8
onnx.checker.check_model(model)
onnx.save(model, out)
print(f"ConvInteger int8 probe written to {out}")
