/**
 * Development and test only: puts the V3 model pack files (src/core/optionalModels.ts) in public/models/ under their
 * pinned names, so a dev or preview build started with `VITE_OPTIONAL_MODEL_HOST=/models/` offers them, and the app's
 * own opt-in download (Settings › Models) fetches them from there, checking each file's SHA-256 and size as it does
 * for any host. Nothing here is committed: public/models/ pack files are gitignored.
 *
 *     node --import tsx scripts/v3/fetch-v3-packs.ts            # every pack it can get
 *     node --import tsx scripts/v3/fetch-v3-packs.ts --check    # only report what is in place
 *     node --import tsx scripts/v3/fetch-v3-packs.ts --bioclip2-from <work_dir>   # a local BioCLIP 2 re-export
 *
 * Each file comes from the authors' pinned upstream revision where the pinned file is their file byte for byte
 * (SigLIP 2 and SAM 2.1 from onnx-community on Hugging Face), otherwise from the models bucket by checksum
 * (<bucket>/<sha256>/<file>, as scripts/fetch-bundled-models.mjs does). A file is kept only when its size and SHA-256
 * equal the pins. A pack with no reachable source (BioCLIP 2's own export is not published yet) is reported, not faked.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { BIOCLIP2, RFDETR_NANO, RTMPOSE_AP10K, SAM21_TINY, SIGLIP2_BASE, type OptionalModel } from '../../src/core/optionalModels';

const BUCKET = process.env.KESTREL_BUNDLED_MODEL_HOST ?? 'https://storage.googleapis.com/kestrel-hosting-kestrel-models/bundled';
const HF = 'https://huggingface.co';
const SIGLIP_REV = 'ba1f3b0843f24bc5417d38e19c37b287d719b2f4';
const SAM_REV = '814a066640debee5a91e70aa401fb8e17e030503';

/** Upstream addresses for files that are the authors' export byte for byte (checked against the pins all the same). */
const UPSTREAM: Record<string, Record<string, string>> = {
  [SIGLIP2_BASE.id]: { model: `${HF}/onnx-community/siglip2-base-patch16-224-ONNX/resolve/${SIGLIP_REV}/onnx/vision_model_int8.onnx` },
  [SAM21_TINY.id]: {
    encoder: `${HF}/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/${SAM_REV}/onnx/vision_encoder_int8.onnx`,
    encoderdata: `${HF}/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/${SAM_REV}/onnx/vision_encoder_int8.onnx_data`,
    decoder: `${HF}/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/${SAM_REV}/onnx/prompt_encoder_mask_decoder.onnx`,
    decoderdata: `${HF}/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/${SAM_REV}/onnx/prompt_encoder_mask_decoder.onnx_data`,
  },
};

/**
 * Files published only inside an archive (RTMPose's ONNX SDK zip): the archive's address and pinned SHA-256, and the
 * member to take. The archive is checked against its pin, then the member against the pack's own pin.
 */
const ZIPPED: Record<string, Record<string, { url: string; sha256: string; member: string }>> = {
  [RTMPOSE_AP10K.id]: {
    model: {
      url: `${HF}/Tau-J/RTMPose/resolve/main/rtmposev1/onnx_sdk/rtmpose-m_simcc-ap10k_pt-aic-coco_210e-256x256-7a041aa1_20230206.zip`,
      sha256: '2d75445331cf2f21d6e164430f96ffa765cd874872965ae1736932dda03987f0',
      member: '20230831/rtmpose_onnx/rtmpose-m_simcc-ap10k_pt-aic-coco_210e-256x256-7a041aa1_20230206/end2end.onnx',
    },
  },
};

export const V3_PACKS: readonly OptionalModel[] = [SIGLIP2_BASE, RFDETR_NANO, SAM21_TINY, BIOCLIP2, RTMPOSE_AP10K];
const DEST = join(process.cwd(), 'public', 'models');

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function inPlace(path: string, bytes: number, sha256: string): Promise<boolean> {
  return existsSync(path) && statSync(path).size === bytes && (await sha256Of(path)) === sha256;
}

/** The archive (checked against its pin), then the one member out of it; the caller checks the member's own pin. */
async function fetchZipped(source: { url: string; sha256: string; member: string }, target: string, bytes: number, sha256: string): Promise<void> {
  const zip = `${target}.zip`;
  const response = await fetch(source.url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
  try {
    if ((await sha256Of(zip)) !== source.sha256) throw new Error('archive SHA-256 does not match the pin');
    writeFileSync(`${target}.part`, execFileSync('unzip', ['-p', zip, source.member], { maxBuffer: bytes + 1 }));
    if (statSync(`${target}.part`).size !== bytes || (await sha256Of(`${target}.part`)) !== sha256) throw new Error('size or SHA-256 does not match the pin');
    renameSync(`${target}.part`, target);
  } finally {
    rmSync(zip, { force: true });
    rmSync(`${target}.part`, { force: true });
  }
}

async function fetchChecked(url: string, target: string, bytes: number, sha256: string): Promise<void> {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const part = `${target}.part`;
  const hash = createHash('sha256');
  let received = 0;
  const out = createWriteStream(part);
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
    received += chunk.length;
    if (received > bytes) { out.destroy(); rmSync(part, { force: true }); throw new Error('larger than pinned'); }
    if (!out.write(chunk)) await new Promise<void>((resolve) => out.once('drain', () => resolve()));
  }
  await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
  if (received !== bytes || hash.digest('hex') !== sha256) { rmSync(part, { force: true }); throw new Error('size or SHA-256 does not match the pin'); }
  renameSync(part, target);
}

export async function fetchPack(model: OptionalModel, checkOnly = false): Promise<{ id: string; ready: boolean; notes: string[] }> {
  mkdirSync(DEST, { recursive: true });
  const notes: string[] = [];
  let ready = true;
  for (const [role, file] of Object.entries(model.files)) {
    const name = file.file!;
    const target = join(DEST, name);
    if (await inPlace(target, file.bytes, file.sha256)) { notes.push(`${name}: in place`); continue; }
    if (checkOnly) { ready = false; notes.push(`${name}: missing`); continue; }
    const sources = [UPSTREAM[model.id]?.[role], `${BUCKET.replace(/\/+$/, '')}/${file.sha256}/${name}`].filter(Boolean) as string[];
    let got = false;
    const zipped = ZIPPED[model.id]?.[role];
    if (zipped) {
      try { await fetchZipped(zipped, target, file.bytes, file.sha256); notes.push(`${name}: taken from ${new URL(zipped.url).host} (archive)`); got = true; }
      catch (error) { notes.push(`${name}: ${new URL(zipped.url).host} ${(error as Error).message}`); }
    }
    for (const url of got ? [] : sources) {
      try { await fetchChecked(url, target, file.bytes, file.sha256); notes.push(`${name}: fetched from ${new URL(url).host}`); got = true; break; }
      catch (error) { notes.push(`${name}: ${new URL(url).host} ${(error as Error).message}`); }
    }
    if (!got) { ready = false; break; }
  }
  return { id: model.id, ready, notes };
}

/**
 * A local BioCLIP 2 re-export (tools/model-conversion/bioclip2_pack.py), for development and the opt-in browser check
 * only, while the pinned files are not published: copies its seven files into public/models/ and records their real
 * sizes and SHA-256 in public/models/bioclip2-local.json. playwright.v3-packs.config.ts then repins the pack to them for
 * its dev server (VITE_BIOCLIP2_*_SHA256 and _BYTES), so the app still checks every byte; a release build never reads it.
 */
export const BIOCLIP2_LOCAL = join(DEST, 'bioclip2-local.json');
async function useLocalBioclip2(dir: string): Promise<void> {
  const { copyFileSync, writeFileSync } = await import('node:fs');
  const record: Record<string, { file: string; sha256: string; bytes: number }> = {};
  for (const [role, file] of Object.entries(BIOCLIP2.files)) {
    const source = join(dir, file.file!);
    if (!existsSync(source)) throw new Error(`${source} is missing (run tools/model-conversion/bioclip2_pack.py export and names)`);
    copyFileSync(source, join(DEST, file.file!));
    record[role] = { file: file.file!, sha256: await sha256Of(source), bytes: statSync(source).size };
  }
  writeFileSync(BIOCLIP2_LOCAL, JSON.stringify({ note: 'Local re-export, not the pinned files; development and the opt-in browser check only.', files: record }, null, 2));
  console.log(`BioCLIP 2 local re-export in place (${BIOCLIP2_LOCAL})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const local = process.argv.indexOf('--bioclip2-from');
  if (local > 0) { mkdirSync(DEST, { recursive: true }); await useLocalBioclip2(process.argv[local + 1]); process.exit(0); }
  const checkOnly = process.argv.includes('--check');
  for (const model of V3_PACKS) {
    const result = await fetchPack(model, checkOnly);
    console.log(`${result.ready ? 'READY  ' : 'MISSING'} ${result.id}\n  ${result.notes.join('\n  ')}`);
  }
}
