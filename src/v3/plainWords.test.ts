/**
 * No technical model names in what a person reads (owner, 1 Dec 2026: "We shouldn't confuse the user by putting the
 * technical names into the interface"). Model and runtime names (SigLIP 2, BioCLIP 2, SAM 2.1, RF-DETR, ONNX, int8 …)
 * may appear only in Settings › About (Credits and Licences), which reads them from the licence registry.
 *
 * Checked: every V3 word in every language (src/i18n/areas/v3), and the code of every V3 screen (src/v3/ui, comments
 * left out), except the About section itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from '../core/locale';
import { v3TextFor } from '../i18n/areas/v3';

/** Names a person should never meet outside About. Case matters where the word is also plain English (a video "clip"). */
export const TECHNICAL_NAMES: readonly RegExp[] = [
  /siglip/i, /bioclip/i, /\bSAM ?2(\.1)?\b/, /EfficientSAM/i, /rf-?detr/i, /\bonnx/i, /\bint8\b/i, /\bfp16\b/i, /\bINT8\b/,
  /dinov2/i, /smolvlm/i, /\byolox?\b/i, /\bCLIP\b/, /paddleocr/i, /\bPP-OCR/i, /florence-2/i, /\bU2-?Netp?\b/i, /birefnet/i,
  /nafnet/i, /\bViT-[BSL]\b/, /\bhiera\b/i, /onnxruntime/i, /\bWebGPU\b/, /\bWASM\b/i,
];

/** Word keys that belong to Settings › About (Credits and Licences). */
const ABOUT_KEY = /^(about|credits|licence)/;
/** The About section's file: the only V3 screen that shows model names (from the licence registry). */
const ABOUT_FILE = 'src/v3/ui/AboutSection.tsx';

export function technicalNameIn(text: string): string | null {
  for (const pattern of TECHNICAL_NAMES) {
    const match = pattern.exec(text);
    if (match) return match[0];
  }
  return null;
}

test('the scan finds the names it is meant to and leaves plain words alone', () => {
  assert.equal(technicalNameIn('Drawn by the subject outline pack (SAM 2.1) on this device'), 'SAM 2.1');
  assert.equal(technicalNameIn('SigLIP 2 labels'), 'SigLIP');
  assert.equal(technicalNameIn('an int8 model'), 'int8');
  assert.equal(technicalNameIn('Subject outline'), null);
  assert.equal(technicalNameIn('Save the video clip'), null);
  assert.equal(technicalNameIn('Sky clipped · Fix'), null);
  assert.equal(technicalNameIn('new Uint8ClampedArray(4)'), null);
});

test('no V3 word in any language names a model or runtime outside About', () => {
  const problems: string[] = [];
  for (const { code } of LANGUAGES) {
    const words = v3TextFor(code) as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(words)) {
      if (ABOUT_KEY.test(key) || typeof value !== 'string') continue;
      const name = technicalNameIn(value);
      if (name) problems.push(`${code}.${key} says "${name}": ${JSON.stringify(value.slice(0, 90))}`);
    }
  }
  assert.deepEqual(problems, [], `Use the plain role instead ("Subject names", "Species names", "Subject outline", "Subject boxes"):\n${problems.join('\n')}`);
});

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const uiDir = join(repo, 'src', 'v3', 'ui');
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

function screens(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...screens(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('no V3 screen writes a model or runtime name of its own, except About', () => {
  const problems: string[] = [];
  for (const file of screens(uiDir)) {
    const rel = relative(repo, file).split(sep).join('/');
    if (rel === ABOUT_FILE) continue;
    const code = withoutComments(readFileSync(file, 'utf8'));
    const name = technicalNameIn(code);
    if (name) problems.push(`${rel} says "${name}"`);
  }
  assert.deepEqual(problems, []);
});
