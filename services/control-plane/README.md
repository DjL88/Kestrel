# InFlight control plane

One small, optional service for the parts of InFlight that need a server: licence activation with offline grants, a managed AI gateway (provider keys stay here), and a signed registry for models and desktop release notices. **InFlight works fully offline without it.** Nothing here receives originals, catalogues or EXIF.

It is one Node process with one route table (`src/app.ts`). Zod schemas validate every request, and the same schemas generate `/openapi.json`. There are no microservices. The shared contract lives in `src/core/` and is used by the server and the app alike:

| Shared module | Used by the server for | Used by the app for |
| --- | --- | --- |
| `signedEnvelope.ts` | Ed25519-signing grants and manifests over canonical JSON | Verifying them against **pinned** keys (WebCrypto) |
| `entitlementGrant.ts` | Building the offline grant | Mapping a verified grant into `commercialAccess.ts` capabilities, offline |
| `dataUpdateManifest.ts` + `modelDelivery.ts` | Refusing assets the client would refuse (`..`, absolute paths) | Verifying a download's size and SHA-256 before an atomic swap; keeping the old file on mismatch |
| `licence.ts` | Verifying `KESTREL1` keys at activation | Verifying the same keys offline |
| `onlineHelper.ts`, `gemini.ts`, `recipeProposal.ts` | Building upstream requests; validating and clamping upstream output | Validating the server's answer again before use |
| `jpegInspect.ts` | Refusing images over 512 KB or 1024 px, or with EXIF/XMP | Never sending such an image |

## Run it on Windows (no Docker, no database install)

```powershell
npm ci
$env:KCP_DEV_MODE = "1"; $env:KCP_DEV_ADMIN_EMAIL = "admin@example.test"; $env:KCP_DEV_ADMIN_PASSWORD = "change-me-local-only"
npm run control-plane
```

Development mode uses an in-memory SQLite database (built into Node 22.13+ as `node:sqlite`) and throwaway keys. It prints the public key the client should pin. Without `KCP_GEMINI_API_KEY`, the `/v1/ai/*` routes answer `AI_NOT_CONFIGURED`.

Tests (they also run in the root `npm test`):

```powershell
npm --prefix services/control-plane test
npm --prefix services/control-plane run lint
```

Every route scenario runs twice: on SQLite (`api.test.ts`, `security.test.ts`) and on Firestore (`*.firestore.test.ts`). `store.test.ts` checks the storage contract on both. Without an emulator, "Firestore" means the in-memory fake in `test/memoryFirestore.ts`. It refuses what real Firestore refuses: reads after writes in a transaction, `undefined` values, `create` over an existing document, and queries that need a composite index. To run the same tests against the real Firestore emulator (needs Java 11 or later; downloads the Firebase CLI and the emulator once):

```powershell
npm --prefix services/control-plane install
npm --prefix services/control-plane run test:emulator
```

## Buying Pro with Paddle (merchant of record)

Paddle Billing sells Pro. Paddle is the merchant of record: it sells to the buyer, asks for their country, charges and pays the right sales tax or VAT anywhere, sends the receipt, and pays InFlight the rest. So the server never quotes tax, there is no EU/OSS switch and no location check.

**Settings** (secrets from Secret Manager through Cloud Run, `infra/gcp/phase5-paddle.tf`; never in Git): `KCP_PADDLE_API_KEY`, `KCP_PADDLE_WEBHOOK_SECRET`, `KCP_PADDLE_CLIENT_TOKEN`, plus plain `KCP_PADDLE_ENVIRONMENT` (`sandbox`, the default, or `production`) and the Pro subscription prices `KCP_PADDLE_MONTHLY_PRICE_ID` `KCP_PADDLE_ANNUAL_PRICE_ID` and, for Pro Plus (£9.99 a month, 5,000 cloud photos a month; Pro has 500 and Basic none, owner 28 Nov 2026), `KCP_PADDLE_PLUS_PRICE_ID` and, for the £99.99 yearly Pro Plus, `KCP_PADDLE_PLUS_ANNUAL_PRICE_ID` (`pri_...`, each off until set; the sandbox IDs are listed in `src/commerce/sandboxPriceIds.ts` and the server refuses to start in production with one of them; the live IDs come from the owner's private tfvars; the cloud limits are `KCP_CLOUD_JOBS_PER_PERIOD` 500, `KCP_CLOUD_PLUS_JOBS_PER_PERIOD` 5000 and `KCP_CLOUD_BASIC_JOBS_PER_PERIOD` 0; a Pro Plus subscriber changes plan from Paddle's own portal, which is not wired or verified here; Pro is sold only as a subscription since 26 Nov 2026, and `KCP_PADDLE_PRO_PRICE_ID`, the retired one-off price, is no longer read). Checkout needs Firestore, the API key, at least one subscription price and the site address (`KCP_PUBLIC_SITE_URL`, else the Hosting origin from `KCP_ALLOWED_ORIGINS`).

**Flow.** `POST /v1/me/checkout/pro` (signed in, body `{}`; an older app's `country` is accepted and ignored) creates a Paddle transaction for the configured price with `custom_data` `{reference, accountId, product: "pro", majorVersion}`, writes `paddle_pro_orders/{transactionId}`, and returns `{checkoutId, url}`, where `url` is `<site>/pro-checkout?_ptxn=<transactionId>`. That page (`site/pro-checkout.html`) fetches `GET /v1/billing/paddle/config` (environment and client token) and Paddle.js opens the overlay checkout; Paddle returns the buyer to `/pro-complete`. The app polls `GET /v1/me/checkout/pro/{transactionId}` → `{"status":"pending"|"paid"}`. On `paid`, `POST /v1/me/activate` returns the signed Pro grant. An account with paid Pro gets `ALREADY_PRO`. In production it is **off** until an admin switches **Pro checkout (Paddle)** on in `/admin` → Switches; switching off stops new checkouts only.

**Fulfilment.** `POST /v1/billing/paddle` takes Paddle notifications. It checks `Paddle-Signature` (HMAC-SHA256 of `ts:body` with the destination's secret key, five-minute window) before reading anything, then for `transaction.*` events fetches the transaction back from Paddle and matches it to the stored order: reference, account, price, quantity one, not a subscription. Only `completed` grants Pro. The ledger records the sale as `merchant-of-record` to Paddle for Paddle's payout earnings (our turnover), with the buyer's country, currency, total and tax kept alongside. Each status poll runs the same settlement, so a late or lost notification still settles; repeats never create a second sale or licence. A failed check answers 503 so Paddle retries.

**One entitlement, any store.** `purchaseEntitlement` takes `store: 'paddle' | 'apple' | 'google'`, and the reference starts with the store's name (`paddle_...`), so Pro bought through any store is one account-wide licence that unlocks every signed-in device. Only Paddle is built; Apple and Google in-app purchase come with the phone apps.

**Later.** Subscriptions (Cloud, Teams) get their own handler on `subscription.*` events, which are acknowledged and ignored for now. Refunds and chargebacks (Paddle adjustments) are not acted on yet: an admin revokes the licence by hand.


## Storage

Route handlers only use the `Store` interface in `src/store.ts`. Each operation that must be atomic (AI allowance, device slots, single-use refresh tokens, idempotent billing events, model promotion) is one method, so each store makes it atomic in its own way. The rules both share (when a licence is usable, what a billing event does, how an extension is counted) are pure functions in the same file.

| `KCP_STORE` | Where | Used for |
| --- | --- | --- |
| `sqlite` (default) | `node:sqlite` at `KCP_DATABASE_PATH` (or `:memory:`) | Local development and tests. Nothing to install. |
| `firestore` | Google Cloud Firestore, native mode. `KCP_FIRESTORE_PROJECT` and `KCP_FIRESTORE_DATABASE` default to the Cloud Run project and `(default)` | Cloud Run. `FIRESTORE_EMULATOR_HOST` points it at an emulator. |

Firestore collections: `accounts`, `account_emails` (keeps email hashes unique), `refresh_tokens`, `licences` (with a `deviceCount` that the activation transaction reads and updates, so two devices racing for the last slot are handled one after the other), `device_activations` (id `<licence>|<device hash>`), `ai_usage_quotas`, `billing_events`, `desktop_releases`, `settings` and `audit_log`. Queries use equality filters or a single ordering, so no composite index is needed. The Google client is loaded only when `KCP_STORE=firestore`, so local runs never need it.

## Endpoints

| Route | Auth | What it does |
| --- | --- | --- |
| `POST /v1/auth/session` | none, rate-limited | Email and password → 15-minute HS256 JWT + single-use refresh token |
| `POST /v1/auth/google`, `POST /v1/auth/apple` | provider ID token | People sign in with a verified email. Creates the account if new, attaches any waiting entitlement, returns a plain user session. Rate-limited. |
| `POST /v1/auth/refresh` | refresh token | Rotates the session |
| `POST /v1/licences/activate` | signed `KESTREL1` key | Atomic device-slot count → Ed25519 offline grant (default 30 days, client cap 90) |
| `GET /v1/me/entitlements` | bearer | Plans, AI allowance, next revalidation |
| `POST /v1/ai/identify` | bearer + `userConsent: true` | One metadata-free JPEG ≤512 KB/≤1024 px → checked species answer. 12 s upstream deadline; failures refunded |
| `GET/POST /v1/me/safe-copy`, `POST /v1/safe-copy/{upload-url,commit,download-url,delete}`, `GET /v1/safe-copy/usage` | bearer | Opt-in managed backup (Cloud plan). Each level (recipes, previews, originals) is its own switch, all off by default. Content-addressed per-account keys, per-level size cap, byte quota, kill switch `safe_copy_disabled`. A lapse or the kill switch stops uploads only; reading and deleting your own copy always works. In-memory fakes only: **503 `SAFE_COPY_NOT_CONFIGURED` until a bucket exists and is approved** |
| `POST /v1/learning/auto-edit` | bearer + the account's learning consent | V3 "Help improve automatic edits": up to 50 records per call of Auto's proposal vs the person's final values, with camera make/model, lens, ISO and shutter buckets, subject kind and scene from fixed lists, strength, app version. Strict allowlist (unknown fields, words, ranges → 400); a device `ref` makes the newest version replace the older one. **Not wired: 503 `LEARNING_NOT_CONFIGURED` until approved** (runbook below) |
| `GET/POST /v1/me/learning-consent`, `POST /v1/learning/signals` | bearer; signals also need the separate opt-in | Opt-in calibration data: how a person corrected a Gemini/BYO/on-device suggestion. Numbers and fixed words only (no photo, file name, free text, account id or timestamp finer than a day); consent checked live; opting out deletes everything stored for that person. In-memory and Firestore sinks only, **not wired: 503 `LEARNING_NOT_CONFIGURED` until approved** |
| `POST /v1/cloud/jobs`, `GET /v1/cloud/jobs/:id`, `POST /v1/cloud/jobs/:id/finish` | bearer + `userConsent: true` + Pro licence | Cloud Processing gate (docs/CLOUD-PROCESSING.md). Checks in order: consent, configured, kill switch (`cloud_disabled` setting or killed `cloud.processing` flag), Pro, size, per-account quota. Runner failure refunds. `finish` deletes the input. **In-memory fakes only; answers 503 `CLOUD_NOT_CONFIGURED` until the owner approves a bucket and runner** |
| `POST /v1/ai/suggest` | bearer + consent | Bounded slider proposal only, never pixels. `{}` → `alreadyBalanced: true` |
| `GET /v1/models/manifest?app=&channel=` | none | The one model manifest: the models bucket's `manifest/stable.json` (signed with the manifest key `kestrel-2026-11` by `scripts/release/sign-data-manifest.ts`), checked against `KCP_MODEL_KEYS` and served unchanged. 503 when `KCP_MODEL_MANIFEST_URL` is not set or the manifest does not verify. This service's own key signs grants and flags, never models |
| `GET /v1/desktop/releases?platform=` | none | Latest release for a notice; links allow-listed to `github.com` |
| `POST /v1/billing/webhook` | HMAC-SHA256 `kestrel-signature: t=..,v1=..` | 5-minute replay window, idempotent on event id (replay → 409) |
| `POST /v1/contact` | none; per-sender and global rate limits | Website contact form: name, email, message and `consent: true`. A filled-in hidden `website` field (a robot) gets a normal answer and nothing is stored |
| `GET /v1/admin/config` | none | Tells the admin page whether Google sign-in is set up (the public OAuth client id). No data |
| `POST /v1/admin/session/google` | Google ID token | Allow-listed (`KCP_ADMIN_EMAILS`), verified Google account for this OAuth client (`KCP_GOOGLE_CLIENT_ID`) → 15-minute admin session, no refresh token |
| `POST /v1/admin/licences/grant` | admin | Gives a plan by email, free and idempotent. No key; it attaches when the person signs in. |
| `/v1/admin/*` | admin bearer | Overview, audit, licensees with their devices and AI allowance, free a device, usage, payments (Paddle sales from the commerce ledger, plus billing events), contact messages and their status, accounts, issue (with note and expiry)/revoke/extend licences, AI kill switch and quotas, tax, model register/promote (rollback = promote older), release publish. Every call is written to the append-only `audit_log`, allowed or denied. With `KCP_ADMIN_EMAILS` set, an admin role alone is not enough: the account's email must be on the list |

Admin routes accept only bearer tokens in a header. There are no cookies, so a browser holds no ambient credential that a CSRF attack could use. CORS is granted only to the app's own origins (`KCP_ALLOWED_ORIGINS`).

## Auto-edit learning: what the owner approved (1 Dec 2026) and how to switch it on

The code is complete and tested (in memory and on the Firestore emulator), but **no Firestore data is written in
production until the owner approves each item below**. Without `KCP_LEARNING_ENABLED=1` the service answers
`POST /v1/me/learning-consent` (opt in) and `POST /v1/learning/auto-edit` with 503 `LEARNING_NOT_CONFIGURED`; opting
*out* (and its deletion) always works. Nobody in this repository has run `terraform apply`, created indexes or changed IAM.

1. **Project and database.** Use the existing control-plane Firestore database (Native mode) in the project Terraform deploys to (`var.project_id`)
   (Terraform's `google_firestore_database`), location **`europe-west2` (London)**, so records stay in the UK. No new
   database, bucket or service.
2. **Data layout.** Collection `learning_signals`, one document per device record: id = sha256(`subject:ref`), where
   `subject` = sha256(`learning:<account id>`) (a pseudonym, never the account id) and `ref` = 16 random hex digits made
   on the device. Fields: `subject`, `receivedDay` (YYYY-MM-DD), `source: on-device`, `capability: auto-edit`, `action`,
   `proposal`, `final` (nine sliders), `appVersion`, `ref`, `context` {camera {make, model}, lens, iso bucket, shutter
   bucket, subjectKind, scene, strength, tuning}, `cameraKey` ("nikon|z 8") and `expireAt`. Consent stays in
   `learning_consent/{subject}`.
3. **Retention.** A Firestore TTL policy on `learning_signals.expireAt` (set to `receivedDay` + 730 days, i.e. 24 months).
   TTL deletion can lag by up to a day or so; withdrawal and account deletion delete at once (`deleteBySubject`).
4. **Indexes.** `firestore/learning.indexes.json` (two composites for the fine-tune export by camera and by subject kind,
   the TTL override, no indexes on the slider maps). It is deliberately **not** in `firebase.json`; apply it with
   `firebase deploy --only firestore:indexes --config <a firebase.json pointing at it>` or the console, after approval.
5. **Security rules and IAM.** `firestore.rules` already refuses every client read and write; only the control plane's
   own service account (Admin SDK, `roles/datastore.user`, already granted by Terraform) reads or writes. Nothing to
   change. The fine-tune export should run as a person with `roles/datastore.importExportAdmin` on a one-off export to a
   private bucket in `europe-west2`, deleted after the proposal is made (`tools/learning/`).
6. **Switch on.** Set `KCP_LEARNING_ENABLED=1` on the Cloud Run service and turn on the `learning-signal` admin switch.
   Set `VITE_KESTREL_CONTROL_PLANE_URL` in the app build (already set for the hosted app) so Settings shows the switch.
7. **Cost, in words.** Each record is well under 1 KB. One person editing 2,000 photos a year who opts in writes about
   2,000 documents (plus a rewrite when they come back to a photo); 1,000 such people is about 2–4 million writes and
   about 2 GB a year, which is a few pounds a month at Firestore's London prices, and inside the free tier for a small
   beta. An export for fine-tuning reads each document once. No Vertex AI or other paid service is used by this.
8. **Privacy notice.** `site/privacy.html` has the words (marked "Coming later" until switched on): what stays on the
   device, what is sent only with consent, 24-month retention, and that turning sharing off deletes everything shared.
   Take "Coming later" off in the same change that switches it on.

### Go-live (owner approved 1 Dec 2026): copy-paste in Cloud Shell

Run it in this order. Steps 1–3 change Firestore settings only (no data). Step 4 deploys `main` once the go-live PR is merged. Step 5 turns the service on through Terraform's reviewed plan. Step 6 is the admin switch. Nothing is shared until a signed-in person turns on "Help improve automatic edits".

```bash
PROJECT=kestrel-hosting
gcloud config set project "$PROJECT"

# 1. The two indexes the fine-tune export uses (they build in the background; a few minutes on an empty collection).
gcloud firestore indexes composite create --database='(default)' --collection-group=learning_signals --query-scope=COLLECTION \
  --field-config=field-path=capability,order=ascending --field-config=field-path=cameraKey,order=ascending --field-config=field-path=receivedDay,order=ascending
gcloud firestore indexes composite create --database='(default)' --collection-group=learning_signals --query-scope=COLLECTION \
  --field-config=field-path=capability,order=ascending --field-config=field-path=context.subjectKind,order=ascending --field-config=field-path=receivedDay,order=ascending

# 2. No indexes on the slider maps (nothing queries them; saves writes).
gcloud firestore indexes fields update proposal --database='(default)' --collection-group=learning_signals --disable-indexes
gcloud firestore indexes fields update final --database='(default)' --collection-group=learning_signals --disable-indexes

# 3. Records delete themselves 24 months after they were received (expireAt).
gcloud firestore fields ttls update expireAt --database='(default)' --collection-group=learning_signals --enable-ttl

# 4. Deploy the control plane at the main commit that has the go-live PR (it adds /v1/learning/status), as usual:
#    SHA=<that main commit>
#    bash infra/gcp/deploy-control-plane.sh plan   ~/Kestrel "$SHA" LIVE_CONFIG_DIR TF_DATA_DIR
#    bash infra/gcp/deploy-control-plane.sh apply  ~/Kestrel "$SHA" LIVE_CONFIG_DIR TF_DATA_DIR   # type the SHA
#    bash infra/gcp/deploy-control-plane.sh verify ~/Kestrel "$SHA" LIVE_CONFIG_DIR TF_DATA_DIR

# 5. Turn the service on (KCP_LEARNING_ENABLED=1) through Terraform, so the next apply keeps it:
bash infra/gcp/switch-features.sh plan  ~/Kestrel LIVE_CONFIG_DIR TF_DATA_DIR '{"learning_signal_enabled":true}'
bash infra/gcp/switch-features.sh apply ~/Kestrel LIVE_CONFIG_DIR TF_DATA_DIR   # type APPLY
```

6. **Admin switch:** `/admin` → Switches → **Share corrections to improve InFlight** → On.

**Verify (read-only):**

```bash
gcloud firestore indexes composite list --database='(default)' --format='table(name.basename(),fields.fieldPath.list(),state)' | grep -i -E 'cameraKey|subjectKind'   # both READY
gcloud firestore fields ttls list --database='(default)' --format='table(name,ttlConfig.state)' | grep expireAt                                                   # ACTIVE
gcloud run services describe kestrel-control-plane --region europe-west2 --format='value(spec.template.spec.containers[0].env)' | tr ';' '\n' | grep KCP_LEARNING_ENABLED   # value=1
URL=$(gcloud run services describe kestrel-control-plane --region europe-west2 --format='value(status.url)')
curl -s "$URL/v1/learning/status"   # {"available":true} once steps 4-6 are done
```

**Undo:**
- Switch Off in `/admin` (sharing stops at once; opting out and deleting keep working).
- Or `switch-features.sh` with `{"learning_signal_enabled":false}`.

Indexes and TTL can stay. They cost nothing when unused.

Fine-tuning itself is a person's job: export, run `npx tsx tools/learning/proposeAutoDefaults.ts <export> --out proposal.json`,
read the proposal, and change Auto's defaults in a reviewed PR. Nothing applies a proposal automatically.

## Security tests

`test/security.test.ts` covers the twelve required negative scenarios: unsigned webhook (401), replayed webhook (409, no change), user on admin (403, audited), expired token (`AUTH_TOKEN_EXPIRED`), missing consent or EXIF present, oversized image (413), malformed upstream (rejected or clamped, quota refunded), 10-way quota race (exactly one 200 and nine 429), 15 s hang aborted at exactly 12 s, offline grant continuity, tampered model checksum (old weights kept), and model path traversal. The suite uses `node:test` like the rest of the repository, not Vitest.

## Deploying

The service runs on Cloud Run in `europe-west2`, with Firestore. `infra/gcp` (Terraform) creates the database, the image repository, the service account, the secrets and the service; the steps are in `infra/gcp/README.md` under "Phase 2". Secrets come from Secret Manager. The owner adds their values with `gcloud`; they are never in Terraform or git. The service is given the licence-issuing private key (`KCP_LICENCE_PRIVATE_KEY_PEM`) only while `licence_issuing_enabled` is on, because only the admin console's "issue a key" needs it.

Still open: a shared rate-limit store before running more than one instance (Terraform caps the service at one), Paddle refunds and subscriptions (step 4), and sign-in for people (step 3).
