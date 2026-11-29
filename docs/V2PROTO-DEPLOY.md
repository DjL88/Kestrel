# Private V2Proto — Cloud Shell setup and automatic updates

STATUS: Source implementation in draft PR only. No Google Cloud deployment or hardware UAT has been performed. Do NOT use this for private originals until browser and server access gates pass.

## Architecture

- Public site remains in Firebase Hosting site `kestrel-hosting-kestrel`.
- `/V2Proto` and `/V2Proto/**` are **rewritten to Cloud Run** `inflight-v2proto` in `europe-west2`. The service serves its *own* Vite build from a separate container, not from public Hosting `site/`.
- Every asset is gated by a signed, expiring Secure/HttpOnly/SameSite cookie. Unauthenticated JS/CSS/assets return HTTP 401. Owner signs in with the **existing Google admin OAuth client**; ID token signature, issuer, audience, expiration and email verification are checked on the server; verified address must be in the existing `kcp-admin-emails` Secret Manager allow-list. Session lasts at most 12 hours. No new password.
- Direct Cloud Run URLs also enforce this check. The **Cloud Run invoker must be public** for Firebase Hosting's rewrite, but the application endpoint is owner-authorised.
- **Publish by button (owner decision, 28 Nov 2026).** The owner chooses which `main` commit V2Proto shows, in `/admin` → Publish to V2Proto. A manual Cloud Build trigger (`inflight-v2proto-publish`) builds and deploys *only* this Cloud Run service, for that one commit. Nothing builds on merge once the old `inflight-v2proto-main` trigger is paused. Never publish worker branch heads or the public website from here. Until the owner has applied "Switch to publish-by-button" below, the old automatic trigger is still the live behaviour.
- The first Firebase Hosting config publish is manual (one time), preserving all existing public content and API rewrites.

## Cloud Shell — one-time infrastructure

Open Cloud Shell with an account authorised to manage project `kestrel-hosting`. Review the draft PR, obtain a clean commit with the security gates passed, **merge it to main first**, then run from an empty Cloud Shell directory. Cloud Shell must have GitHub read access to this repository.

```bash
set -euo pipefail
PROJECT=kestrel-hosting
REGION=europe-west2
gcloud config set project "$PROJECT"
gcloud services enable cloudbuild.googleapis.com run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
git clone https://github.com/DjL88/Kestrel.git inflight
cd inflight
git checkout main
git pull --ff-only

# Use the SAME OAuth web client ID that already powers /admin.
# It is public configuration, NOT a secret. Its authorised JS origins must
# include https://kestrel-hosting-kestrel.web.app.
read -r -p "Existing /admin Google OAuth web client ID: " CLIENT_ID
test -n "$CLIENT_ID"

gcloud artifacts repositories describe inflight --location "$REGION" >/dev/null 2>&1 ||
  gcloud artifacts repositories create inflight --repository-format=docker --location="$REGION" --description="Private InFlight V2 images"

# Create a separate unpredictable cookie-signing key. Do NOT print or commit it.
if ! gcloud secrets describe v2proto-cookie-secret >/dev/null 2>&1; then
  openssl rand -base64 48 | gcloud secrets create v2proto-cookie-secret --replication-policy=automatic --data-file=-
fi
# Reuse the existing owner allow-list secret; no new email entry.
gcloud secrets describe kcp-admin-emails >/dev/null

gcloud iam service-accounts create v2proto-runtime --display-name="InFlight V2 private gateway" 2>/dev/null || true
gcloud iam service-accounts create v2proto-build --display-name="InFlight V2 publisher" 2>/dev/null || true
RUNTIME="v2proto-runtime@$PROJECT.iam.gserviceaccount.com"
BUILDER="v2proto-build@$PROJECT.iam.gserviceaccount.com"

for S in v2proto-cookie-secret kcp-admin-emails; do
  gcloud secrets add-iam-policy-binding "$S" --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretAccessor --quiet
done
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILDER" --role=roles/run.admin --quiet
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILDER" --role=roles/artifactregistry.writer --quiet
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILDER" --role=roles/logging.logWriter --quiet
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILDER" --role=roles/storage.objectAdmin --quiet
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME" --member="serviceAccount:$BUILDER" --role=roles/iam.serviceAccountUser --quiet
```

The `storage.objectAdmin` grant is a Cloud Build staging convenience and should be narrowed to the dedicated source/staging bucket once it is identified. The build identity requires appropriate Cloud Build job submission rights, and the person creating the trigger must have `iam.serviceAccounts.actAs` on it.

## Switch to publish-by-button (owner steps; nothing here has been applied)

The code is in the repository; the infrastructure change is **yours to review and run**. Nothing below runs by itself, and the existing automatic trigger keeps working until step 5.

What it creates (all in `infra/gcp/v2proto-publish.tf`, off until `v2proto_publish_enabled` is true):

| Item | Why | Least privilege |
| --- | --- | --- |
| Manual Cloud Build trigger `inflight-v2proto-publish` | Builds `.cloudbuild/v2proto.yaml` for a chosen commit | No push or merge starts it |
| Custom role `v2protoPublisher` on the control plane's account | Start a run, read its state | Only `cloudbuild.builds.create` and `cloudbuild.builds.get` |
| `roles/iam.serviceAccountUser` on `v2proto-build` for the control plane | A trigger runs as that account | That one account only |
| Secret Manager read of `kcp-v2proto-github-readonly` | List `main` commits and their `check` results | One secret, read-only GitHub token (Contents, Metadata, Checks: read) |
| Four `KCP_V2PROTO_*` settings on the control plane | Shows the page; the trigger id must start `inflight-v2proto-` | Public values only |

Steps, in Cloud Shell, from an up-to-date `main` checkout:

1. **Create the GitHub token** (fine-grained, this repository only, read-only: Contents, Metadata, Checks) and store it. Do not paste it anywhere else:
   ```bash
   read -r -s -p "GitHub read-only token: " T; echo
   printf %s "$T" | gcloud secrets create kcp-v2proto-github-readonly --project=kestrel-hosting --replication-policy=automatic --data-file=-
   unset T
   ```
2. **Copy the current build settings** (public values) into your private tfvars as `v2proto_trigger_substitutions`:
   ```bash
   gcloud builds triggers describe inflight-v2proto-main --project=kestrel-hosting --region=global --format='yaml(substitutions)'
   ```
3. **Deploy this commit's control plane** as usual (`infra/gcp/deploy-control-plane.sh`), then **plan** the switch and read the plan. It must show only creates and updates (the helper stops otherwise):
   ```bash
   bash infra/gcp/switch-features.sh plan REPO LIVE_CONFIG_DIR TF_DATA_DIR '{"v2proto_publish_enabled":true,"v2proto_trigger_substitutions":{"_GOOGLE_CLIENT_ID":"...","...":"..."}}'
   bash infra/gcp/switch-features.sh apply REPO LIVE_CONFIG_DIR TF_DATA_DIR   # type APPLY
   ```
4. **Prove it.** Open `/admin` → Publish to V2Proto, publish the latest green commit, wait for "Done", then check Settings → Build information on `/V2Proto` shows that commit. Publish an earlier green commit and confirm the rollback.
5. **Only then stop the automatic update** (reversible; `resume` undoes it):
   ```bash
   bash infra/gcp/v2proto-auto-deploy.sh status
   bash infra/gcp/v2proto-auto-deploy.sh pause     # type PAUSE
   ```

Roll back the whole change at any time: `bash infra/gcp/v2proto-auto-deploy.sh resume`, and set `v2proto_publish_enabled` back to false with `switch-features.sh`.

## Create the main-branch auto-trigger (the original, automatic setup)

This is how V2Proto was first set up and what is live until you pause it. A new setup can skip it and create only the manual trigger above.

First connect `DjL88/Kestrel` through **Cloud Build → Triggers → Connect repository → GitHub** in project `kestrel-hosting`. This is a one-time interactive GitHub authorisation. Then run:

```bash
gcloud builds triggers create github \
  --name=inflight-v2proto-main \
  --region=global \
  --repo-owner=DjL88 \
  --repo-name=Kestrel \
  --branch-pattern='^main$' \
  --build-config=.cloudbuild/v2proto.yaml \
  --service-account="projects/kestrel-hosting/serviceAccounts/$BUILDER" \
  --substitutions="_GOOGLE_CLIENT_ID=$CLIENT_ID" \
  --description="Publish approved InFlight V2 main commits to private Cloud Run" \
  --no-require-approval

# First deploy — this deliberately uses the same trigger as subsequent deploys.
gcloud builds triggers run inflight-v2proto-main --branch=main --region=global
```

**Approval setting:** `--require-approval` is deliberate initially. Once successful automatic releases are validated, recreate/update the trigger without approval if you want every main merge to appear automatically. Do not disable the guard until a reviewer has checked the generated image and the authenticated/anonymous tests.

## Enable account and cloud access inside V2Proto

The owner sign-in at the private gateway opens the workspace. InFlight's Settings → Account uses its own Firebase sign-in and signed Pro grant. To enable these in the private build, set these public substitutions on the staging Cloud Build trigger and run the usual reviewed build.

| Cloud Build substitution | Value |
| --- | --- |
| `_REQUIRE_ONLINE_CONFIG` | `true` for the staging build that exercises accounts and cloud jobs |
| `_FIREBASE_API_KEY`, `_FIREBASE_AUTH_DOMAIN`, `_FIREBASE_PROJECT_ID`, `_FIREBASE_APP_ID` | SDK configuration for the authorised Firebase web app |
| `_CONTROL_PLANE_URL` | Staging control plane HTTPS URL |
| `_GRANT_KEYS` | Staging control plane's pinned Ed25519 **public** grant key in `keyId=base64` form |

Set the staging control plane's `firebase_project_id` to the same Firebase Auth project and add the Hosting domain to that project's authorised domains. Use the setup and grant verification steps in [Kestrel hosting on Google Cloud](../infra/gcp/README.md). Keep signing secrets and the gateway owner allow-list in Secret Manager.

An online-required build stops if the settings are missing or the control-plane URL or grant pin is invalid. The default substitutions still allow offline builds. For staging acceptance, sign in through Settings → Account with a verified test identity that has a staging Pro grant, then run a cloud action on a synthetic image and check the Cloud Run execution and cleanup.

## Connect the existing Firebase Hosting URL (once)

Only after Cloud Run service is healthy and serving its own private sign-in page:

```bash
npm ci
npm run lint
npm test
npm run build:site-editor
node scripts/site/verify-deployment.mjs
npx firebase-tools deploy --only hosting --project kestrel-hosting
```

This command deploys the repo's existing `site/` as well as the two **new** rewrite rules. Confirm the public homepage, /admin and /v1 routes did not change. Because it is a production Hosting deploy, use the owner-approved verified main commit, not an arbitrary worker branch.

## InFlight V3 (same service, same sign-in)

- **URL:** `/V2Proto/v3` (also `/V2Proto/v3/` and `/V2Proto/v3.html`). V2 stays at `/V2Proto/`.
- **Auth:** exactly the V2Proto gate above: same owner allow-list, same `__session` cookie (`Path=/V2Proto`), same 401 for anonymous assets. Signing in from `/V2Proto/v3` now returns to `/V2Proto/v3`; the gateway returns only to plain paths under `/V2Proto` and falls back to `/V2Proto/` for anything else (no open redirect).
- **How it deploys:** nothing new. `v3.html` is a second input of `vite.v2proto.config.ts`, so the same Cloud Build publish builds V2 and V3 into one image and one Cloud Run revision. CI also runs `npx vite build --config vite.v2proto.config.ts`, so a V3 build break fails the pull request.
- V3 uses no learned model and never fetches `/models/*` (`src/v3/noModels.test.ts`). The V2 files in the same build are unchanged.
- Check after a publish: `curl -is "$BASE/V2Proto/v3" | head -n 15` shows the sign-in page anonymously; signed in, the V3 page opens.

## Mandatory check before allowing real files

```bash
BASE=https://kestrel-hosting-kestrel.web.app
curl -is "$BASE/V2Proto/" | head -n 15
curl -is "$BASE/V2Proto/assets/not-a-file.js" | head -n 15
curl -is "$BASE/V2Proto/session" | head -n 15
```

Expected unauthenticated: sign-in HTML for the first URL; **401** for asset; no session disclosure from a GET. In an incognito browser, verify an unapproved Google account stays denied; owner Google sign-in opens the actual full V2 workspace. Then verify a built asset's anonymous GET returns 401 even after discovering its path in the owner's HTML. Verify logout and 12-hour expiry; mobile Safari and Chrome; refresh, import and export; Cloud Run logs must not record tokens.

After switching to publish-by-button, the proof is: publish a harmless green `main` commit from `/admin`, then check the new short SHA in Cloud Build, the Cloud Run revision and Settings → Build information. While the automatic trigger is still live: merge an approved harmless V2-only commit to `main`, verify the new short SHA in Cloud Build, the Cloud Run revision, and a private authenticated browser session. Rejected/HOLD PRs must never merge just to publish.

## InFlight Swipe at /V2Proto/swipe/ (the owner's phone judging tool)

`tools/swipe` (a standalone, offline, local-first page for judging photos on a phone) is copied into the V2Proto image at `/V2Proto/swipe/` (`services/v2proto/Dockerfile`, via `node tools/swipe/package-static.mjs`). It ships with every V2Proto publish, so there is **no new service, secret or setting** and nothing to deploy separately.

- **Same sign-in.** It sits under `/V2Proto/`, so the same Google owner sign-in and signed `__session` cookie apply. Signed out, `/V2Proto/swipe/` shows the sign-in page, like everything else. Nothing on the public site links to it. Open it once on the phone, sign in, then Add to Home Screen.
- **Never indexed, never cached when signed out.** The gateway sends `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store` on these pages and the page has a `noindex` meta tag.
- **Service worker scoped to the Swipe path.** `/V2Proto/swipe/sw.js` controls only `/V2Proto/swipe/`; it needs the HTTPS Firebase Hosting gives. It checks every file before caching it, so an expired session's sign-in page can never be stored in place of the app. The page then opens offline, without the network, after one signed-in visit. It contains no secrets (it is the public repository's static code), so opening it offline does not need a session; what it saves stays on the phone.
- **No photos or answers reach the server.** The page makes no network calls. Photos are read on the phone and shrunk there; answers are exported by hand (Share sheet or Files) to the Mac. The gateway only ever serves the page's own files.
- A folder path (`/V2Proto/swipe`) redirects to `/V2Proto/swipe/`. This change touches only `services/v2proto/server.mjs`, the Dockerfile and `tools/swipe`; no infrastructure, rewrite or setting changes.

## Operational notes and limits

- No GitHub Actions workflow deploys the website or V2Proto (the unused GitHub Pages workflow was removed on 25 Nov 2026). This dedicated Cloud Build trigger is independent of GitHub Actions credits.
- The sign-in origin check accepts the site origins in `config/public-site.json` (copied into the image) plus any in `V2PROTO_ALLOWED_ORIGINS`.
- Firebase Hosting Cloud Run rewrites only apply when a matching static file does not exist in `site/`. Do not add any `site/V2Proto` files.
- While the automatic trigger is live, all main commits rebuild the prototype, even non-V2 changes. That is simplest and avoids stale bundled code. You can restrict trigger paths after successful rollout.
- V2 is still an active beta. Do not mistake deployment for engine/export parity, production readiness or implemented stylus features.
- Hosting's rewrite may impose timeout/response size restrictions on heavyweight binary operations; photo-processing uploads should use the separately authorised application APIs, not proxy raw photo bytes through this static gateway.
- The existing Google owner session on /admin does not automatically transfer: the browser requests Google sign-in at /V2Proto once, using the same identity and allow-list.
