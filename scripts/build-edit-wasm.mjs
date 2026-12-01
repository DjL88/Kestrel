#!/usr/bin/env node
// Builds Kestrel's edit stage (crates/kestrel-edit: lens, fringe, heal, own denoise, colour and luminance noise) as
// WebAssembly for the web app and copies it to src/assets/wasm/kestrel_edit.wasm. Same pattern as build-raw-wasm.mjs:
// wasm32-wasip1 (rustup target add wasm32-wasip1), WebAssembly SIMD (simd128), one thread per instance. Off by default in
// the app (flag 'rust-stage', src/providers/editStage.ts); nothing calls it until then.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const manifest = 'crates/kestrel-edit-wasm/Cargo.toml';
execFileSync('cargo', ['build', '--release', '--target', 'wasm32-wasip1', '--manifest-path', manifest], {
  stdio: 'inherit',
  env: { ...process.env, RUSTFLAGS: [process.env.RUSTFLAGS, '-C target-feature=+simd128'].filter(Boolean).join(' ') },
});
const built = 'crates/kestrel-edit-wasm/target/wasm32-wasip1/release/kestrel_edit_wasm.wasm';
mkdirSync('src/assets/wasm', { recursive: true });
copyFileSync(built, 'src/assets/wasm/kestrel_edit.wasm');
const bytes = readFileSync('src/assets/wasm/kestrel_edit.wasm');
console.log(`src/assets/wasm/kestrel_edit.wasm: ${bytes.length} bytes, SHA-256 ${createHash('sha256').update(bytes).digest('hex')}`);
