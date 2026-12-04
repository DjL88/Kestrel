# Differentiators pipeline (Dec 2026)

Positioning: the fastest, most honest culling and editing for action photographers. Fully offline, no genAI, calm UI.
Rule for every item: **no new permanent UI**. Prefer an existing panel, a hover or a Settings toggle off by default.
One bounded PR per item; claim on #890 first; ROADMAP stays with the lead. Speed and parity items: `V3-AGENT-PROMPT` lanes.

| # | Item | Lane | Clutter rule |
|---|------|------|--------------|
| X1 | Missed-shot rule: a still-kind frame (plant, scene) among moving-subject frames of a scene ranks as empty, never Best, never rejected | cull | none added (**done in this PR**) |
| X2 | Cull-first speed: prefetch the next 20 frames, preemptible jobs, the frame on screen always first | engine | none |
| X3 | Performance budgets in CI: time to preview, time to full detail, export throughput | CI | none |
| X4 | Golden-image set: preview equals export; RAW highlights never regress | CI | none |
| X5 | Evidence badges: "RAW decoded" vs "preview", "measured" vs "estimated" | V3 info | inside the existing info popover |
| X6 | Clipping truth overlay: recovered / rebuilt / lost highlights | GPU | one key (J) on the existing clipping toggle |
| X7 | Edit receipt: readable recipe, "no generated pixels", optional sidecar on export | export | one checkbox in Export → Metadata |
| X8 | Burst stacks: collapse near-identical frames, sharpest on top | cull | uses the existing group view |
| X9 | Genre modes (aviation, birds, motorsport): cull and crop tuning | cull | one optional choice at import, default Auto |
| X10 | Explain the edit: Photo Advisor gives the reason and one undoable step | advisor | text in the existing card |
| X11 | Local taste learning from keep/reject and slider habits, on device | core | Settings toggle |
| X12 | Focus mode and calm layout audit | UI | removes, never adds |

Mixed shoots: X1 and X9 act only inside a scene (similar consecutive frames), so a deliberate plant or landscape scene in
a bird shoot keeps its own Best.
