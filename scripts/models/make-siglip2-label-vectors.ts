/**
 * Makes src/assets/siglip2/vectors.json: the SigLIP 2 text embeddings of InFlight's fixed subject label set, so the app
 * only ever needs the SigLIP 2 *image* encoder (the opt-in pack in src/core/optionalModels.ts). Runs in Node, no Python.
 *
 *   node --import tsx scripts/models/make-siglip2-label-vectors.ts --dir <folder> [--ort <path to onnxruntime-node>]
 *
 * <folder> holds `text_model_int8.onnx` and `tokenizer.json` from onnx-community/siglip2-base-patch16-224-ONNX at the
 * revision pinned below (the ONNX export of google/siglip2-base-patch16-224, Apache-2.0). Both files are checked against
 * their pinned SHA-256 before anything runs. The text model is never committed or shipped: only its 768-number outputs.
 *
 * Tokenisation follows the files exactly (no tokenizer library): lower-case (tokenizer_config `do_lower_case`), spaces
 * become "▁" (normalizer), BPE over the merges with byte fallback, then `<eos>`, padded with `<pad>` to 64 (the fixed
 * padding SigLIP 2 was trained with). Re-run only when the label list changes.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { SIGLIP2_LABELS, SIGLIP2_PROMPT } from '../../src/core/subjectLabels.ts';

export const SIGLIP2_REVISION = 'ba1f3b0843f24bc5417d38e19c37b287d719b2f4';
export const TEXT_MODEL = { file: 'text_model_int8.onnx', sha256: '3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400', bytes: 283438275 };
export const TOKENIZER = { file: 'tokenizer.json', sha256: 'cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322' };
const MAX_LENGTH = 64;
const PAD = 0;
const EOS = 1;

interface TokenizerJson { model: { vocab: Record<string, number>; merges: [string, string][] | string[]; unk_token: string } }

/** A BPE encoder for the SigLIP 2 (Gemma) tokenizer.json. Exported for the unit test. */
export function makeEncoder(tokenizer: TokenizerJson): (text: string) => number[] {
  const { vocab } = tokenizer.model;
  const ranks = new Map<string, number>();
  tokenizer.model.merges.forEach((merge, rank) => {
    const [a, b] = Array.isArray(merge) ? merge : merge.split(' ');
    ranks.set(`${a}\u0000${b}`, rank);
  });
  const unk = vocab[tokenizer.model.unk_token];
  const byteToken = (byte: number) => vocab[`<0x${byte.toString(16).toUpperCase().padStart(2, '0')}>`] ?? unk;
  return (text: string) => {
    const parts = [...text.toLowerCase().replace(/ /g, '▁')];
    for (;;) {
      let best = -1;
      let bestRank = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const rank = ranks.get(`${parts[i]}\u0000${parts[i + 1]}`);
        if (rank !== undefined && rank < bestRank) { bestRank = rank; best = i; }
      }
      if (best < 0) break;
      parts.splice(best, 2, parts[best] + parts[best + 1]);
    }
    const ids: number[] = [];
    for (const part of parts) {
      const id = vocab[part];
      if (id !== undefined) ids.push(id);
      else for (const byte of Buffer.from(part, 'utf8')) ids.push(byteToken(byte));
    }
    const body = ids.slice(0, MAX_LENGTH - 1);
    return [...body, EOS, ...new Array(MAX_LENGTH - 1 - body.length).fill(PAD)];
  };
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const dir = arg('--dir');
  if (!dir) throw new Error('Pass --dir <folder holding text_model_int8.onnx and tokenizer.json>.');
  const modelBytes = readFileSync(join(dir, TEXT_MODEL.file));
  if (modelBytes.byteLength !== TEXT_MODEL.bytes || sha256(modelBytes) !== TEXT_MODEL.sha256) throw new Error(`${TEXT_MODEL.file} does not match its pinned SHA-256.`);
  const tokenizerBytes = readFileSync(join(dir, TOKENIZER.file));
  if (sha256(tokenizerBytes) !== TOKENIZER.sha256) throw new Error(`${TOKENIZER.file} does not match its pinned SHA-256.`);
  const encode = makeEncoder(JSON.parse(tokenizerBytes.toString('utf8')) as TokenizerJson);

  // onnxruntime-node when given (fast, native), else the app's own onnxruntime-web (WebAssembly, slower).
  const ortPath = arg('--ort');
  const ort = ortPath ? createRequire(resolve(ortPath, 'package.json'))(resolve(ortPath)) : await import('onnxruntime-web');
  const session = await ort.InferenceSession.create(ortPath ? join(dir, TEXT_MODEL.file) : new Uint8Array(modelBytes));
  const vectors: { id: string; group: string; prompt: string; v: number[] }[] = [];
  for (const label of SIGLIP2_LABELS) {
    const prompt = SIGLIP2_PROMPT(label);
    const ids = encode(prompt);
    const out = await session.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, MAX_LENGTH]) });
    const pooled = out.pooler_output.data as Float32Array;
    const norm = Math.hypot(...pooled);
    vectors.push({ id: label.id, group: label.group, prompt, v: Array.from(pooled, (x) => Math.round((x / norm) * 1e5) / 1e5) });
    console.log(`${label.id}: ${ids.filter((id) => id !== PAD).length} tokens`);
  }
  const target = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'src', 'assets', 'siglip2', 'vectors.json');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify({
    model: 'google/siglip2-base-patch16-224',
    licence: 'Apache-2.0 (Google SigLIP 2); ONNX export onnx-community/siglip2-base-patch16-224-ONNX',
    revision: SIGLIP2_REVISION,
    textModelSha256: TEXT_MODEL.sha256,
    tokenizerSha256: TOKENIZER.sha256,
    dim: vectors[0].v.length,
    normalised: true,
    labels: vectors,
  }) + '\n');
  console.log(`Wrote ${target} (${vectors.length} labels).`);
}

if (process.argv[1] && /make-siglip2-label-vectors\.ts$/.test(process.argv[1])) main().catch((error) => { console.error(error); process.exit(1); });
