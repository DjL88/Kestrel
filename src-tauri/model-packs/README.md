# Model packs carried by the desktop installer

The desktop build (`scripts/desktop-packs.mjs`, run by `npm run desktop:build` and CI) copies each optional model pack
it carries (`models/desktop-packs.json`, checked by size and SHA-256) into this folder, with each pack's licence and
notice files (`notices` in that list: for example `Apache-2.0.txt`, `MIT-bioclip.txt`, `sam2.txt`) and
`THIRD-PARTY-MODELS.md`, so the licence texts travel with the weights. `src-tauri/tauri.conf.json` `bundle.resources`
maps `model-packs/*` to `models/` in the installer, and the app reads the packs from there
(`src/providers/packResources.ts`, read-only scope in `src-tauri/capabilities/desktop.json`).

Nothing here is in git except this file, which keeps the folder (and so the resources pattern) valid on a fresh checkout.
It is installed beside the packs as `models/README.md`.
