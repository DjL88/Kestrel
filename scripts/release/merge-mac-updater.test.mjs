import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { macUpdateFiles, withMacEntries } from './merge-mac-updater.mjs';

const REPO = 'DjL88/Kestrel';
const TAG = 'v26.12.0';
const NAMES = ['InFlight_26.12.0_aarch64.app.tar.gz', 'InFlight_26.12.0_aarch64.app.tar.gz.sig', 'InFlight_26.12.0_x64.app.tar.gz',
  'InFlight_26.12.0_x64.app.tar.gz.sig', 'InFlight_26.12.0_aarch64.dmg', 'InFlight_26.12.0_x64.dmg', 'InFlight_26.12.0_x64-setup.exe', 'latest.json'];
const SIGS = { 'InFlight_26.12.0_aarch64.app.tar.gz': 'sig-arm\n', 'InFlight_26.12.0_x64.app.tar.gz': 'sig-intel\n' };
const others = {
  'windows-x86_64': { signature: 'sig-win', url: 'https://github.com/DjL88/Kestrel/releases/download/v26.12.0/InFlight_26.12.0_x64-setup.exe' },
  'linux-x86_64': { signature: 'sig-linux', url: 'https://github.com/DjL88/Kestrel/releases/download/v26.12.0/InFlight_26.12.0_amd64.AppImage' },
};

test('the Intel job finishing last cannot leave the Apple-silicon entry out: both come back, others are kept', () => {
  // What a race leaves: the Intel job read latest.json before the Apple-silicon job wrote it, and wrote last.
  const raced = { version: '26.12.0', notes: 'n', pub_date: 'd', platforms: { ...others, 'darwin-x86_64': { signature: 'sig-intel', url: 'x' } } };
  const merged = withMacEntries(raced, { names: NAMES, signatures: SIGS, repo: REPO, tag: TAG });
  assert.deepEqual(merged.platforms['darwin-aarch64'], { signature: 'sig-arm', url: 'https://github.com/DjL88/Kestrel/releases/download/v26.12.0/InFlight_26.12.0_aarch64.app.tar.gz' });
  assert.deepEqual(merged.platforms['darwin-x86_64'], { signature: 'sig-intel', url: 'https://github.com/DjL88/Kestrel/releases/download/v26.12.0/InFlight_26.12.0_x64.app.tar.gz' });
  assert.deepEqual(merged.platforms['darwin-aarch64-app'], merged.platforms['darwin-aarch64']);
  assert.deepEqual(merged.platforms['windows-x86_64'], others['windows-x86_64']);
  assert.deepEqual(merged.platforms['linux-x86_64'], others['linux-x86_64']);
  assert.equal(merged.version, '26.12.0');
  assert.equal(merged.notes, 'n');
});

test('a release without both Mac update files, or a missing signature or platform, stops the job', () => {
  assert.throws(() => macUpdateFiles(NAMES.filter((n) => !n.includes('_x64.app'))), /darwin-x86_64: expected one update file/);
  assert.throws(() => macUpdateFiles([...NAMES, 'InFlight_26.12.0_universal.app.tar.gz', 'Other_aarch64.app.tar.gz']), /darwin-aarch64: expected one update file.*found 2/);
  const base = { version: '26.12.0', platforms: { ...others } };
  assert.throws(() => withMacEntries(base, { names: NAMES, signatures: { 'InFlight_26.12.0_aarch64.app.tar.gz': 'a' }, repo: REPO, tag: TAG }), /darwin-x86_64: .* has no signature/);
  assert.throws(() => withMacEntries({ version: '26.12.0', platforms: { 'windows-x86_64': others['windows-x86_64'] } }, { names: NAMES, signatures: SIGS, repo: REPO, tag: TAG }), /missing linux-x86_64/);
  assert.throws(() => withMacEntries({}, { names: NAMES, signatures: SIGS, repo: REPO, tag: TAG }), /no platforms/);
});

test('the command reads what the workflow downloads and writes the merged latest.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-updater-'));
  writeFileSync(join(dir, 'latest.json'), JSON.stringify({ version: '26.12.0', platforms: { ...others, 'darwin-aarch64': { signature: 'sig-arm', url: 'y' } } }));
  writeFileSync(join(dir, 'release.json'), JSON.stringify({ assets: NAMES.map((name) => ({ name })) }));
  for (const [name, sig] of Object.entries(SIGS)) writeFileSync(join(dir, `${name}.sig`), sig);
  // fileURLToPath, not URL.pathname: on Windows .pathname is '/C:/…', which node reads as 'C:\C:\…'.
  const script = fileURLToPath(new URL('./merge-mac-updater.mjs', import.meta.url));
  const out = join(dir, 'merged', 'latest.json');
  execFileSync(process.execPath, [script, '--manifest', join(dir, 'latest.json'), '--release', join(dir, 'release.json'), '--sigs', dir, '--repo', REPO, '--tag', TAG, '--out', out]);
  const merged = JSON.parse(readFileSync(out, 'utf8'));
  for (const key of ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64', 'linux-x86_64']) assert.ok(merged.platforms[key]?.signature, key);
});
