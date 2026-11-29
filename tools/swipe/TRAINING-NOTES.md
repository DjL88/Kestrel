# From swipes to a colour-and-tone preference scorer

Plain English. This is about what the answers can teach a model, how much you need, and what can go wrong.

## What a scorer is

A colour-and-tone preference scorer is a small model that looks at a photo (or a photo and a proposed edit) and says how close it is to what *you* would call natural and good. InFlight can use such a score to choose between edits or to nudge Auto. It never makes pixels. It only judges.

## How each kind of answer becomes training data

All of it comes from the exported records. Every record says exactly what was shown (the parameters of each version, in linear light) so the edit can be reproduced from the original on the Mac.

- **Pick the best (4 versions).** The picked version beats the other three: three *pairs* (winner, loser). "None look right" says all four lose to a better version nobody made: useful as a weak negative, not as a pair. "All fine" says the four are tied: pairs with no preference, useful to teach the model not to fuss over small differences.
- **Compare two.** One pair, or a tie (*both fine*), or two weak negatives (*neither*).
- **Judge one photo.** One version with a label. *Good* and *all fine* are positives; *bad* is a negative. *Too bright, too dark, too warm, too cool, too saturated, too dull, green cast, magenta cast* are negatives that also say **which way to correct**: too bright means the fix is less exposure. Because the exact change that made the version is known, a "too bright" answer on a +0.5 EV variant is evidence about where your line is on that scale. These directional answers are the most valuable for an *adjustment* model, which predicts a correction rather than just a score.
- **Skips** carry no preference. Keep them only to count how often you were unsure of a given kind of change.

A sensible first model is a **pairwise preference scorer**: given two versions of the same photo, predict which you prefer (a Bradley-Terry style objective). It needs no absolute scale, so it copes with your mood on different days better than a "rate 1 to 5" would. Absolute labels (*good*, *bad*) can be added as a second head or used to calibrate where "good enough" sits.

Training pairs are built on the Mac from the original photos matched by `ingest-labels.mjs --photos`. Photos on the phone were already shrunk to 1,024 px; train on versions rendered from the originals at a fixed training size, never on the phone's copies.

## How much is enough

Realistic minimums, as rough guides and not promises:

- **Hundreds (200 to 500 answers):** enough to see whether your answers are consistent at all (the re-shown photos tell you), and to check that simple things like "prefer slightly brighter" show up. Enough for a *calibration of a rule-based scorer*, not for a learned one.
- **A few thousand (2,000 to 5,000 pairs):** enough to fit a small model on top of frozen features (for example colour statistics and a pretrained image embedding) that beats a fixed rule on held-out photos.
- **Many thousands, across many kinds of photo:** needed before a model can be trusted on scenes it has not seen (night, snow, backlit birds, studio). Expect it to be weakest exactly where you have given the fewest answers.

Always keep a **held-out set of photos** the model never trains on (whole photos, not just some of their versions), and report the score on those. A model that gets 90% on photos it saw and 60% on new ones has memorised.

## The dangers, honestly

- **One photographer.** This learns *your* taste, from your photos, on your phone screen. It is a personal preference model, not a measure of what is correct. Do not describe it as "natural colour" in general, and do not ship it to others as if it were. If it is ever used for anyone else, say whose taste it is.
- **Taste drift.** What you like changes with season, mood, what you have been looking at, and what you are editing this month. The consistency score from re-shown photos measures noise in a single week, not drift over months. Keep the date on every answer (it is saved) and, when you retrain, test on your *newest* answers against a model trained on the older ones. If it gets worse, taste has moved or the labels are noisy.
- **Label noise.** Quick swipes on a small bright screen are noisy: tiredness, ambient light, screen brightness and True Tone all change what looks right. A consistency of 80% means about one answer in five would flip on a re-ask; that is a ceiling on any model trained from them. Do not expect the model to beat your own agreement with yourself. Judge on the same screen settings where you can, and treat sessions after a break note differently if they look worse.
- **The phone screen is not a calibrated monitor.** A phone's colour handling (wide gamut, True Tone, night shift, auto brightness) means a "too warm" answer is relative to that screen at that moment. Do not use these answers to claim anything about colour accuracy.
- **What was on offer shapes what you pick.** You only choose among the variants shown. The bounds (about ±0.8 EV, ±30% warmth, 0.6 to 1.4 saturation) mean the model learns your preference *inside that range*. Outside it, it knows nothing. Position bias is reduced by randomising the order and saved so it can be checked: if the left-hand side wins far more than half the time in Compare, that is bias, not taste.
- **Tiny subjects and big scenes.** A rule that works on landscapes can ruin a small bird against sky. Include the kinds of photo you will edit, and look at per-kind results, not just the average.
- **Do not over-read small numbers.** With a few hundred answers, differences of a few percentage points between conditions are noise. The ingest report prints counts so this stays visible.

## Suggested path

1. Do a few sessions in each mode; export; run ingest. Read the consistency number first.
2. If consistency is poor (under about 70%), fix the *process* (screen brightness, time of day, shorter sessions) before collecting more.
3. At a few hundred answers, calibrate a simple rule-based scorer and compare it with your picks on held-out photos.
4. At a few thousand pairs, try a small learned scorer on frozen features. Report held-out accuracy against that simple rule, not against chance.
5. Only then consider wiring a score into InFlight, behind a switch that is off by default, shown as "matches your usual taste", never as "correct".
