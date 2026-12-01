/**
 * What Settings → Build information shows (G10). The values are stamped at build time by scripts/build-provenance.mjs,
 * which also writes the same record to build-info.json for the release parity check.
 */
export interface BuildInfo {
  /** First 12 characters of the commit, or null when the build could not tell. */
  revision: string | null;
  /** The full 40-character commit, or null. */
  fullRevision: string | null;
  /** True when the build came from a tree with changes not in that commit. Release builds refuse that. */
  modified: boolean;
  /** ISO time of the build, or null. */
  builtAt: string | null;
  /** release: optimised and checked (KESTREL_RELEASE=1); debug: `tauri build --debug`; test: neither; null: unknown. */
  kind: BuildKind | null;
}

export type BuildKind = 'release' | 'test' | 'debug';
const KINDS: readonly string[] = ['release', 'test', 'debug'];

interface StampedEnv {
  VITE_KESTREL_BUILD_REVISION?: string;
  VITE_KESTREL_BUILD_FULL_REVISION?: string;
  VITE_KESTREL_BUILD_DIRTY?: string;
  VITE_KESTREL_BUILD_TIMESTAMP?: string;
  VITE_KESTREL_BUILD_KIND?: string;
}

const SHORT = /^[0-9a-f]{7,40}$/;
const FULL = /^[0-9a-f]{40}$/;

/** Reads the stamped values without trusting them: anything malformed shows as unavailable, never as a made-up commit. */
export function readBuildInfo(env: StampedEnv): BuildInfo {
  const full = env.VITE_KESTREL_BUILD_FULL_REVISION?.trim().toLowerCase() ?? '';
  const short = env.VITE_KESTREL_BUILD_REVISION?.trim().toLowerCase() ?? '';
  const fullRevision = FULL.test(full) ? full : null;
  const revision = fullRevision ? fullRevision.slice(0, 12) : SHORT.test(short) ? short : null;
  const stamp = env.VITE_KESTREL_BUILD_TIMESTAMP?.trim() ?? '';
  const builtAt = stamp && !Number.isNaN(Date.parse(stamp)) ? stamp : null;
  const kind = env.VITE_KESTREL_BUILD_KIND?.trim() ?? '';
  return { revision, fullRevision, modified: env.VITE_KESTREL_BUILD_DIRTY === 'true', builtAt, kind: KINDS.includes(kind) ? kind as BuildKind : null };
}

/** The words for the kind of build, from the projects area's licence words (unknown stays unknown). */
export function buildKindLabel(kind: BuildKind | null, words: { buildKindRelease: string; buildKindTest: string; buildKindDebug: string; unavailable: string }): string {
  return kind === 'release' ? words.buildKindRelease : kind === 'test' ? words.buildKindTest : kind === 'debug' ? words.buildKindDebug : words.unavailable;
}

/** This build's information. Literal accesses, so Vite's build-time values replace them. */
export function thisBuild(): BuildInfo {
  // Outside Vite (unit tests under Node) there is no import.meta.env: every value is then unavailable.
  if (typeof import.meta.env === 'undefined') return readBuildInfo({});
  return readBuildInfo({
    VITE_KESTREL_BUILD_REVISION: import.meta.env.VITE_KESTREL_BUILD_REVISION,
    VITE_KESTREL_BUILD_FULL_REVISION: import.meta.env.VITE_KESTREL_BUILD_FULL_REVISION,
    VITE_KESTREL_BUILD_DIRTY: import.meta.env.VITE_KESTREL_BUILD_DIRTY,
    VITE_KESTREL_BUILD_TIMESTAMP: import.meta.env.VITE_KESTREL_BUILD_TIMESTAMP,
    VITE_KESTREL_BUILD_KIND: import.meta.env.VITE_KESTREL_BUILD_KIND,
  });
}
