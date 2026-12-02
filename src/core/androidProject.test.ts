import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Source checks for the Android project (no device or SDK needed). `npm test` runs from the repository root.
const manifest = readFileSync('src-tauri/gen/android/app/src/main/AndroidManifest.xml', 'utf8');
const cargoConfig = readFileSync('.cargo/config.toml', 'utf8');
const cargoToml = readFileSync('src-tauri/Cargo.toml', 'utf8');

test('the Android manifest does not claim to be an Android TV app', () => {
  // InFlight has no remote-control (D-pad) design; declaring a TV launcher puts it in Play's TV quality review.
  assert.doesNotMatch(manifest, /leanback/i);
  assert.doesNotMatch(manifest, /LEANBACK_LAUNCHER/);
});

test('every Android target links with 16 KB page alignment (Google Play requirement)', () => {
  for (const triple of ['aarch64-linux-android', 'x86_64-linux-android', 'armv7-linux-androideabi', 'i686-linux-android']) {
    const section = cargoConfig.split(/^\[target\./m).find((part) => part.startsWith(`${triple}]`));
    assert.ok(section, `${triple} is configured`);
    assert.match(section, /max-page-size=16384/);
  }
});

test('desktop-only native crates are never built for Android or iOS; InFlight\'s own RAW develop is built for every app', () => {
  const mobileExcluded = cargoToml.split(/^\[/m).find((part) => part.startsWith('target.\'cfg(not(any(target_os = "android", target_os = "ios")))\'.dependencies]'));
  assert.ok(mobileExcluded, 'the desktop-only dependency table exists');
  // kestrel-raw (pure Rust) is in the phone and tablet apps too since 1 Dec 2026: V3 develops natively there.
  const general = cargoToml.slice(0, cargoToml.indexOf('[target.'));
  assert.match(general, /^kestrel-raw = /m, 'kestrel-raw is a general dependency');
  assert.doesNotMatch(mobileExcluded, /^kestrel-raw =/m);
  for (const crate of ['kestrel-vision', 'kestrel-sftp', 'rawler', 'nusb']) {
    assert.match(mobileExcluded, new RegExp(`^${crate} =`, 'm'), `${crate} is desktop only`);
    const before = cargoToml.slice(0, cargoToml.indexOf('[target.'));
    assert.doesNotMatch(before, new RegExp(`^${crate} =`, 'm'), `${crate} is not a general dependency`);
  }
});

const activity = readFileSync('src-tauri/gen/android/app/src/main/java/app/kestrel/photo/MainActivity.kt', 'utf8');

test('the activity keeps the page clear of the system bars and the keyboard, with light system icons on the dark app', () => {
  // The web view reports env(safe-area-inset-bottom) as 0 on Android, so the native side leaves the space (emulator check, 28 Nov 2026).
  assert.match(activity, /WindowInsetsCompat\.Type\.ime\(\)/);
  assert.match(activity, /WindowInsetsCompat\.Type\.systemBars\(\)/);
  assert.match(activity, /SystemBarStyle\.dark\(/);
});

// The phone and tablet apps: what the shells declare must match what the app can do (iOS and Android).
const iosConf = JSON.parse(readFileSync('src-tauri/tauri.ios.conf.json', 'utf8')) as { bundle: Record<string, unknown> & { iOS?: { minimumSystemVersion?: string } } };
const androidConf = JSON.parse(readFileSync('src-tauri/tauri.android.conf.json', 'utf8')) as { bundle: Record<string, unknown> };
const iosPlist = readFileSync('src-tauri/gen/apple/kestrel_iOS/Info.plist', 'utf8');
const iosProject = readFileSync('src-tauri/gen/apple/project.yml', 'utf8');
const iosPbx = readFileSync('src-tauri/gen/apple/kestrel.xcodeproj/project.pbxproj', 'utf8');
const iosPodfile = readFileSync('src-tauri/gen/apple/Podfile', 'utf8');

test('the phone apps do not offer "Open with InFlight" for photos until they can take a photo handed to them', () => {
  // The desktop's file associations (tauri.conf.json) would otherwise be written into the iOS Info.plist and the Android
  // manifest by every build; the phone apps have no handler for an opened file (take_opened_files is desktop only), so
  // the app would open and ignore the photo. JSON merge: null removes the desktop list for these platforms.
  for (const [name, conf] of [['iOS', iosConf], ['Android', androidConf]] as const) {
    assert.ok('fileAssociations' in conf.bundle && conf.bundle.fileAssociations === null, `${name} config removes the file associations`);
  }
  assert.doesNotMatch(iosPlist, /CFBundleDocumentTypes/);
  assert.doesNotMatch(manifest, /tauri-file-associations|android\.intent\.action\.(VIEW|SEND)/);
});

test('the iOS app needs iOS 16.4 or later, where the web view has OffscreenCanvas for V3\'s photo workers', () => {
  // V3 measures every photo in workers with OffscreenCanvas and convertToBlob (src/v3/engine/decode.ts, measureWorker.ts),
  // which Safari's web view has only from 16.4: on 16.0 to 16.3 no photo could be read.
  assert.equal(iosConf.bundle.iOS?.minimumSystemVersion, '16.4');
  assert.match(iosProject, /^\s+iOS: 16\.4$/m);
  assert.doesNotMatch(iosPbx, /IPHONEOS_DEPLOYMENT_TARGET = (?!16\.4;)/);
  assert.match(iosPodfile, /platform :ios, '16\.4'/);
});

test('every module the phone and tablet apps build leaves the desktop-only crates alone', () => {
  // lib.rs declared `mod native_models;` for every platform while it used kestrel-vision, a desktop-only dependency, so
  // neither the iOS nor the Android app compiled from 1 Dec 2026 (#2141) and no workflow noticed.
  const desktopOnly = cargoToml.split(/^\[/m)
    .find((part) => part.startsWith('target.\'cfg(not(any(target_os = "android", target_os = "ios")))\'.dependencies]'))!
    .split('\n').map((line) => /^([a-z0-9_-]+) =/.exec(line)?.[1]).filter((name): name is string => Boolean(name))
    .map((name) => name.replace(/-/g, '_'));
  assert.ok(desktopOnly.includes('kestrel_vision') && desktopOnly.includes('keyring'));
  const lib = readFileSync('src-tauri/src/lib.rs', 'utf8').split('\n');
  const builtForPhones: string[] = [];
  lib.forEach((line, at) => {
    const name = /^(?:pub )?mod (\w+);/.exec(line)?.[1];
    if (!name) return;
    let before = at - 1;
    while (before >= 0 && lib[before].trim().startsWith('//')) before -= 1;
    if (/^#\[cfg\((desktop|test|all\(test, desktop\))\)\]/.test(lib[before]?.trim() ?? '')) return;
    builtForPhones.push(name);
  });
  assert.ok(builtForPhones.includes('resource_sample') && !builtForPhones.includes('native_models'), builtForPhones.join(', '));
  for (const name of builtForPhones) {
    const source = readFileSync(`src-tauri/src/${name}.rs`, 'utf8').split('\n');
    source.forEach((line, at) => {
      for (const crate of desktopOnly) {
        if (!new RegExp(`^use ${crate}\\b`).test(line)) continue;
        assert.match(source[at - 1] ?? '', /#\[cfg\(desktop\)\]/, `${name}.rs: \`${line.trim()}\` is built for phones, where ${crate} does not exist`);
      }
    });
    const text = source.join('\n');
    for (const crate of desktopOnly) {
      if (new RegExp(`\\b${crate}::`).test(text)) assert.match(text, /#\[cfg\(desktop\)\]/, `${name}.rs uses ${crate} with nothing kept to the desktop`);
    }
  }
});
