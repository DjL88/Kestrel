# Optional sync to your own Firebase: how it could be added later

**Documentation only. There is no sync code in this tool, and v1 makes no network calls.** If it is ever built, these are the rules.

## Goals and limits

- Sync **labels only**: the same JSONL records the app already writes. **Never images**, thumbnails, thumbnail pixels, or file names. The content hashes in a record are one-way and are all the Mac needs to match a photo.
- **Off by default**, switched on by a deliberate button ("Back up answers to my own Firebase") and visible while on. The offline-only build stays the default and must keep working with sync absent.
- Only the owner's **own** Firebase project, with the owner's own sign-in. No shared project, no analytics SDK, no third-party scripts.
- The phone's local log stays the source of truth. Sync is a copy, not a different store.

## Shape

- Firestore, one document per record: `users/{uid}/swipeRecords/{record id}`. The record id is already unique and random, so sync is **idempotent**: writing the same record twice changes nothing, and two phones can never overwrite each other's answers.
- Undo records sync the same way (they are records too). Nothing is ever deleted from the cloud by the app.
- Security rules: a signed-in user may create and read only their own `swipeRecords`; no updates, no deletes; the document must match the record schema (known fields, size limit). No public reads.
- A small `users/{uid}/swipeDevices/{session id}` heartbeat is not needed; the session id inside each record is enough.

## How the phone would sync

1. Keep a local marker: the number of log entries already uploaded. Records are appended in order, so "everything after the marker" is the work.
2. When online and switched on, upload in small batches (a Firestore batched write of up to 500 documents), then advance the marker only after the batch is acknowledged. A failure leaves the marker where it was; the next try repeats the batch harmlessly.
3. Never block a card on sync. Sync runs in the background and is allowed to fall behind.
4. Show plain status ("212 saved here, 212 backed up"), no badges that scold.

## How the Mac would read it

A separate small script (not the browser app) pulls `swipeRecords` with a service account that lives only on the Mac, writes them as a `.jsonl` into the same folder, and `ingest-labels.mjs` merges them with any file exports. Records already seen are removed by id, so file exports and cloud copies never double-count.

## What this adds, and what it costs

- Adds: answers survive a lost phone or Safari clearing storage; no need to remember to export.
- Costs: a Firebase project, rules to maintain, a sign-in flow, a script that bundles the Firebase SDK (the first dependency this tool would have) and the first network traffic it would make. Because of that, it should be a **separate build or separate page** (`sync.html` loading `sync.js`), so the main page keeps its "no network" guarantee and the existing test that checks for network calls stays true for it.
- The service worker would need to leave Firebase hosts alone (it already ignores other origins).

## Before building it

Decide: which Firebase project; whether the privacy line "answers, never photos" is acceptable to you for the *answers* themselves (they hold dates and image hashes); how to rotate or delete everything; and who may ever read it. Until then, Export and the Mac folder are the whole story.
