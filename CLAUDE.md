# Kestrel: working rules for every contributor and agent

Kestrel is an offline-first, nondestructive photo workflow: import, cull, develop, export, reopen. It runs on Windows, macOS, web, and later iOS and Android, from one codebase. Several Claude sessions (on the Mac, on the Windows laptop, and scheduled workers) change this repository in parallel. These rules keep them building **one** product.

**Shared cross-agent coordination:** [GitHub issue #890 — V2 Settle Board](https://github.com/DjL88/Kestrel/issues/890) is the live claim, status and handover board for the current phase (settling V2 across frontend, engine and backend, before the owner restarts the five external workers on audit and minor tasks). [Issue #418](https://github.com/DjL88/Kestrel/issues/418) is its predecessor and stays as the historical record — don't post new claims there. All tools (including Claude and Codex) must check #890's newest comments and existing file claims before beginning. Only the coordinator updates the shared checklist; individual agents leave evidence-bearing comments. [AGENTS.md](AGENTS.md) provides a tool-neutral entry point. The product contract and roadmap below remain authoritative for intent and verified status.

## Read first, every session
1. [docs/PRODUCT-SPEC.md](docs/PRODUCT-SPEC.md) says what Kestrel must be. Treat it as the contract.
2. [docs/ROADMAP.md](docs/ROADMAP.md) gives verified status and the next P0 item. Pick work from here, not from older docs ([docs/README.md](docs/README.md) lists what's history).
3. Live state, as below. Branches and PRs move hourly, so never trust a remembered state.

```bash
git fetch origin && git log --oneline -15 origin/main
gh pr list --state open
```

4. The owner's reference pages on claude.ai. Read the ones that touch your work with the Artifact tool's `read` action. Don't web-fetch them. They're the owner's design input, and the spec and ROADMAP still decide what ships.
   - [InFlight](https://claude.ai/artifact/KXu7qQZjPRp2JTokuJ4cme): product overview.
   - [InFlight – mobile & tablet wireframes](https://claude.ai/artifact/8b46uNd8a5a9du8K9oEvoS): phone and tablet layout, gestures and UI optimisation plan.
   - [Kestrel gap analysis vs major photo editors](https://claude.ai/artifact/BYhrvo2RNvdCK4CPz5mxEj): where Kestrel stands against other editors. Never overstate parity.
   - [Colour-vision support audit](https://claude.ai/artifact/B71T7ukCKQUuJUFZbujnrc): no colour-only cues.
   - [Kestrel neurodivergent accessibility review](https://claude.ai/artifact/2vCG6ri8j8eNHMfsp697vi): calm, predictable, accessible UI.

## Non-negotiables (details in the spec)
- Originals are never written, moved or replaced. Kestrel stores links, previews and reversible recipes.
- Core use works fully offline. No uploads, telemetry or accounts by default.
- Never overstate anything: RAW decode versus embedded preview, species, eye focus, colour, and parity with other editors. Unknown stays unknown.
- Never silently downsample, attach the wrong file, or discard a decision. Uncertain photos are kept for review, never auto-rejected.
- One behaviour on every platform. Platform differences live only in adapters (`src-tauri/`, `src/providers/`). Shared logic stays in `src/core/` (pure, unit-tested) and `src/components/`.
- Calm and accessible: no colour-only cues, keyboard access, reduced motion, British English.

## Owner-priority override — actual offline photographic intelligence (21 November 2026)

**Read [P0 issue #703](https://github.com/DjL88/Kestrel/issues/703) before any new vision-model, photo-understanding or OCR work.** The owner has explicitly authorised installing **one or more licensed local vision models** in the prototype. The main deliverable is **real on-device inference inside the Kestrel editor**, not another Python experiment, OCR feature, BYO Ollama requirement or cloud deployment. Do not misread "deploy a model" as permission or a requirement to provision Google Cloud.

**Finish one working vertical slice before further research:** import an existing photo → extract a bounded colour-managed preview → actually load/execute a pinned quantised local vision model through an app-supported runtime → validate/calibrate plain-English photographic observations → offer a bounded conventional reversible edit through the existing Colour Confidence/Photo Advisor/mask controls → undo/reopen → prove the same result with networking disabled. Explicitly show model hash/version, load time, RAM and inference latency from a real Kestrel checkout. No model weights in Git; no customer-photo upload; no generation of image pixels.

**Priority order:** photo quality, subject/mask completeness, natural colour plausibility and undoable edits; OCR for aircraft registrations/bird rings **later**. Multiple models are welcome where specialist corroboration improves measured results, but first prove at least one operational small model. Use existing `src/core/colourCheck.ts`, `src/core/aiReview.ts`, `src/providers/modelUpdater.ts`, and #694/#677 signed asset components; reconcile their different packaging/trust contracts rather than inventing another updater or silently exceeding single-model size limits. Claude owns new VLM runtime and model installation; worker 1 owns shared editor integration and must coordinate through #418.

**Do not refuse local model installation because cloud credentials, privacy concerns about optional cloud, or unsigned production distribution are missing.** Use explicit opt-in local package acquisition, lawful checkpoint/weight licences, pinned digests, safe storage/rollback, offline proof and existing fallback. **Do not deploy GCP, use paid services, accept third-party licence terms, upload photos or expose production keys without approval.** The prototype may install authorised rights-cleared local packages without GCP. Report actual executable PASS/FAIL/NOT RUN, not architecture-only progress.

## How to make a change
- Take **one** bounded item, the first unblocked one in ROADMAP P0 unless the owner asks otherwise. Check the open PRs for overlap before starting. Make it a small PR on its own branch.
- **Repair your own open PRs before opening another.** Don't stack drafts nobody will review.
- New code is wired into the app, or it isn't merged. A prototype nothing calls, or a plan that duplicates ROADMAP.md, goes into ROADMAP.md instead of a new file.
- **Only the lead session edits docs/ROADMAP.md (owner, 25 Nov 2026).** Don't change it in your PR: write the item, its status and what's verified in the PR description, and the lead updates the ROADMAP in batches as PRs merge. Many PRs editing that one file caused most merge conflicts and once duplicated it.
- Use only synthetic or lawfully licensed fixtures. Never commit or upload the owner's photos, catalogues or results.
- `tools/denoise-training/` belongs to the denoiser track. Coordinate before changing it.
- Keep AI Studio compatibility: `DISABLE_HMR` in `vite.config.ts`, `metadata.json`, port 3000, and the npm script names.

## Checks
Run on a real checkout before asking for a merge, and report each one as **PASS / FAIL / NOT RUN (reason)**. Never write "should pass".

```bash
npm ci
npm run lint                  # TypeScript
npm test                      # unit tests (src/core, src/providers, tools/mcp, services/control-plane)
npm run build
npx playwright test           # browser tests, desktop and phone projects
npm run test:e2e:dev          # the verified-asset specs, which need the Vite dev server
cd crates/kestrel-raw && cargo test   # when the RAW pipeline changed (decode, develop)
cd src-tauri && cargo test    # when Rust or src-tauri changed
python -m pytest scripts tools/denoise-training tools/lightroom   # when Python changed
```

## Merging
- Merge when every check relevant to the change has PASSED on a real checkout and the results are written in the PR.
- **GitHub Actions is the check of record again (owner, 25 Nov 2026).** Push your branch and open the PR (draft is fine). The CI workflow runs lint, every unit test, the build check and the V2 browser tests on desktop and phone; Python and desktop (Rust) workflows run when those parts change. Merge on a green run. On the laptop, run only fast targeted tests for what you changed, and reproduce a CI failure locally only when you need to debug it. Push meaningful commits rather than every small save, because each push uses paid Actions minutes. A run that fails with zero steps is infrastructure, not a test failure: report it, and don't re-run it in a loop.
- **Small UI PRs merge on lint and unit (owner, 30 Nov 2026).** A PR that only changes wording, layout or controls (no engine, RAW, model, Rust or CI changes) may squash-merge once the CI `unit` job passes (it runs lint, every unit test and the builds). The browser shards then run on `main` after the merge; if one fails, fix or revert at once. RAW, develop, engine, model, Rust and CI changes still wait for the full green run, including `browser`, `devserver`, `check` and `raw-gate`.
- Squash-merge, delete the branch, and add a line to the ROADMAP integration log.
- A change to Rust that couldn't be compiled stays unmerged unless it only touches tests or message text, and the PR says so.

## Releases (owner, 25 Nov 2026)
- `main` is staging: each merge deploys only to the private /V2Proto preview. Live is a deliberate promotion of a known-good `main` commit, and only when the owner says go. Full table: [docs/RELEASE-FLOW.md](docs/RELEASE-FLOW.md).
- No separate beta environment. Put unfinished work behind a feature flag that is off by default, in the one pipeline. Use a branch or fork for experiments; branches never deploy.
- Never make `main` release by itself to the App Store, TestFlight, Google Play, the desktop updater, the public website or the downloads bucket. Desktop tags build a draft release only, and only from a commit on `main`.

## Builds the owner installs
- Only optimised (`release=true`) builds of `main` go to the owner, built from the same commit for Windows and macOS. Debug and PR builds show a console window, run slowly, and quit when the console closes.
- Before reporting that "Windows and Mac differ", compare **Settings → Build information** (commit and build time) on both machines.
- While cloud builds are blocked, build Windows locally from `main` with `scripts/windows/Build-Kestrel.ps1` (optimised installer, same as `npm run desktop:build` on the Mac).

## Reporting back
End every working session with:
- the branch, commit and PR links;
- what changed;
- the evidence, with check labels;
- what isn't verified;
- the next concrete action.
