/**
 * Which front end a page opens. InFlight is V3 only (owner, 1 Dec 2026): the desktop app, the phone and tablet shells
 * and the web app all open V3 from index.html, and the old /v3.html link opens the same V3. V2's source stays in the
 * repository for now, but no shipped page imports it, so it is not in any app bundle.
 *
 * The one exception is a test build: V2's browser specs (tests/v2-*.spec.ts, run by playwright.v2.config.ts and the
 * dev-server specs) set KESTREL_V2_ROOT=1 so index.html opens V2 for them. A release build or a desktop build refuses
 * that flag, so it can never reach an installed app or the website by mistake.
 */

/** V3's entry script, as index.html and v3.html load it. */
export const V3_ENTRY = '/src/v3/main.tsx';
/** V2's entry script, only for V2's own browser specs. */
export const V2_ENTRY = '/src/main.tsx';

type Env = Record<string, string | undefined>;

const isReleaseOrDesktop = (env: Env) =>
  env.KESTREL_RELEASE === '1' || env.KESTREL_DESKTOP_BUILD === '1' || Boolean(env.TAURI_ENV_PLATFORM);

/**
 * The entry script index.html opens in this build: V3, unless a test build asks for V2 at the root. Throws when a
 * release or desktop build asks for V2, so the mistake stops the build instead of shipping V2.
 */
export function appEntryScript(env: Env): string {
  if (env.KESTREL_V2_ROOT !== '1') return V3_ENTRY;
  if (isReleaseOrDesktop(env)) throw new Error('KESTREL_V2_ROOT=1 is for V2 test builds only: a release or desktop build always opens InFlight V3.');
  return V2_ENTRY;
}

/** index.html with its entry script set for this build. Only V3's script tag is ever replaced. */
export function withEntryScript(html: string, script: string): string {
  if (script === V3_ENTRY) return html;
  const tag = `src="${V3_ENTRY}"`;
  if (!html.includes(tag)) throw new Error(`index.html does not load ${V3_ENTRY}, so its entry cannot be set.`);
  return html.replace(tag, `src="${script}"`);
}
