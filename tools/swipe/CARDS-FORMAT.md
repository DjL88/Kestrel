# Cards pack: cull, crop, mask and edit cards

A **pack** is a folder you pick on the phone with the same file picker as photos: `cards.json` plus every picture it names (and any mask PNGs). Pick them **all together**. Nothing is uploaded; names are used only to match a card to its picture and are never saved.

Try it with no real photos: `node tools/swipe/demo/make-demo-pack.mjs ~/code/kestrel-test-photos/swipe/demo-pack` makes 8 synthetic pictures and 24 cards.

## cards.json (`inflight-swipe-cards/1`)

```json
{
  "format": "inflight-swipe-cards/1",
  "round": 0,
  "items": [
    { "item_id": "p1", "image": "p1.jpg", "task": "crop", "candidate_id": "c1",
      "candidate": { "kind": "box", "box": [0.10, 0.20, 0.50, 0.60], "source": "crop-v2" } },
    { "item_id": "p1", "image": "p1.jpg", "task": "mask", "candidate_id": "m1",
      "candidate": { "kind": "polygon", "polygons": [[[0.2, 0.2], [0.8, 0.2], [0.5, 0.8]]], "source": "matte-v3" } },
    { "item_id": "p1", "image": "p1.jpg", "task": "mask", "candidate_id": "m2",
      "candidate": { "kind": "alpha", "file": "p1.m2.png", "source": "shipped" } }
  ]
}
```

- **Coordinates are normalised**: 0 to 1 across the **upright** picture (after EXIF rotation), origin top left. A crop `box` is `[x, y, width, height]` and must stay inside the picture.
- **Mask as polygon**: one or more rings of at least 3 points, even-odd fill.
- **Mask as alpha PNG**: `file` is a bare file name (no folders) in the same pick. If the PNG has any transparency its alpha is the mask, otherwise its grey level (white = subject). Any size: it is stretched to the picture.
- `candidate.source` is a free label for the producer. It is **saved with the answer but never shown** (blind judging).
- A picture may have several candidates: give each its own `candidate_id`. A card is identified by `task + item_id + candidate_id`, and finished cards are skipped when the pack is picked again.
- Optional per item: `round` (integer, also allowed at the top), `model_score` and `uncertainty` (0 to 1), `holdout` (true for the never-trained hold-out set). They are saved with the answer and drive the order; see [LEARNING-LOOP.md](LEARNING-LOOP.md).
- **Edit card** (`task: "edit"`): `image` is the edited picture and `candidate` is `{ "kind": "before_after", "before": "p1.before.jpg", "steps": [{ "key": "didLift", "value": 0.4 }], "recipe": { ... } }`. `before` is a bare file name in the same pick. `steps` and `recipe` (at most 100,000 characters as JSON) are saved with the answer but never shown. (InFlight V3's "Send to Swipe to judge" button, which made these packs, was removed in November 2026 because it was not a cloud integration.)
- **One-file packs**: an optional top-level `files` maps a bare file name to a `data:image/jpeg|png|webp;base64,...` URL, so the manifest can carry its own pictures and you pick just that one file. A picked file of the same name wins. Anything else in `files` (a path, a web address) is refused and counted, never fetched.
- Bad items are skipped and counted, not fatal. The pictures should already be small (at most 1,024 px) and free of metadata; the app shrinks anything bigger.

## The cards

| Task | Shown | Verdicts (swipe: right, left, up, down, then buttons only) |
| --- | --- | --- |
| `cull` | the photo alone (a `candidate` is optional) | keep, reject, maybe; unsure. Tick any reasons first: blurry, bad exposure, subject too small, eyes closed, bad composition, duplicate, other (keys 1 to 7) |
| `crop` | the photo with the proposed crop as a **double dashed outline** (dark and light dashes, outside dimmed), and the cropped result below | good, bad, too tight, too loose; cuts the subject; unsure |
| `mask` | the photo with the subject outlined by a **double stroke** (dark outer, light inner) and a faint tint | good, wrong thing, close, missed; unsure |
| `edit` | the photo **before** (top) and **after** the automatic edit (below), each with a caption | good edit, bad edit, too strong, too weak; unsure |

Every swipe is also a labelled button, and keys are printed on the buttons.

## The one record schema

Every answer, whatever the task, has these fields (the older camelCase names stay beside them so earlier exports still read):

`task` (`cull|crop|mask|edit|colour`), `item_id`, `photo_hash` (SHA-256 of the 256 px thumbnail's pixels), `candidate` (the box, polygon, file name or the variants shown), `verdict`, `tags`, `ms`, `reviewer`, `round`, `session`, `app_version`.

Old records read as: Pick and Compare answers are `edit`, Judge answers are `colour`.
