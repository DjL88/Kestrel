/**
 * One behaviour on every platform, for the RAW develop: the desktop app and the processing service develop natively
 * (crates/kestrel-raw, rayon), the web app and phones run the WebAssembly (src/assets/wasm/kestrel_raw.wasm). They must
 * give the same 16-bit picture, byte for byte, and so the same saved JPEG (src/core/jpegEncode.ts).
 *
 *   node --import tsx scripts/raw-gate/parity.ts <wasm report.json> <native report.json>
 *
 * Reads the two raw-gate reports (run.ts records each develop's SHA-256 and the SHA-256 of the JPEG that engine's own
 * encoder makes from it at PARITY_JPEG_QUALITY: the WebAssembly kr_encode_jpeg16, or the native inflight-jpeg; run.ts
 * also fails a file whose engine JPEG differs from src/core/jpegEncode.ts) and fails when any sample differs or is
 * missing from either. When it fails
 * after a develop change, rebuild the WebAssembly in the same change: node scripts/build-raw-wasm.mjs.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The quality of the JPEG made from each develop for the comparison (the V3 default save quality). */
export const PARITY_JPEG_QUALITY = 92;

/** `jpegColourTag`: the saved JPEG's colour tag (src/core/iccEmbed.ts readColourTag); every engine's must be 'icc'. */
export interface ParityRow { file: string; developSha256?: string; jpegSha256?: string; jpegColourTag?: string; recoveryEv?: number; recoverySha256?: string }

interface Report { engine?: string; files?: { metrics: { file: string }; facts: { developSha256?: string; jpegSha256?: string; jpegColourTag?: string; recoveryEv?: number; recoverySha256?: string } }[] }

export function rowsOf(report: Report): ParityRow[] {
  return (report.files ?? []).map((f) => ({
    file: f.metrics.file, developSha256: f.facts.developSha256, jpegSha256: f.facts.jpegSha256, jpegColourTag: f.facts.jpegColourTag,
    recoveryEv: f.facts.recoveryEv, recoverySha256: f.facts.recoverySha256,
  }));
}

/** Plain lines for each difference; empty when every file is the same in both. */
export function compareParity(a: ParityRow[], b: ParityRow[]): string[] {
  const problems: string[] = [];
  const byFile = new Map(b.map((row) => [row.file, row]));
  for (const row of a) {
    const other = byFile.get(row.file);
    if (!other) { problems.push(`${row.file}: missing from the native report`); continue; }
    if (!row.developSha256 || !other.developSha256) problems.push(`${row.file}: no develop digest recorded`);
    else if (row.developSha256 !== other.developSha256) problems.push(`${row.file}: the 16-bit develop differs (WebAssembly ${row.developSha256.slice(0, 12)}, native ${other.developSha256.slice(0, 12)})`);
    if (row.jpegSha256 !== other.jpegSha256) problems.push(`${row.file}: the saved JPEG differs`);
    if (row.jpegColourTag !== 'icc' || other.jpegColourTag !== 'icc') {
      problems.push(`${row.file}: the saved JPEG must say sRGB (ICC) in both engines (WebAssembly ${row.jpegColourTag ?? 'not recorded'}, native ${other.jpegColourTag ?? 'not recorded'})`);
    }
    if (row.recoveryEv !== other.recoveryEv) problems.push(`${row.file}: the recovery offset differs (WebAssembly ${row.recoveryEv}, native ${other.recoveryEv})`);
    else if (row.recoverySha256 !== other.recoverySha256) problems.push(`${row.file}: the recovery develop differs`);
    byFile.delete(row.file);
  }
  for (const file of byFile.keys()) problems.push(`${file}: missing from the WebAssembly report`);
  if (!a.length) problems.push('no files in the WebAssembly report');
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [wasmPath, nativePath] = process.argv.slice(2);
  if (!wasmPath || !nativePath) { console.error('usage: parity.ts <wasm report.json> <native report.json>'); process.exit(2); }
  const wasm = rowsOf(JSON.parse(readFileSync(wasmPath, 'utf8')) as Report);
  const native = rowsOf(JSON.parse(readFileSync(nativePath, 'utf8')) as Report);
  console.log('| File | 16-bit develop (SHA-256) | Saved JPEG q' + PARITY_JPEG_QUALITY + ' (SHA-256) | Recovery develop (EV, SHA-256) |\n|---|---|---|---|');
  for (const row of wasm) console.log(`| ${row.file} | ${row.developSha256?.slice(0, 16)} | ${row.jpegSha256?.slice(0, 16)} | ${row.recoveryEv} ${row.recoverySha256?.slice(0, 16)} |`);
  const problems = compareParity(wasm, native);
  if (problems.length) {
    console.log(`\nFAIL: native and WebAssembly differ.\n${problems.map((p) => `- ${p}`).join('\n')}\nRebuild the WebAssembly in the same change (node scripts/build-raw-wasm.mjs).`);
    process.exit(1);
  }
  console.log(`\nPASS: native and WebAssembly give the same develop, the same saved JPEG and the same recovery develop for all ${wasm.length} files.`);
}
