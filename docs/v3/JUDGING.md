# Judging V3's automatic edits on your phone

Until now every tuning number for V3's automatic edit has come from synthetic scenes. This loop gets **your** verdicts on **your** photos, on your phone, so the auto edit can be tuned from real judgements. Nothing is uploaded at any step: the pack and the results are ordinary files you move yourself.

## The loop

1. **Edit best in V3.** Add photos, choose, and let Auto edit the picks (`/V2Proto/v3`, or `npm run dev` and `/v3.html`).
2. **Send to Swipe.** On Edit best, under *Judge the edits on your phone*, press **Send to Swipe to judge**. It downloads one file, `inflight-v3-judge-YYYYMMDD-HHMM.json`. It holds, for every pick Auto edited, a before and an after picture (at most 1,024 px, re-encoded so no camera metadata goes along) plus the recipe and the steps Auto took.
   - Only Auto's own edit is sent. A pick you changed by hand (strength or Fine-tune), one left as shot, or one not yet edited is left out, and the page says how many.
   - The same photo with a new recipe (after tuning) is a new card, so Swipe will show it again.
3. **Swipe on the phone.** Move the file to the phone (AirDrop, a cable, or your own cloud folder: your choice). Open Swipe (`/V2Proto/swipe/`), choose **Judge edits**, press the button and pick that **one** file. Each card shows **Before** above **After**. Swipe right for *good edit*, left for *bad edit*, up for *too strong*, down for *too weak*; *Unsure, skip* is a button. Every swipe is also a labelled button with a key. The steps and recipe are saved with each answer but never shown, so they cannot sway you.
4. **Load results.** In Swipe, press **Export** to get `inflight-swipe-….jsonl`. Move it back to the computer and, on V3's Edit best, press **Load Swipe results**.
5. **See what to tune.** A small table shows, for all edits and for each step kind, how many edits were answered and the share of *good*, *bad*, *too strong* and *too weak* (skips are counted on their own and left out of the shares). A photo with several steps counts under each of them.

## Reading the table

| Step kind | Auto steps it covers | What a high share suggests |
| --- | --- | --- |
| Lift | brighten, darken, shadows, highlights, highlight guard | *too strong*: pull back the exposure target; *too weak*: the reverse |
| Contrast | contrast | *too strong*: lower the contrast ceiling |
| Cast fix | warmth | *bad*: the warmth correction is misreading the scene (look at which photos) |
| Subject lift | subject brighten, subject detail | *bad*: the subject mask may have picked the wrong region (check the mask view) |
| Denoise | denoise, background denoise | *too strong*: lower the denoise strength |
| Other | vibrance, or nothing done | shown so no answer is hidden |

Rows overlap, so a bad lift can also lower the denoise row when both steps were taken on the same photos. Compare rows on enough edits (tens, not a handful) before changing a number, and prefer one change per round so the next round shows what it did.

## The rules the import keeps

- **Strict.** The file must start with Swipe's own export header (`inflight-swipe/1`), and every line must be a record Swipe writes. If any line cannot be read, or a V3 edit answer has an unknown verdict or malformed steps, the **whole file is refused** and the page says which line. A tuning decision never rests on half a file.
- Undone answers are dropped and the same record imported twice counts once, as in Swipe itself. If you answered the same card more than once, the latest answer stands.
- Answers from other Swipe modes (cull, crop, mask, colour) are counted and left out, never read as V3 edits. A V3 card is known by `candidate.source = "inflight-v3-auto"`.

## Formats

- The pack is a Swipe cards pack (`inflight-swipe-cards/1`, [tools/swipe/CARDS-FORMAT.md](../../tools/swipe/CARDS-FORMAT.md)) with `task: "edit"` cards and the pictures inside the file under `files`.
- Code: [src/v3/engine/judgePack.ts](../../src/v3/engine/judgePack.ts) (pack, strict import, tally); the button and table are in [src/v3/ui/EditSummary.tsx](../../src/v3/ui/EditSummary.tsx). The unit test reads the pack with Swipe's own parser and makes answers through Swipe's own store and export.

## Not yet

- Results are shown, not kept: load the export again after a reload.
- The table points at what to tune; it does not change Auto by itself. Any change to Auto goes through its own PR with the round's numbers in the description.
