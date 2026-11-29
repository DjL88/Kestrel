# The learning loop

You judge on the phone. The Mac trains a small model on your judgements. The model proposes the next cards. You judge those, and each round the model should agree with you a little more. This file is the plan and the rules that keep it honest. It is about **your own models and your own judgements**: nothing here uses another company's model, and nothing is uploaded.

## One round

1. **Mac, make cards.** A script (not part of this tool) writes `cards.json` plus pictures for the task: for each candidate it adds `model_score` (0 to 1, the model's chance the answer is good or keep), `uncertainty` (0 to 1, how unsure it is), `round` (which training round made it), and `holdout: true` for the hold-out cards. See [CARDS-FORMAT.md](CARDS-FORMAT.md).
2. **Phone, judge.** Pick the task (cull, crop, cut-outs), choose `cards.json` with its pictures. The most uncertain cards come first. A ten-minute option stops by itself.
3. **Phone, export.** Press Export, send the `.jsonl` to the Mac (AirDrop or Files) into `~/code/kestrel-test-photos/swipe/`.
4. **Mac, ingest.** `node tools/swipe/ingest-labels.mjs ~/code/kestrel-test-photos/swipe --owner <your name>` writes the label sets and prints the progress line below.
5. **Mac, train** on `ingested/labels/` (never on `holdout.jsonl`), then go back to step 1.

## What decides the order

- **Uncertainty first.** Cards with the highest `uncertainty` come first: an answer there teaches the most. Without any model numbers the manifest's own order is kept.
- **20% random exploration.** About one slot in five is a random card from the whole pack, including cards the model is sure about. This stops the loop from only ever asking about what it already finds hard, and is how a confidently wrong model gets caught.
- **A never-trained hold-out set.** Cards marked `holdout: true` are spread evenly through every session, are never ranked, are never skipped, and are written to `labels/holdout.jsonl`, **separate from every training set**. They exist only to measure. Choose them once, at random, and never move a card in or out. A model that has seen a hold-out card has spoiled it.
- **Skip agreed.** The *Skip cards the model is already sure about* tick leaves out cards with `uncertainty` of 0.15 or less, so a session is spent where it helps. The random exploration share and the hold-out cards still include some of them, so it cannot hide a model that is confidently wrong. Use it once the model agrees with you most of the time.
- About 5% of cards come back later, silently, to measure how consistent *you* are. Treat your own consistency as the ceiling for the model.

## Who judged

Every answer carries `reviewer` (the name typed under *Who is judging?*), `round` and `session`. Ingest reports, per person: answers, skips and minutes; per pair of people: shared cards, agreement and **Cohen's kappa** (agreement beyond chance; 0 is chance, 1 is perfect; below about 0.4 means the question is unclear or the cards are hard, not that someone is wrong); and a list of **disagreements** (`disagreements.jsonl`) to look at together. Kappa on fewer than 20 shared cards is flagged as too few to trust.

Three label sets are written to `ingested/labels/`, and you choose which to train on:

| File | What | Use it when |
| --- | --- | --- |
| `owner-only.jsonl` | Only the person named with `--owner` | You want a model of **your** taste |
| `consensus.jsonl` | Cards with two or more reviewers where more than half agree | You want what the group agrees on |
| `by-reviewer/<name>.jsonl` | Each person separately | You want a model per person, or to compare them |

A card where reviewers tie is listed as unresolved and left out of `consensus`. A person who changes their mind counts once, by their latest answer. Skips are not answers. Nothing from a hold-out card ever enters these three.

## The weekly line

Ingest prints, for each task with held-out answers, a plain line like:

> The cull model now agrees with you on 81% of 120 held-out photos (the round before: 76% of 110).

How it is worked out: for held-out cards where you said keep or reject (or good against the other crop and mask verdicts), the model "agrees" when its `model_score` is 0.5 or more for what you called good, and below 0.5 for what you called not good. *Maybe* and *skip* are left out. It compares the latest round with the one before. With fewer than 20 held-out answers it says so: **too few to rely on yet**. It does not say "improving" from noise.

## What this does not do (yet)

- It does not train anything. The Mac-side trainer is a separate piece of work.
- Edit and colour cards still show variants made in the browser (Pick, Judge, Compare); manifest-supplied edit variants are not built.
- Agreement with one person's answers is not the same as being right. It measures that the model has learnt your taste, which is the point, and says nothing about anyone else's.
