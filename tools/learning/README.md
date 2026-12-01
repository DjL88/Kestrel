# Auto edit learning: fine-tune proposals

`proposeAutoDefaults.ts` turns edit-learning records into a **proposal** of default adjustments for Auto, per camera
model and per subject kind. It never changes Auto. A person reads the proposal and decides what, if anything, goes into
`src/core` (for example the camera-aware defaults Auto starts from), in a normal reviewed PR.

```bash
# A device's "Save my edit history" file (Settings › Learning from your edits):
npx tsx tools/learning/proposeAutoDefaults.ts inflight-edit-history.json --out proposal.json

# A Firestore export of learning_signals (only once the owner has approved the sink; see
# services/control-plane/README.md › Auto-edit learning runbook), one JSON document per line:
npx tsx tools/learning/proposeAutoDefaults.ts learning_signals.ndjson --out proposal.json
```

Rules (see the file's header): rejected edits teach nothing; each person counts once per group (their own median
correction, then the median across people), so nobody's habit becomes everyone's default; at least 30 records from at
least 3 people per group; values shrunk toward 0 with few people and clamped to the on-device tuning limits
(`BIAS_LIMITS` in `src/core/editLearning.ts`). Each slider reports the proposed value, the median across people, the
middle half of the corrections and the share of people who agree. Confidence is `high` (30+ people, 300+ records, 75%+
agreeing), `medium` (10+ people, 100+ records), `low`, or `not enough`.

Inputs and proposals hold numbers and fixed words only. Do not commit real exports or proposals made from them: they
belong to the people who shared them. Tests use the synthetic fixture in `tests/fixtures/edit-learning/`.
