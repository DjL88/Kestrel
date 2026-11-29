# Letting friends judge: a design, not a build

**Documentation only. Nothing here exists in the tool.** Today InFlight Swipe is one person's private tool: photos never leave the phone and no network calls are made. This note sets out what would have to be true before a friend's photos or judgements were ever shared with you, so the decision can be made calmly. It is not legal advice; the legal points need a check by someone qualified before anything is built.

There are **two different kinds of sharing**, and they are very different in risk:

| | A. Friends judge **your** photos | B. Friends send **their** photos or judgements |
| --- | --- | --- |
| What moves | Your small previews go to their phone (or they use your link) | Their photos, or only their answers, come to you |
| Their personal data | Their **answers** and a name or ID | Answers, and possibly **photos of them and other people** |
| Risk | Low | Real: UK data protection, consent, faces, children |

Start with A. Do not start B until A has run for a while and there is a clear reason to need friends' own photos.

## A. Friends judge your photos

- **What they see:** the small, metadata-free previews from `export-previews.mjs`, or cards you made. Pick only photos you are happy for that friend to see. People in the frame are the *photographer's* concern: do not include photos of identifiable people or children unless those people know.
- **How they get them:** the safest is not to host anything: send the pack folder directly (AirDrop, a shared album with limited people, a private link that expires). If it is hosted, it is behind the same sign-in as `/V2Proto` (see `docs/V2PROTO-DEPLOY.md`), which today allows only the owner; letting friends in needs a separate, named allow-list, never "anyone with the link".
- **What you store about them:** a name or initials they choose (the *Who is judging?* box) and their answers. Say so on first use. Keep it to that: no email, no device ID, no location, no analytics.
- **Exports:** they press Export and send you the `.jsonl` file. Ingest then reports per person. Consider giving each friend an **anonymous reviewer ID** (`friend-03`) instead of their name from the start; keep the key (who is `friend-03`) in a separate file on your Mac.

## B. Friends' own photos or judgements

### Consent
- **Plain, specific, separate, withdrawable.** A friend is asked, in words they can understand, what is used, for what (training your own models), by whom (you), for how long, and that they can say no or change their mind at any time without penalty. Consent is **per purpose** and recorded (who, when, which wording, which version). Not bundled with anything else.
- **Judgements only** is far simpler than **photos**. If friends only judge your cards, B reduces to A. Prefer that.

### Licence grant (their photos)
Copyright is separate from privacy. If a friend's photo is used for training, they must grant you a licence that says in plain English: what you may do (use it to train InFlight's own models; keep a copy while you do), what you may not (publish it, sell it, pass it to anyone, use it to generate pixels), that they keep ownership, that they confirm they took it and may license it, and how to withdraw. A short signed or clicked statement per batch, kept with the records, is enough to begin with. Never use a photo another person took without their licence.

### UK data protection (UK GDPR and the Data Protection Act 2018)
Points to settle with proper advice before building:
- **Are you a controller?** For friends' personal data you decide the purpose, so yes, even for a hobby-scale tool. The "purely personal or household" exemption is unlikely to cover training a product's models on other people's data. Assume you are a controller.
- **Lawful basis.** Consent is the natural basis (above). Write down the basis.
- **Transparency.** A one-page privacy notice: who you are, what you collect, why, the basis, how long you keep it, where it is stored, who can see it, their rights, and how to complain (the ICO).
- **Minimise.** Collect the least: answers rather than photos; previews rather than originals; no metadata, GPS or device details (the tool already drops these).
- **Retention.** Pick a period (for example, delete raw friend material after the model round that used it, or after 12 months) and write it down.
- **Rights.** Be able to find, give back and delete one person's data on request, within a month. See Deletion below.
- **Breach.** If private material leaked, you may have to tell the ICO within 72 hours and the people affected. Keeping it small and private makes this unlikely and manageable.
- **Children.** Do not take photos of, or judgements from, anyone under 18 without a parent or guardian's clear consent, and prefer not to at all.
- **Special-category data.** A photo can reveal ethnicity, health or religion. Training a model to *identify* people from faces (biometric data) is a different and much higher-risk activity: **InFlight's models must not do it**, and the licence wording should say so.

### Deletion
- Every friend contribution carries their **anonymous ID** and a **batch ID** so it can be found.
- "Delete my data" must remove their photos, their answers, and the rows in any label set that came from them (`by-reviewer/<id>.jsonl`, and their rows in consensus and training sets), then **retrain or at least stop using** models trained on it where practicable, and record that it was done.
- Be honest about the limit: once a model has learned from a photo, you cannot "un-learn" one image from the weights. The sound approach is to keep each training round reproducible (the label sets are files), so a model can be retrained without a removed contribution, and to say this in the notice.
- Backups: say how long a deleted item may remain in a backup, and make sure it does not come back.

### Photos of people
- A friend's photo of **other people** (strangers, family, children) needs the extra care above. Ask the friend to send only photos of wildlife, landscapes, aircraft and objects, or where everyone shown is happy for it.
- Consider an automatic check on your side before training: drop any photo where a face is large in the frame, and tell the friend it was left out. This must be a *filter*, never a way to build face data.

### Anonymous IDs
- Replace names with IDs (`friend-03`) at the point of collection. Keep the key list on your Mac only, outside the repository and outside any shared storage, so a leak of the labels does not reveal who judged what.
- IDs are **pseudonymous, not anonymous**, while you hold the key: data protection law still applies to them.

### Private storage
- Not in the repository, not on a public bucket, not on a public share. On your own Mac (encrypted disk, FileVault) first. If cloud storage is ever used: a private bucket, one project, no public access, uniform access control, access only for you, encryption at rest (the default), a short retention rule, and access logging. No third-party analytics or SDKs on the judging page.
- Keep previews and answers in separate folders so deletion by ID is a simple, checkable operation.

### Moderation
- Photos arriving from outside may contain something unlawful or distressing. If friends' photos are accepted at all: you look at each batch before it is used; a clear way to report and to remove something; a rule that anything unlawful is deleted and, where the law requires, reported (for example to the police or the Internet Watch Foundation for child sexual abuse material). Do not put another person in the position of reviewing it.
- Answers need little moderation, but the *Who is judging?* name box accepts free text: show it only to you, and limit its length (it is already 40 characters).

### Costs
Rough, to be checked against current price lists before relying on any figure:
- **Your time**, which is the real cost: writing and keeping the notice, consent records, licence wording, deletion process; looking at each incoming batch; answering requests.
- **A lawyer's hour or two** to check the notice and licence: a one-off, modest cost, worth paying before B.
- **Storage and bandwidth**: previews are about 150 to 200 KB each, so 2,000 previews is a few hundred megabytes; labels are tiny. At this scale, storage is pennies per month on common cloud storage and free on a Mac. The cost grows only if friends send full-size photos.
- **Hosting**: already covered if it stays inside the private V2Proto path; a separate public-facing service would add a service to keep secure, which is a cost in attention, not just money.
- **Insurance or registration**: check whether you need to **pay the ICO data protection fee** once you are processing others' personal data for something that is not purely personal. This is a fixed small annual amount; confirm the current tier.

## Order of work, if you ever do it
1. Friends judge your previews (A), by direct sending, with the *Who is judging?* name or an anonymous ID. No hosting changes.
2. If more than a handful of people: a named allow-list behind the existing sign-in, never open links.
3. Only then consider friends' own photos (B): notice, consent record, licence wording, deletion process, a lawyer's check, and a first small batch you review by hand.
4. Labels-only sync to your own Firebase, if wanted, is described in [FUTURE-SYNC.md](FUTURE-SYNC.md); it stores no photos, but it does hold names or IDs and answers, so the same notice and deletion points apply.
