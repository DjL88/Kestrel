/**
 * The V3 "Places" pure core modules (package P2) reach no learned model. src/v3/noModels.test.ts walks everything V3
 * imports; until the screens import these modules, this walks them directly with the same banned list and lexer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bannedReason, importSpecifiers, stringLiterals } from '../v3/noModels.test';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const ROOTS = ['autoParts', 'photoChecks', 'v3Masks', 'v3Framing', 'shootGroups', 'overlayRows', 'borderLayout', 'clippedSky', 'cameraChoice'];

function resolveRelative(from: string, spec: string): string | null {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const base = resolve(dirname(from), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    try { if (statSync(candidate).isFile()) return candidate; } catch { /* next */ }
  }
  return base;
}

test('the Places core modules reach no model, no model file, and nothing in src/v3', () => {
  const queue = ROOTS.map((name) => join(here, `${name}.ts`));
  const seen = new Set<string>();
  const problems: string[] = [];
  const rel = (file: string) => relative(repo, file).split(sep).join('/');
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const why = bannedReason(rel(file));
    if (why) problems.push(`${rel(file)} is ${why}`);
    if (!existsSync(file)) continue;
    const source = readFileSync(file, 'utf8');
    for (const literal of stringLiterals(source)) if (literal.includes('/models/') || literal.includes('.onnx')) problems.push(`${rel(file)} names a model file`);
    for (const spec of importSpecifiers(source)) {
      const target = resolveRelative(file, spec);
      if (!target) { const pkg = bannedReason(spec); if (pkg) problems.push(`${rel(file)} imports ${spec}`); continue; }
      if (rel(target).startsWith('src/v3/') || rel(target).startsWith('src/v2/')) problems.push(`core ${rel(file)} imports ${rel(target)}`);
      queue.push(target);
    }
  }
  assert.ok(seen.size >= ROOTS.length);
  assert.deepEqual(problems, []);
});
