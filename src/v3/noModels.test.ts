/**
 * InFlight V3 reaches a learned model ONLY through the licence-gated pipeline runners (owner decision 30 Nov 2026:
 * licensed subject detection and masking may run, behind the licence gate). This walks the import graph from
 * `src/v3/main.tsx` and every file under `src/v3/` (following relative and `@/` imports, dynamic `import()`, and
 * `new URL(..., import.meta.url)` worker entries) and fails if:
 *   - any file other than `src/v3/engine/pipelineRunners.ts` reaches a model/runtime module;
 *   - that file reaches one by a static import (models load lazily, after the gate says yes), or reaches a provider
 *     that is not listed below with the model id it runs;
 *   - any reached file names `/models/` or `.onnx` in a string (no direct fetch of weights: only the providers'
 *     SHA-256-pinned packs, which this walk does not enter);
 *   - a reached `src/core/` file imports from `src/v3/`.
 * The gate itself (pipelineGate.ts) is checked to refuse every RED model and every model without a licence entry, and
 * the pipeline is checked to give the classical answers with every model off (pipeline.test.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const v3Dir = join(repo, 'src', 'v3');
const self = fileURLToPath(import.meta.url);
/** The licence-gated pack door (src/providers/v3Models/). The walk stops at its edge; the door's own rule is checked below. */
const gatewayDir = join(repo, 'src', 'providers', 'v3Models');
export const isGateway = (file: string): boolean => file === gatewayDir || file.startsWith(gatewayDir + sep);

/** Module paths (repo-relative, forward slashes) or bare package names that V3 must never reach. */
export const BANNED_MODULES: { why: string; pattern: RegExp }[] = [
  { why: 'ONNX runtime', pattern: /onnxruntime/i },
  {
    why: 'a model, detector, embedder or vision provider',
    pattern: /(^|\/)src\/providers\/(objectDetector|multiSubjectDetector|approximateSubject|eyeLocator|subjectDetector|fineEdgeMask|tapSelect|visualEmbedder|categoryGate|speciesModel|visionGuardian|localVision|nafnetDenoise|trueDetailAi|browserAutoCull|ortSession|ortRuntime|ortWorkers|rfDetrDetector|detectorWorker|autoSpecies|speciesValidator|ownSpecies|speciesLearning|[^/]*[Mm]odel[^/]*)(\.[a-z]+)?$/,
  },
  // Not src/core: core is pure maths with no runtime, and `photoEdits.ts` (the recipe every V3 edit is) has a type-only
  // import of `trueDetailAi.ts`'s recipe shape. A core file that pulled in onnxruntime or a provider is still caught.
  { why: 'a V2 engine client path that runs models', pattern: /(^|\/)src\/v2\/engineClient\/(runAuto|runDenoise|useEngineWorkspace)[^/]*$/ },
];
/** String literals that would fetch a model. */
const BANNED_STRINGS = ['/models/', '.onnx'];
/**
 * The licence registry is a record, not a model: the gate reads it (src/core/licenceRegistry.ts). And the Gemini REST
 * path for the person's own AI (Settings › Your own AI, BYO key): a remote provider's API, called only after the
 * person's own agreement, never a weight file.
 */
const ALLOWED_STRINGS = /^((\.\.\/)+models\/licences\.json|\$\{GEMINI(_BASE)?\}\/models\/\$\{encodeURIComponent\(model\)\}:generateContent)$/;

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

/** The one V3 file allowed to reach a model, and only by a dynamic import, after the licence gate. */
export const GATE_FILE = 'src/v3/engine/pipelineRunners.ts';
/** The providers the gate may load, each with the model id it runs (that id must be in the gate's PIPELINE_MODELS). */
export const GATED_PROVIDERS: Readonly<Record<string, string>> = {
  'src/providers/rfDetrDetector.ts': 'rfdetr-nano-fp16',
  'src/providers/speciesValidator.ts': 'bioclip2-image-fp16',
};

/** Module specifiers a source file loads with a dynamic `import()` (lazy), as opposed to a static import. */
export function dynamicImportSpecifiers(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  const specs = new Set<string>();
  for (const match of code.matchAll(/\bimport\s*\(\s*(['"`])([^'"`\n]+)\1\s*\)/g)) specs.add(match[2]);
  return [...specs];
}

interface Walk { reached: Map<string, string>; packages: Map<string, string>; problems: string[]; gated: Set<string>; gateways: Set<string> }

function walk(roots: string[], gateFile: string | null = null): Walk {
  const gated = new Set<string>();
  const gateways = new Set<string>();
  const reached = new Map<string, string>(); // file -> who imported it first
  const packages = new Map<string, string>();
  const problems: string[] = [];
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
          if (literal.includes(banned) && !ALLOWED_STRINGS.test(literal)) problems.push(`${rel(file)} names "${banned}" in a string (${JSON.stringify(literal.slice(0, 80))})`);
        }
      }
    }
    const inCore = rel(file).startsWith('src/core/');
    const isGate = gateFile !== null && rel(file) === gateFile;
    const lazy = isGate ? new Set(dynamicImportSpecifiers(source)) : new Set<string>();
    for (const spec of importSpecifiers(source)) {
      const target = resolveSpecifier(file, spec);
      if (isGate && bannedReason(target ? rel(target) : spec)) {
        // The gate's model providers: recorded, never entered (their packs are pinned and licence-checked there).
        if (!lazy.has(spec)) problems.push(`${rel(file)} imports ${spec} statically; models load only by a dynamic import after the gate`);
        else gated.add(target ? rel(target) : spec);
        continue;
      }
      if (!target) {
        if (!packages.has(spec)) packages.set(spec, rel(file));
        const pkgWhy = bannedReason(spec);
        if (pkgWhy) problems.push(`${rel(file)} imports ${spec}, ${pkgWhy}`);
        continue;
      }
      if (inCore && (target === v3Dir || target.startsWith(v3Prefix))) problems.push(`core file ${rel(file)} imports from src/v3 (${spec})`);
      // The licence-gated pack door: allowed, and not followed (its own rule is checked below).
      if (isGateway(target)) { gateways.add(rel(target)); continue; }
      if (!reached.has(target)) queue.push([target, rel(file)]);
    }
  }
  return { reached, packages, problems, gated, gateways };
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

test('V3 reaches models only through the licence-gated runners, never a model file, and core never imports V3', async () => {
  const roots = filesUnder(v3Dir);
  const main = join(v3Dir, 'main.tsx');
  if (existsSync(main) && !roots.includes(main)) roots.unshift(main);
  assert.ok(roots.length > 0, 'src/v3 has at least contract.ts');
  const { reached, packages, problems, gated, gateways } = walk(roots, GATE_FILE);
  console.log(`noModels: ${roots.length} V3 files, ${reached.size} files reached, ${packages.size} packages: ${[...packages.keys()].sort().join(', ') || '(none)'}; gated: ${[...gated].sort().join(', ') || '(none)'}; door: ${[...gateways].sort().join(', ') || '(not used yet)'}`);
  assert.deepEqual(problems, [], 'V3 may reach a model only through ' + GATE_FILE + ':\n' + problems.join('\n'));
  const { PIPELINE_MODELS } = await import('./engine/pipelineGate.ts');
  const gateIds = new Set(Object.values(PIPELINE_MODELS).flat().map((model) => model.id));
  for (const provider of gated) {
    const id = GATED_PROVIDERS[provider];
    assert.ok(id, `${GATE_FILE} loads ${provider}, which is not listed in GATED_PROVIDERS with the model it runs`);
    assert.ok(gateIds.has(id), `${provider} runs ${id}, which the licence gate (pipelineGate.ts PIPELINE_MODELS) does not know`);
  }
});

test('the gate boundary is enforced: a static model import in the gate file, or a model reached elsewhere, fails', () => {
  assert.deepEqual(dynamicImportSpecifiers("const a = await import('./x'); import { b } from './y'; // import('./z')"), ['./x']);
  // V2's runAuto reaches models: walked with the gate set to some other file, it is still caught.
  const v2Auto = join(repo, 'src', 'v2', 'engineClient', 'runAuto.ts');
  if (existsSync(v2Auto)) assert.ok(walk([v2Auto], GATE_FILE).problems.length > 0);
});

test('the pack door is the second exception: a folder of its own, and a model module beside it is still banned', () => {
  assert.equal(isGateway(join(gatewayDir, 'gate.ts')), true);
  assert.equal(isGateway(join(repo, 'src', 'providers', 'rfDetrDetector.ts')), false);
  assert.equal(isGateway(join(repo, 'src', 'providers', 'v3ModelsExtra.ts')), false, 'a sibling whose name only starts the same is not the door');
  assert.ok(bannedReason('src/providers/rfDetrDetector.ts'), 'V3 importing a runner directly is still refused');
  assert.ok(bannedReason('src/providers/optionalModels.ts'), 'V3 importing the pack store directly is still refused');
});

test('every file in the pack door decides through the licence-gated rule (src/core/v3ModelPacks.ts) or the gate', () => {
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

test('the licence gate refuses every RED model, every model with no licence entry, and any switched-off model', async () => {
  const { gateModel, LICENCE_REGISTRY } = await import('./engine/pipelineGate.ts');
  const on = () => false;
  for (const entry of LICENCE_REGISTRY.models.filter((m) => m.verdict === 'red')) {
    for (const id of [entry.id, ...entry.ids]) assert.deepEqual(gateModel(id, LICENCE_REGISTRY, on), { ok: false, id, why: 'red' }, `RED ${id} must never run in V3`);
  }
  assert.equal(gateModel('birefnet-lite-w16', LICENCE_REGISTRY, on).ok, false, 'BiRefNet is RED (DIS5K terms) and never runs');
  assert.deepEqual(gateModel('no-such-model', LICENCE_REGISTRY, on), { ok: false, id: 'no-such-model', why: 'no-licence-entry' });
  const amber = LICENCE_REGISTRY.models.find((m) => m.verdict === 'amber');
  assert.ok(amber);
  assert.equal(gateModel(amber.id, LICENCE_REGISTRY, on).ok, true);
  assert.deepEqual(gateModel(amber.id, LICENCE_REGISTRY, () => true), { ok: false, id: amber.id, why: 'switched-off' });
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
