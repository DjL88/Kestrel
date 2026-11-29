# Mask mode (v2): import format, design only

Nothing here is built. It describes how masks made on the Mac could be brought to the phone to be judged with the same swipe flow, without any server and without photos leaving the phone.

## Idea

Mask mode shows a photo with a candidate mask drawn over it (an outline plus a soft tint, never colour alone) and asks one question. The masks come from the Mac as a **pack**: a folder (or a zip) that the person picks with the same file picker as photos.

## Pack layout

```
masks-<date>/
  pack.json
  <itemId>.jpg            the working image, at most 1,024 px long edge, metadata stripped
  <itemId>.<maskId>.png   one 8-bit greyscale PNG per candidate mask, same pixel size as the image
```

`pack.json`:

```json
{
  "format": "inflight-swipe-masks/1",
  "created": "2026-11-29T10:00:00Z",
  "items": [
    {
      "itemId": "i_4f9c0a1b22d3e4f5",
      "image": "i_4f9c0a1b22d3e4f5.jpg",
      "hash": "<sha-256 of the 256 px thumbnail pixels, as the app computes it>",
      "srcHash": "<sha-256 of the original file, if known>",
      "width": 4000, "height": 3000,
      "masks": [
        { "maskId": "m1", "file": "i_4f9c0a1b22d3e4f5.m1.png", "source": "matte-v3", "kind": "subject" },
        { "maskId": "m2", "file": "i_4f9c0a1b22d3e4f5.m2.png", "source": "shipped", "kind": "subject" }
      ]
    }
  ]
}
```

Rules: masks are alpha (0 to 255) at the image's size; `source` is a free label for the producer and is **hidden from the person** (blind comparison, sides randomised); `itemId` follows the existing rule (`i_` plus the first 16 hex characters of the original file's SHA-256) when `srcHash` is known, otherwise any stable string. Photos in a pack are already small and stripped, so nothing sensitive travels.

## Questions and verdicts (same record shape as v1)

| Question | Verdicts |
| --- | --- |
| One mask: is it good? | `good`, `bad`, `too_big`, `too_small`, `edge_rough`, `missed_part`, `all_fine`, `skip` |
| Two masks side by side (blind) | `pick` (with `picked` = the `maskId`), `both_fine`, `neither`, `skip` |

The record gains `"mode": "mask"` and `"masks": [{ "pos": 0, "maskId": "m1", "source": "matte-v3" }]` in place of `variants`. Everything else (hash, size, time spent, session, undo, re-show for consistency, export, ingest) is unchanged. `ingest-labels.mjs` would add a table of win rates per `source`.

## Not decided

Painting a fix on the phone (the owner already has a Mac-side fixer for that), and whether a pack may be zipped (a zip needs a reader; v1 has no libraries, so a folder pick, or a single JSON with base64 PNGs, is the first version).
