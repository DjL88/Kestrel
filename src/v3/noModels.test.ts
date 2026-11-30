/**
 * InFlight V3 reaches learned models only through the licence-gated door, `src/providers/v3Models/` (owner decisions of
 * 30 Nov 2026; before that V3 used no model at all). The door checks models/licences.json (no RED or unknown model), the
 * owner's kill switches and the person's consent, and every role it serves has a classical fallback, so V3 is complete
 * with every model off (src/core/v3ModelPacks.test.ts). This walks the static import graph from `src/v3/main.tsx` and
 * every file under `src/v3/` (following relative and `@/` imports, dynamic `import()`, and `new URL(...,
 * import.meta.url)` worker entries), stopping at the door, and fails if any other reached module is a model/runtime
 * module, if any reached file names `/models/` or `.onnx` in a string (no direct fetch of weights), or if a reached
 * `src/core/` file imports from `src/v3/`. The door's own files must decide through src/core/v3ModelPacks.ts.
 *
 * Data-driven: it passes with only `contract.ts` present and grows as the rest of V3 lands.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const v3Dir = join(repo, 'src', 'v3');
const self = fileURLToPath(import.meta.url);
/** The only model code V3 may import. The walk stops at its edge; the door's own rule is checked below. */
const gatewayDir = join(repo, 'src', 'providers', 'v3Models');
export const isGateway = (file: string): boolean => file === gatewayDir || file.startsWith(gatewayDir + sep);

/** Module paths (repo-relative, forward slashes) or bare package names that V3 must never reach. */
export const BANNED_MODULES: { why: string; pattern: RegExp }[] = [
  { why: 'ONNX runtime', pattern: /onnxruntime/i },
  {
    why: 'a model, detector, embedder or vision provider',
    pattern: /(^|\/)src\/providers\/(objectDetector|multiSubjectDetector|approximateSubject|eyeLocator|subjectDetector|fineEdgeMask|tapSelect|visualEmbedder|categoryGate|speciesModel|visionGuardian|localVision|nafnetDenoise|trueDetailAi|browserAutoCull|ortSession|ortRuntime|ortWorkers|rfDetrDetector|detectorWorker|autoSpecies|ownSpecies|speciesLearning|[^/]*[Mm]odel[^/]*)(\.[a-z]+)?$/,
  },
  // Not src/core: core is pure maths with no runtime, and `photoEdits.ts` (the recipe every V3 edit is) has a type-only
  // import of `trueDetailAi.ts`'s recipe shape. A core file that pulled in onnxruntime or a provider is still caught.
  { why: 'a V2 engine client path that runs models', pattern: /(^|\/)src\/v2\/engineClient\/(runAuto|runDenoise|useEngineWorkspace)[^/]*$/ },
];
/** String literals that would fetch a model. */
const BANNED_STRINGS = ['/models/', '.onnx'];

export function bannedReason(modulePath: string): string | null {
  const path = modulePath.split(sep).join('/');
  for (const { why, pattern } of BANNED_MODULES) if (pattern.test(path)) return why;
  return null;
}

// ------------------------------------------------------------------ a small lexer: string literals and import specifiers

/** Every string literal (quotes or template text) in a JS/TS source, with comments and regex literals skipped. */
export function stringLiterals(source: string): string[] {
  const out: string[] = [];
  let i = 0;
  let prev = ''; // last significant character, to tell a regex literal from division
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === '/' && n === '/') { while (i < source.length && source[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      let text = '';
      while (j < source.length && source[j] !== c) {
        if (source[j] === '\\') { text += source[j + 1] ?? ''; j += 2; continue; }
        if (c !== '`' && source[j] === '\n') break;
        text += source[j];
        j++;
      }
      out.push(text);
      i = j + 1;
      prev = c;
      continue;
    }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev))) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && source[j] !== '\n') {
        if (source[j] === '\\') { j += 2; continue; }
        if (source[j] === '[') inClass = true;
        else if (source[j] === ']') inClass = false;
        else if (source[j] === '/' && !inClass) break;
        j++;
      }
      i = j + 1;
      while (/[a-z]/i.test(source[i] ?? '')) i++;
      prev = '/';
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

/** Module specifiers a source file imports statically, dynamically, re-exports, or starts as a worker. */
export function importSpecifiers(source: string): string[] {
  const specs = new Set<string>();
  const patterns = [
    // `import type` and `export type` are erased at build, so they are not followed.
    /\bimport\s+(?!\s|type\s)[\w*{}\s,$]*?\bfrom\s*(['"])([^'"\n]+)\1/g,
    /\bexport\s+(?!\s|type\s)[\w*{}\s,$]*?\bfrom\s*(['"])([^'"\n]+)\1/g,
    /\bimport\s*(['"])([^'"\n]+)\1/g,
    // A type-position `import('x').Name` is erased too; `import('x').then(...)` is a real load.
    /\bimport\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)(?!\s*\.\s*(?!then\b|catch\b|finally\b)[A-Za-z_$])/g,
    /\bnew\s+URL\s*\(\s*(['"`])([^'"`\n]+)\1\s*,\s*import\.meta\.url\s*\)/g,
  ];
  // Comments are blanked first so an import mentioned in a comment is not followed.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  for (const pattern of patterns) for (const match of code.matchAll(pattern)) specs.add(match[2]);
  return [...specs];
}

const CODE = /\.(ts|tsx|mts|js|jsx|mjs)$/;

function resolveSpecifier(from: string, spec: string): string | null {
  const bare = spec.replace(/[?#].*$/, '');
  let base: string;
  if (bare.startsWith('./') || bare.startsWith('../')) base = resolve(dirname(from), bare);
  else if (bare.startsWith('@/')) base = resolve(repo, bare.slice(2));
  else if (bare.startsWith('/src/')) base = resolve(repo, bare.slice(1));
  else return null; // a package
  const candidates = [base, base + '.ts', base + '.tsx', base + '.mts', base + '.js', base + '.mjs',
    base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'), join(base, 'index.ts'), join(base, 'index.tsx'), join(base, 'index.js')];
  for (const candidate of candidates) {
    try { if (statSync(candidate).isFile()) return candidate; } catch { /* next */ }
  }
  return base; // unresolved: still checked by name
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else if (CODE.test(entry.name)) out.push(full);
  }
  return out;
}

interface Walk { reached: Map<string, string>; packages: Map<string, string>; problems: string[]; gateways: Set<string> }

function walk(roots: string[]): Walk {
  const reached = new Map<string, string>(); // file -> who imported it first
  const packages = new Map<string, string>();
  const problems: string[] = [];
  const gateways = new Set<string>();
  const queue: [string, string][] = roots.map((file) => [file, '(root)']);
  const rel = (file: string) => relative(repo, file).split(sep).join('/');
  const v3Prefix = v3Dir + sep;
  while (queue.length) {
    const [file, via] = queue.shift()!;
    if (reached.has(file)) continue;
    reached.set(file, via);
    const why = bannedReason(rel(file));
    if (why) problems.push(`${rel(file)} is ${why} (imported by ${via})`);
    if (!CODE.test(file) || !existsSync(file)) continue;
    const source = readFileSync(file, 'utf8');
    if (file !== self) {
      for (const literal of stringLiterals(source)) {
        for (const banned of BANNED_STRINGS) {
          if (literal.includes(banned)) problems.push(`${rel(file)} names "${banned}" in a string (${JSON.stringify(literal.slice(0, 80))})`);
        }
      }
    }
    const inCore = rel(file).startsWith('src/core/');
    for (const spec of importSpecifiers(source)) {
      const target = resolveSpecifier(file, spec);
      if (!target) {
        if (!packages.has(spec)) packages.set(spec, rel(file));
        const pkgWhy = bannedReason(spec);
        if (pkgWhy) problems.push(`${rel(file)} imports ${spec}, ${pkgWhy}`);
        continue;
      }
      if (inCore && (target === v3Dir || target.startsWith(v3Prefix))) problems.push(`core file ${rel(file)} imports from src/v3 (${spec})`);
      // The licence-gated door: allowed, and not followed (its own rule is checked below).
      if (isGateway(target)) { gateways.add(rel(target)); continue; }
      if (!reached.has(target)) queue.push([target, rel(file)]);
    }
  }
  return { reached, packages, problems, gateways };
}

// ------------------------------------------------------------------ the checks themselves

test('the banned-module patterns catch model modules and spare classical ones', () => {
  for (const path of [
    'onnxruntime-web', 'onnxruntime-web/webgpu', 'src/providers/objectDetector.ts', 'src/providers/multiSubjectDetector.ts',
    'src/providers/eyeLocator.ts', 'src/providers/subjectDetector.ts', 'src/providers/fineEdgeMask.ts', 'src/providers/tapSelect.ts',
    'src/providers/visualEmbedder.ts', 'src/providers/speciesModel.ts', 'src/providers/visionGuardian.ts', 'src/providers/localVision.ts',
    'src/providers/nafnetDenoise.ts', 'src/providers/browserAutoCull.ts', 'src/providers/modelStore.ts', 'src/providers/modelUpdater.ts',
    'src/providers/trueDetailModel.ts', 'src/providers/ortRuntime.ts', 'src/providers/approximateSubject.ts', 'src/providers/categoryGate.ts',
    'src/v2/engineClient/runAuto.ts', 'src/v2/engineClient/runDenoise.ts', 'src/v2/engineClient/useEngineWorkspace.ts',
  ]) assert.ok(bannedReason(path), `should be banned: ${path}`);
  for (const path of [
    'src/core/photoEdits.ts', 'src/core/maskTypes.ts', 'src/core/rawFormats.ts', 'src/core/cullSignals.ts', 'src/core/cullGrouping.ts',
    'src/core/shootPicks.ts', 'src/core/varietyPick.ts', 'src/core/classicalSubject.ts', 'src/core/autoDevelop.ts', 'src/core/naturalAuto.ts',
    'src/core/denoiseBudget.ts', 'src/core/guidedFilter.ts', 'src/core/subjectMask.ts', 'src/core/exifParse.ts', 'src/core/trueDetail.ts',
    'src/providers/rawWasm.ts', 'src/providers/browserExport.ts', 'src/v2/engineClient/frameAndEdit.ts', 'src/v3/engine/engine.ts',
    'src/v3/ui/App.tsx', 'react', 'react-dom/client', 'src/i18n/areas/v3/index.ts',
  ]) assert.equal(bannedReason(path), null, `should be allowed: ${path}`);
});

test('the lexer finds strings and imports, and ignores comments', () => {
  const source = [
    "import { a } from './a';",
    "import type { B } from '../b.ts';",
    "import { type C, d } from './mixed';",
    "type E = import('./typeOnly').E;",
    "import('./thenLoad').then((m) => m);",
    "export * from '@/src/core/c';",
    "import './side.css';",
    "const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });",
    "const m = await import('./lazy');",
    "// import { x } from './commented';",
    "/* fetch('/models/x.onnx') */",
    "const re = /\\/models\\//; const s = `ok ${1}`; const t = 'https://example.test/a';",
    "const bad = '/models/u2netp.onnx';",
  ].join('\n');
  assert.deepEqual(importSpecifiers(source).sort(), ['./a', './lazy', './mixed', './side.css', './thenLoad', './worker.ts', '@/src/core/c'].sort());
  const strings = stringLiterals(source);
  assert.ok(strings.includes('/models/u2netp.onnx'));
  assert.ok(strings.includes('https://example.test/a'));
  assert.equal(strings.filter((s) => s.includes('.onnx')).length, 1, 'the commented fetch is not a string');
});

test('the walker does catch a real model path (proved on V2 code, which uses models)', () => {
  const v2Auto = join(repo, 'src', 'v2', 'engineClient', 'runAuto.ts');
  const detector = join(repo, 'src', 'providers', 'subjectDetector.ts');
  for (const root of [v2Auto, detector].filter((file) => existsSync(file))) {
    const { problems } = walk([root]);
    assert.ok(problems.length > 0, `walking ${relative(repo, root)} should find a model`);
  }
});

test('V3 reaches no learned model outside the licence-gated door, no model file, and core never imports V3', () => {
  const roots = filesUnder(v3Dir);
  const main = join(v3Dir, 'main.tsx');
  if (existsSync(main) && !roots.includes(main)) roots.unshift(main);
  assert.ok(roots.length > 0, 'src/v3 has at least contract.ts');
  const { reached, packages, problems, gateways } = walk(roots);
  console.log(`noModels: ${roots.length} V3 files, ${reached.size} files reached, door: ${[...gateways].join(', ') || '(not used yet)'}, ${packages.size} packages: ${[...packages.keys()].sort().join(', ') || '(none)'}`);
  assert.deepEqual(problems, [], 'V3 may reach models only through src/providers/v3Models/:\n' + problems.join('\n'));
});

test('the door is the only exception: it is a folder of its own, and a model module beside it is still banned', () => {
  assert.equal(isGateway(join(gatewayDir, 'gate.ts')), true);
  assert.equal(isGateway(join(repo, 'src', 'providers', 'rfDetrDetector.ts')), false);
  assert.equal(isGateway(join(repo, 'src', 'providers', 'v3ModelsExtra.ts')), false, 'a sibling whose name only starts the same is not the door');
  assert.ok(bannedReason('src/providers/rfDetrDetector.ts'), 'V3 importing a runner directly is still refused');
  assert.ok(bannedReason('src/providers/optionalModels.ts'), 'V3 importing the pack store directly is still refused');
});

test('every file in the door decides through the licence-gated rule (src/core/v3ModelPacks.ts) or the gate', () => {
  const files = filesUnder(gatewayDir).filter((file) => !/\.test\.tsx?$/.test(file));
  assert.ok(files.some((file) => file.endsWith(`${sep}gate.ts`)), 'src/providers/v3Models/gate.ts exists');
  for (const file of files) {
    const specs = importSpecifiers(readFileSync(file, 'utf8'));
    const gated = file.endsWith(`${sep}gate.ts`)
      ? specs.some((spec) => spec.endsWith('core/v3ModelPacks')) && specs.some((spec) => spec.endsWith('models/licences.json'))
      : specs.some((spec) => spec === './gate');
    assert.ok(gated, `${relative(repo, file)} must ${file.endsWith(`${sep}gate.ts`) ? 'read models/licences.json and decide through core/v3ModelPacks' : 'load models only through ./gate'}`);
  }
});

test('the Edit place reaches the classical editing modules it is built on (GPU draft, recipe, curve and mixer, masks)', () => {
  const roots = filesUnder(v3Dir);
  const { reached } = walk(roots);
  const names = new Set([...reached.keys()].map((file) => relative(repo, file).split(sep).join('/')));
  for (const needed of [
    'src/providers/webglEdit.ts', 'src/core/photoEdits.ts', 'src/core/curveMixer.ts', 'src/core/maskTypes.ts', 'src/core/v3Masks.ts',
    'src/core/autoParts.ts', 'src/core/photoChecks.ts', 'src/core/clippedSky.ts',
  ]) assert.ok(names.has(needed), `V3 should reach ${needed}`);
});
