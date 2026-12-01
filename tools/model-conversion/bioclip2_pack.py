"""BioCLIP 2 species pack (src/core/optionalModels.ts BIOCLIP2), made reproducibly from the authors' own weights.

  python -I tools/model-conversion/bioclip2_pack.py fetch  <work_dir>
  python -I tools/model-conversion/bioclip2_pack.py export <work_dir>              # bioclip2-image-fp16.onnx
  python -I tools/model-conversion/bioclip2_pack.py names  <work_dir> <lists_dir>  # bioclip2-species.json + groups
  python -I tools/model-conversion/bioclip2_pack.py check  <work_dir>              # ONNX vs PyTorch fp32 parity
  python -I tools/model-conversion/bioclip2_pack.py digests <work_dir>             # sizes and SHA-256 against the pins

Weights: imageomics/bioclip-2 (MIT) at a pinned revision, checked by SHA-256 before use. Names: the rows (common and
scientific names, family, region codes) of the lists the app already ships (public/models/species-*.json, fetched and
checked by scripts/fetch-bundled-models.mjs, CC BY 4.0 sources named in each file) and tools/species/uk.json; only their
vectors are made again here, with BioCLIP 2's text half, the same template and int8 scheme as tools/species/make_*.py.
Nothing here is committed: outputs stay in <work_dir>. Pinned tools: torch 2.9.1, open_clip_torch 3.2.0, onnx 1.19.1
(CPU). Whether the outputs equal the pins in optionalModels.ts byte for byte depends on those versions; `digests`
says so plainly either way, and docs/models.md records what the owner must approve before a file is published.
"""
import base64, hashlib, json, pathlib, sys, urllib.request

REVISION = '2957b322090f9cb17ae72c71981c7218a28d81e0'
WEIGHTS_URL = f'https://huggingface.co/imageomics/bioclip-2/resolve/{REVISION}/open_clip_model.safetensors'
WEIGHTS_SHA = 'b7b2bf6fbc95799e42630e394cf95803892ab447c1a8ab629dbc82fbeaf7dfef'
WEIGHTS_BYTES = 1710517724
ARCH = 'ViT-L-14'
TEMPLATE = 'a photo of {scientific}, {common}'
# The pins in src/core/optionalModels.ts (BIOCLIP2.files), by published name.
PINS = {
    'bioclip2-image-fp16.onnx': ('6f4fede093651f33a83ea0a0061833e0e8245fe0e218e558230ee56ac77360de', 608152397),
    'bioclip2-species.json': ('d06aa6d9c60e7242251d5771af902792d235dcdc6ec9419fa5230bd8617f6d59', 13250338),
    'bioclip2-mammals.json': ('ad90459b5c891637c568fab7f1f51083817f9b20d33b5fddb44dcdd2a4478455', 8139587),
    'bioclip2-reptiles.json': ('655d97013a12d744ed9528792ad7682a07db6fdc9096e64bbafdc12b42339abf', 14988825),
    'bioclip2-amphibians.json': ('f98eed06801bf87a76083c1cf347fa3c6128924c586b4ae840e366bf15527601', 11648131),
    'bioclip2-odonata.json': ('29fe86dbc6a9580d9f0c00b04ba81c5a803b4683e42600c16db54e1c03894676', 7698570),
    'bioclip2-lepidoptera.json': ('c16e729c2fbb0ff33f6cfb729c6f5cbf227d3bc856e7d36c20f48574658e7632', 11651891),
}
GROUPS = {'mammals': 'species-mammals.json', 'reptiles': 'species-reptiles.json', 'amphibians': 'species-amphibians.json',
          'odonata': 'species-odonata.json', 'lepidoptera': 'species-lepidoptera.json'}


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        while chunk := handle.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def weights(work):
    path = work / 'open_clip_model.safetensors'
    if not path.exists() or path.stat().st_size != WEIGHTS_BYTES or sha256(path) != WEIGHTS_SHA:
        raise SystemExit(f'{path}: missing or not the pinned weights (run fetch)')
    return str(path)


def fetch(work):
    path = work / 'open_clip_model.safetensors'
    if not (path.exists() and path.stat().st_size == WEIGHTS_BYTES and sha256(path) == WEIGHTS_SHA):
        part = path.with_suffix('.part')
        urllib.request.urlretrieve(WEIGHTS_URL, part)
        if part.stat().st_size != WEIGHTS_BYTES or sha256(part) != WEIGHTS_SHA:
            part.unlink()
            raise SystemExit('downloaded weights do not match the pinned SHA-256')
        part.rename(path)
    print('weights', path, WEIGHTS_SHA)


def model(work):
    import open_clip, torch
    torch.manual_seed(0)
    m, _, _ = open_clip.create_model_and_transforms(ARCH, pretrained=weights(work))
    return m.eval()


def export(work):
    import torch
    m = model(work)

    class Image(torch.nn.Module):
        """Image half in fp16 (open_clip's LayerNorm computes in fp32), float32 in and out."""
        def __init__(self, visual):
            super().__init__()
            self.visual = visual.half()

        def forward(self, pixel_values):
            return self.visual(pixel_values.half()).float()

    # The fused attention fast path has no ONNX exporter; the plain path computes the same thing.
    torch.backends.mha.set_fastpath_enabled(False)
    wrapped = Image(m.visual).eval()
    target = work / 'bioclip2-image-fp16.onnx'
    with torch.no_grad():
        torch.onnx.export(wrapped, torch.zeros(1, 3, 224, 224), str(target), input_names=['pixel_values'],
                          output_names=['embedding'], opset_version=17, do_constant_folding=True, dynamo=False)
    print(target, target.stat().st_size, sha256(target))


def quantised(vector):
    import numpy as np
    scale = float(np.abs(vector).max() / 127)
    q = np.clip(np.round(vector / scale), -127, 127).astype(np.int8)
    return round(scale, 8), base64.b64encode(q.tobytes()).decode('ascii')


def embed(m, tokenizer, rows):
    import torch
    out = []
    with torch.no_grad():
        for i in range(0, len(rows), 256):
            chunk = rows[i:i + 256]
            prompts = [TEMPLATE.format(scientific=r['scientific'], common=r['common'].lower()) for r in chunk]
            for row, vector in zip(chunk, m.encode_text(tokenizer(prompts), normalize=True).numpy()):
                scale, b64 = quantised(vector)
                kept = {k: v for k, v in row.items() if k not in ('vector', 'scale')}
                out.append({**kept, 'scale': scale, 'vector': b64})
            print(f'  {min(i + 256, len(rows))}/{len(rows)}', end='\r', flush=True)
    print()
    return out


def names(work, lists):
    import open_clip
    m = model(work)
    tokenizer = open_clip.get_tokenizer(ARCH)
    root = pathlib.Path(__file__).resolve().parents[2]
    uk = json.load(open(root / 'tools' / 'species' / 'uk.json', encoding='utf-8'))['labels']
    world_file = json.load(open(lists / 'species-world.json', encoding='utf-8'))
    main = {'version': 1, 'model': 'bioclip-2', 'dimensions': 768, 'template': TEMPLATE,
            'source': f"UK list (tools/species/uk.json) and {world_file.get('source', 'IOC World Bird List')}",
            'weightsSha256': WEIGHTS_SHA, 'uk': embed(m, tokenizer, uk), 'world': embed(m, tokenizer, world_file['labels'])}
    json.dump(main, open(work / 'bioclip2-species.json', 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
    for role, name in GROUPS.items():
        src = json.load(open(lists / name, encoding='utf-8'))
        out = {k: v for k, v in src.items() if k not in ('labels', 'dimensions', 'model')}
        out.update({'model': 'bioclip-2', 'dimensions': 768, 'template': TEMPLATE, 'weightsSha256': WEIGHTS_SHA,
                    'labels': embed(m, tokenizer, src['labels'])})
        json.dump(out, open(work / f'bioclip2-{role}.json', 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
        print(role, len(out['labels']))


def check(work):
    """The ONNX image half against PyTorch fp32 on fixed inputs: cosine of the embeddings."""
    import numpy as np, onnxruntime as ort, torch
    m = model(work)
    session = ort.InferenceSession(str(work / 'bioclip2-image-fp16.onnx'), providers=['CPUExecutionProvider'])
    rng = np.random.default_rng(0)
    worst = 1.0
    for _ in range(3):
        x = rng.standard_normal((1, 3, 224, 224)).astype(np.float32)
        with torch.no_grad():
            ref = m.encode_image(torch.from_numpy(x)).numpy()[0]
        got = session.run(['embedding'], {'pixel_values': x})[0][0]
        worst = min(worst, float(ref @ got / np.linalg.norm(ref) / np.linalg.norm(got)))
    print('lowest cosine vs PyTorch fp32:', round(worst, 6), 'PASS' if worst >= 0.999 else 'FAIL')
    if worst < 0.999:
        raise SystemExit(1)


def digests(work):
    report = {}
    for name, (pin, size) in PINS.items():
        path = work / name
        if not path.exists():
            report[name] = 'missing'
            continue
        got = sha256(path)
        report[name] = {'bytes': path.stat().st_size, 'sha256': got, 'equalsPin': got == pin and path.stat().st_size == size}
    print(json.dumps(report, indent=2))
    json.dump(report, open(work / 'digests.json', 'w'), indent=2)


if __name__ == '__main__':
    stage, work = sys.argv[1], pathlib.Path(sys.argv[2])
    work.mkdir(parents=True, exist_ok=True)
    if stage == 'names':
        names(work, pathlib.Path(sys.argv[3]))
    else:
        {'fetch': fetch, 'export': export, 'check': check, 'digests': digests}[stage](work)
