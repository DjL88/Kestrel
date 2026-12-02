# InFlight V3: release checklist and evidence

Updated 2 December 2026, after the independent V3 audit. This is the acceptance checklist, not a second task board. Work, claims and live outcomes belong in [the V3 stabilisation issue #2321](https://github.com/DjL88/Kestrel/issues/2321) and [coordination #890](https://github.com/DjL88/Kestrel/issues/890). [Release flow](../RELEASE-FLOW.md) still governs approvals and publication.

## Current architecture in brief

- Original RAW files are read-only. Choose uses a small preview; Edit uses a display-sized working copy with a bounded shortfall allowed for a fast half-size develop. At 100%, visible detail comes from the sensor when supported; effects that need context can require a full-frame fallback. Export must not use the half-size preview as the RAW master. See [RAW source](../../src/v3/engine/rawSource.ts), [region detail](../../src/v3/engine/regionDetail.ts) and [full export](../../src/v3/engine/export.ts).
- Foreground editing and background work have separate lanes, with memory/threads limiting concurrent heavy jobs. The scheduling budget is measured, not a promise of a fixed allocation on a 16-core machine. See [engine](../../src/v3/engine/engine.ts), [scheduler](../../src/v3/engine/scheduler.ts) and [develop service](../../src/v3/engine/developService.ts).
- Conventional culling and editing have a fallback when model packs are absent or refused. The [pipeline licence gate](../../src/v3/engine/pipelineGate.ts) allows registered GREEN or AMBER models in development, and refuses RED, unlisted and owner-disabled models. A runtime allow-list is **not** commercial redistribution approval. No generative scene editing. Cloud processing is optional and never needed to prove the offline path.
- The [original architecture document](ARCHITECTURE.md) is historical. Its original prohibition on all learned models and simple pipeline are not current implementation facts.

## Known evidence and limits

| Snapshot | Verified | Not established |
| --- | --- | --- |
| Main `9955bd0a95ee51631bed26721460e49786d4edd0` | Audit recorded eight passing CI jobs | A current installer or device acceptance |
| Local integration of #2322–#2326 on that main (tree `b702f4082f5628d928ae47bd3287e291e80ca464`) | 374 V3 engine tests, lint, production web build, seven targeted browser checks; CC0 Nikon Z8 browser run reached exact sensor detail in 130.7 s cold and 0.692 s cached | Installed Windows performance, Lightroom quality parity, or a promotion candidate |
| Earlier desktop/mobile artifacts | Some build jobs succeeded, including a Windows installer on an older SHA | Proof of install, real saves or coverage of subsequent changes |

This snapshot is not live CI status. Before each integration run record every proposed PR's exact head and required checks; resolve or exclude red, absent and superseded checks. Recent effects and mask polish can be reviewed separately. For creative effects, review #2328 → #2330 → #2331 in dependency order; #2329 is separate.

## Public-release checks

For the **same full source SHA**, record OS/device and artifact build ID, fixture/version, expected result, observed result and a link to private evidence. Use PASS, FAIL or NOT RUN. A browser, simulation, synthetic pixel test or older binary cannot stand in for installed-device evidence.

| Gate | Evidence to record |
| --- | --- |
| CI and installed packages | Lint, units, production build and desktop/phone browser suites; installed Windows and macOS launches, offline edits, and real local saves. Before any Android or iOS distribution, separately record physical-device installation and the corresponding workflow; a compile job is not that proof. |
| `nativeScaleRecovery` | Run the [desktop benchmark](../../scripts/bench-desktop.mjs) on an installed exact-SHA build with a disposable 500-photo journey and 2,000-photo stress run. Record active processing counts, peak memory, first usable preview, slider latency, stalls and bounded Pause/Resume/Stop/Retry. Disconnect and relink a source; exercise interruption, write failure and process restart without losing completed edits or resurrecting explicitly stopped work. |
| `nativeRawFidelity` | Use rights-cleared Nikon lossless and HE/HE* files. Record cold and cached first exact viewport, stage timings and sensor provenance. Compare matched Fit, 100% and full-size JPEG/16-bit TIFF crops. For comparisons with another editor hold crop, size, profile, exposure, NR and sharpening equal; inspect high-ISO feathers/fur, highlights and natural colour. Do not treat the browser's 130.7 s as a Windows baseline. |
| Workflow and originals | Import → Choose → Auto/manual edits → Mask/Heal with Undo → Export → reopen; exercise same-name assets, unavailable storage, output name collisions, genuine save receipts and expected dimensions/profiles/metadata. Include a representative mixed shoot, useful offline fallbacks, truthful unknown labels, camera stars and keeper diversity. Record [before/after SHA-256 integrity](../UAT-ORIGINAL-INTEGRITY.md) with disposable copies; keep the sensitive manifests local. |
| `accessibilityUat` | Installed desktop keyboard/screen-reader path from Choose through saving and reporting an error; touch and readable text for any mobile surface promoted. Check narrow windows, active masks/filters, translations, and that colour alone never conveys state. Record tested platform, locale and any exceptions rather than inferring coverage. |
| `modelRedistribution` | Inventory exact model artifacts and digests in each candidate installer, including packs offered for distribution. Record a documented, authorised commercial redistribution decision for every included item, or evidence that unresolved items are excluded and the classical fallback works. AMBER alone is not sign-off. Do not infer approval from a registry verdict or successful runtime. |
| Privacy and charging | Prove consent, local no-upload fallback, entitlement and cloud credits/refunds on authorised test accounts before charging. No private-photo upload, live deployment or spend as part of this checklist. |

Example local checks, from the repo root:

```sh
node scripts/fetch-raw-samples.mjs --raw-gate
npm run bench:desktop -- --import 500,2000 --save 8
node scripts/release-evidence-gate.mjs /path/to/release-evidence.json
```

The evidence checker expects `releaseSha`, empty `releaseBlockers` and `unresolvedHoldPrs` lists, and one entry in `checks` for each of its required gates. Each entry must have status PASS, the matching `releaseSha` and distinct relative evidence-file paths with SHA-256 digests. Run it from a clean checkout of that exact SHA. It validates presence, binding and file integrity, **not** the truth or legal sufficiency of the evidence; it neither runs UAT nor publishes anything. Record gaps instead of filling them with placeholder PASS logs.
