# Phase 7H — Firebase Infrastructure Diagnosis & Remediation Plan

> **Status: READ-ONLY DIAGNOSIS COMPLETE — NO DEPLOYMENT OR PRODUCTION CHANGES PERFORMED**
> Project: `shepherddesk-ae14a` (Project Number: `948375725030`) · Firestore Database: `(default)` · Cloud Functions v2 Region: `europe-west2`
> Captured: 2026-12-22

This document consolidates read-only evidence collected from the repository, local runtime checks, container metadata, and public Firebase endpoints. It strictly separates **confirmed facts** from **hypotheses requiring Firebase Console / Cloud Shell access**.

---

## 1. Blocker 1 — `403 FIRESTORE_RULES_REQUIRED` on `/api/onboarding/session`

### Evidence & Request Path
1. `GET /api/onboarding/session` (`src/server/app.ts:276`) calls `authenticateRequest()` → `getAdminAuth().verifyIdToken(rawToken)` (`src/server/onboardingService.ts:202`). JWT signature verification uses Google's public JWKS keys and requires **no IAM**.
2. `fetchSessionSnapshot()` (`src/server/onboardingService.ts:1465–1470`) attempts Admin Firestore reads on:
   - `users/{uid}`
   - `users/{uid}/private/profile`
   - `users/{uid}/memberships` (`limit(25)`)
3. In the AI Studio preview environment, Admin Firestore throws `7 PERMISSION_DENIED` (see Section 2). `isAdminIamUnavailable(err)` catches it and falls back to **caller-token-bound Firestore v1 REST API** calls (`restGetDocument` / `restQueryUserMemberships`).
4. When a Firestore REST call receives HTTP `403`, `restGetDocument()` (`src/server/onboardingService.ts:534`) emits `403 FIRESTORE_RULES_REQUIRED` with `denialCategory: 'firestore-security-rules'`, `authSource: 'caller-rest-fallback'`, and `adminIamDenied: true`.

### Local `firestore.rules` Analysis (Verified)
- `users/{userId}` (`firestore.rules:1423–1425`):
  - `allow get: if isValidId(userId) && isOwner(userId);`
  - `allow list: if isSignedIn() && existing().uid == request.auth.uid;`
  - `isOwner(userId)` (`firestore.rules:31–33`) checks `isSignedIn() && request.auth.uid == userId` (does **not** require `email_verified` for `get`).
  - `isValidId(id)` (`firestore.rules:11–13`) matches `^[a-zA-Z0-9_\-]{1,128}$` (matches standard Firebase UIDs).
- `users/{userId}/private/{docId}` (`firestore.rules:1456–1458`):
  - `allow get: if isValidId(userId) && isValidId(docId) && isOwner(userId);`
- `users/{userId}/memberships/{churchId}` (`firestore.rules:1492–1494`):
  - `allow get: if isValidId(userId) && isValidId(churchId) && isOwner(userId);`
  - `allow list: if isValidId(userId) && isOwner(userId);`
- `restQueryUserMemberships()` (`src/server/onboardingService.ts:601–623`) issues a `:runQuery` with `where uid == caller.uid` and `limit: 25`, satisfying both owner-based and `existing().uid == request.auth.uid` list rules.
- **Conclusion**: Local `firestore.rules` **does** support the onboarding/session REST fallback path.

### Live Observable Behavior (Read-Only Probes)
- Unauthenticated `GET https://firestore.googleapis.com/v1/projects/shepherddesk-ae14a/databases/(default)/documents/test/connection` → `HTTP 403 PERMISSION_DENIED`.
- Unauthenticated `GET .../documents/users/nonexistent_probe_uid` → `HTTP 403 PERMISSION_DENIED`.
- Unauthenticated `GET http://localhost:3000/api/onboarding/session` → `HTTP 401 UNAUTHENTICATED` (properly fails closed before touching Firestore).
- **Observability limit**: Deployed `firestore.rules` source text **cannot** be read in this container (`gcloud` absent; `~/.config/configstore/firebase-tools.json` has no authenticated Firebase CLI session, `2` bytes `{}`).

### Confirmed vs Hypothesis
- **Confirmed**: Local `firestore.rules` permits owner `get`/`list` for `users/{uid}`, `users/{uid}/private/profile`, and `users/{uid}/memberships`; live Firestore `(default)` enforces non-open rules denying unauthenticated reads; `/api/onboarding/session` only hits the REST fallback because Admin Firestore fails with `7 PERMISSION_DENIED`.
- **Hypothesis (verify in Firebase Console / Cloud Shell)**: Deployed Firestore rules on `shepherddesk-ae14a` are stale/default-deny (or an older ruleset missing owner-read access on `users/{uid}` / `users/{uid}/memberships` / `users/{uid}/private/profile`). Secondary check: verify the exact `firestorePathPattern` and `firestoreOperation` in the authenticated `403` diagnostics payload after inspecting deployed rules.

### Proposed Remediation (Requires Approval)
1. In Firebase Console (**Firestore Database → Rules**) or authenticated Cloud Shell, export/diff deployed rules against local `firestore.rules` **before** changing anything.
2. Run the isolated emulator test suite (Section 3) and confirm all tests pass.
3. With explicit approval, deploy local `firestore.rules` and `firestore.indexes.json` to `shepherddesk-ae14a`.

---

## 2. Blocker 2 — `503 SERVICE_UNAVAILABLE` & `7 PERMISSION_DENIED` (Firebase Admin SDK)

### Evidence (Read-Only Diagnostics)
- **Preview runtime identity** (GCE metadata server):
  `ais-sandbox@ais-europe-west2-625cf64811ae4.iam.gserviceaccount.com`
- **Server environment variables in preview** (values never printed):
  - `FIREBASE_PROJECT_ID`: `UNSET`
  - `FIREBASE_FIRESTORE_DATABASE_ID`: `UNSET`
  - `FIREBASE_CONFIG`: `UNSET`
  - `GCLOUD_PROJECT`: `UNSET`
  - `GOOGLE_CLOUD_PROJECT`: `UNSET`
  - `GOOGLE_APPLICATION_CREDENTIALS`: `UNSET`
  - `FUNCTION_TARGET`: `UNSET`
  - `ALLOWED_ORIGINS`: `UNSET`
  - `APP_URL`: `SET`
  - `NODE_ENV`: `SET`
- **Admin SDK initialization (`src/server/firebaseAdmin.ts`)**:
  - Uses Application Default Credentials (no JSON key files), enforces `projectId === 'shepherddesk-ae14a'` and `databaseId === '(default)'`, and caches singleton `App`, `Auth`, and `Firestore`.
  - **`getAdminAuth()` usage**: called **only** at `src/server/onboardingService.ts:202` (`verifyIdToken(rawToken)` without `checkRevoked=true`). Zero Auth user-management or revocation calls exist anywhere in `src/server/*.ts`.
  - **`getAdminFirestore()` usage**: called across `authorityService.ts` (8 sites), `onboardingService.ts` (5 sites), `operationsService.ts` (8 sites), `workspaceOperationsService.ts` (19 sites), and `rateLimiter.ts` (1 site).
- **Why `503 SERVICE_UNAVAILABLE` happens**:
  - Join-request governance (`listJoinRequestsOnServer`, `decideJoinRequestOnServer` in `src/server/onboardingService.ts:1819–1829`) intentionally fails closed with `503 SERVICE_UNAVAILABLE` on `7 PERMISSION_DENIED` (no insecure client-REST fallback for cross-user transactional authority mutations).
  - `FirestoreRateLimitStore` (`src/server/rateLimiter.ts:241–258`) fails closed with `503 RATE_LIMIT_UNAVAILABLE` on mutation endpoints in production (`NODE_ENV=production` or `FUNCTION_TARGET` set) when Admin Firestore returns `PERMISSION_DENIED`.
- **Cloud Functions v2 gap**: `src/server/cloudFunction.ts:58–70` does **not** specify `serviceAccount` in `onRequest({...})`. Without it, Cloud Functions v2 defaults to the project's default Compute Engine / App Engine service account, which is typically over-privileged (`roles/editor`).

### Confirmed vs Hypothesis
- **Confirmed**: The preview failure is caused by the **shared AI Studio sandbox identity** (`ais-sandbox@ais-europe-west2-625cf64811ae4.iam.gserviceaccount.com`) lacking Firestore IAM access on `shepherddesk-ae14a`. (Also confirm project ownership / Blaze billing status in GCP Console — Starter Tier projects do not allow custom IAM grants.)
- **Confirmed**: Current backend code does **not** require `roles/firebaseauth.admin` or `roles/firebaseauth.viewer`.
- **Hypothesis (verify in GCP Console)**: Confirm whether `shepherddesk-ae14a` is a user-owned Blaze project or still a Starter Tier project, and confirm what roles exist on its default Compute Engine service account.

### Dedicated Least-Privilege Runtime Service Account Design
> **Security Rule**: **Never** grant `roles/owner`, `roles/editor`, `roles/datastore.owner`, or broad Firebase roles to the shared AI Studio sandbox identity (`ais-sandbox@ais-europe-west2-625cf64811ae4.iam.gserviceaccount.com`).

Create a dedicated service account solely for the Cloud Functions v2 `api` runtime:
- **Proposed SA email**: `shepherddesk-api-runtime@shepherddesk-ae14a.iam.gserviceaccount.com`
- **No static JSON keys**: rely strictly on attached runtime identity / ADC.

| IAM Role | Justification | Scope Recommendation |
|---|---|---|
| `roles/datastore.user` | Required for transactional Admin Firestore reads/writes across `users`, `churches`, `onboardingIdempotency`, and `_rateLimits`. | Prefer IAM condition limiting to `database/(default)` (`resource.name.startsWith("projects/shepherddesk-ae14a/databases/(default)")`) if supported by policy evaluation; otherwise project-level. |
| `roles/logging.logWriter` | Required for structured runtime logs emitted by Cloud Functions v2 / Express (`[API Error]`, `[RateLimiter]`, `[Config]`). | Project-level. |
| `roles/monitoring.metricWriter` *(optional)* | Only if custom Cloud Monitoring metrics are added later. Not required today. | Defer. |
| `roles/cloudtrace.agent` *(optional)* | Only if distributed tracing is enabled later. Not required today. | Defer. |

**Explicitly NOT required for current code:**
- `roles/firebaseauth.admin` / `roles/firebaseauth.viewer` (only add `roles/firebaseauth.viewer` if `verifyIdToken(token, true)` revocation checks are introduced later).
- `roles/owner`, `roles/editor`, `roles/datastore.owner`, `roles/iam.serviceAccountKeyAdmin`.

**Additional deployment permission note:** The operator deploying Cloud Functions v2 needs `roles/iam.serviceAccountUser` on `shepherddesk-api-runtime@shepherddesk-ae14a.iam.gserviceaccount.com` (in addition to Functions/Hosting deploy roles) so Cloud Functions can attach the custom runtime SA.

---

## 3. Blocker 3 — Firestore Emulator Verification

### Container Verification (Read-Only)
- `java -version`: **Absent (`NO_JAVA`)** — emulator cannot start in this AI Studio container.
- `firebase --version`: **`15.39.0`**.
- `~/.cache/firebase/emulators/`: **Does not exist** (no emulator JAR cached in container).
- `firebase.json` emulator config: `emulators.firestore.port = 8080`, `singleProjectMode: true`.
- `package.json` script: `npm run test:rules:emulator` runs:
  `firebase emulators:exec --project demo-shepherddesk-rules --only firestore "vitest run firestore.rules.emulator.test.ts"`
- **Isolation verified**: `firestore.rules.emulator.test.ts:14` hardcodes `DEMO_PROJECT_ID = 'demo-shepherddesk-rules'`. The `demo-` prefix enforces local emulator-only execution with zero production connectivity.

### Reproducible Cloud Shell Procedure (No Production Data)
Run these commands in **Google Cloud Shell** (from a clean checkout of the repository):

```bash
# 1. Verify Java 21 availability (install/select if needed in Cloud Shell)
java -version
# Expected: openjdk version "21.x.x"

# 2. Verify Firebase CLI version (align with verified local 15.39.0 or newer)
firebase --version

# 3. Verify or download Firestore emulator JAR (isolated cache, no production credentials needed)
firebase setup:emulators:firestore
ls -la ~/.cache/firebase/emulators/
sha256sum ~/.cache/firebase/emulators/cloud-firestore-emulator-*.jar

# 4. Confirm repo config targets only demo-shepherddesk-rules
grep -n 'DEMO_PROJECT_ID' firestore.rules.emulator.test.ts
grep -nA5 '"emulators"' firebase.json

# 5. Install deps (if not already installed) and run isolated rules tests
bun install --frozen-lockfile
unset GOOGLE_APPLICATION_CREDENTIALS FIREBASE_PROJECT_ID GCLOUD_PROJECT GOOGLE_CLOUD_PROJECT
npm run test:rules:emulator

# 6. Also re-verify static rules and ESLint rules checks in the same environment
npm run lint:rules
npm run test:rules:static
```

- **Integrity check**: Record the `sha256sum` of the downloaded JAR alongside the Firebase CLI version in the release sign-off log.
- **Safety guarantee**: `unset`ting GCP credential/project vars plus `--project demo-shepherddesk-rules` and `singleProjectMode: true` prevents any accidental connection to `shepherddesk-ae14a`.

---

## 4. Blocker 4 — Authentication Diagnosis

### Verified Public & Local Configuration (Read-Only)
1. **`.env` completeness & consistency** (values withheld):
   - `VITE_FIREBASE_API_KEY`: present
   - `VITE_FIREBASE_AUTH_DOMAIN`: `shepherddesk-ae14a.firebaseapp.com`
   - `VITE_FIREBASE_PROJECT_ID`: `shepherddesk-ae14a`
   - `VITE_FIREBASE_STORAGE_BUCKET`: `shepherddesk-ae14a.firebasestorage.app`
   - `VITE_FIREBASE_FIRESTORE_DATABASE_ID`: `(default)`
   - `appId` prefix matches `messagingSenderId`: `true`
   - **`VITE_FIREBASE_VAPID_KEY`: NOT SET (`false`)** — browser Web Push (FCM) will remain unconfigured until a public VAPID key is set.
2. **Live `authorizedDomains` retrieved from Identity Toolkit public endpoint** (`GET https://identitytoolkit.googleapis.com/v1/projects?key=<VITE_FIREBASE_API_KEY>`, `HTTP 200`, project number `948375725030`):
   - `localhost`
   - `shepherddesk-ae14a.firebaseapp.com`
   - `shepherddesk-ae14a.web.app`
   - `ais-dev-qxdspl7usdyscvn6bdwvpp-254602688527.europe-west2.run.app`
   - `shepherd-desk-phi.vercel.app`
   - **Critical Finding**: The Shared App URL **`ais-pre-qxdspl7usdyscvn6bdwvpp-254602688527.europe-west2.run.app`** is **MISSING** from `authorizedDomains`. Google Sign-In and email-action redirects launched from that hostname will fail with `auth/unauthorized-domain` / `auth/unauthorized-continue-uri`.
   - **Review Finding**: `shepherd-desk-phi.vercel.app` is present in `authorizedDomains`. Owner should confirm whether it is still actively used or stale.
3. **Code review of `src/state/AuthContext.tsx` (Verified)**:
   - `verifyEmailAndLoadSession()` (`lines 290–314`): calls `reload(user)`, confirms `emailVerified === true`, updates user state, and calls `loadAuthorizedSession()` with `{ forceRefreshToken: true, isExplicitRecheck: true }`.
   - `fetchAuthorizedSessionState()` (`lines 187–211`): performs **exactly one** forced-token-refresh retry on `401` OR (`403` + `code === 'EMAIL_NOT_VERIFIED'` + `user.emailVerified === true`).
   - `reconcileAuthStateUser()` (`lines 316–355`): reloads unverified users on auth-state transition and forces token refresh when verification flips to `true`.
   - Cross-tab listener (`lines 728–773`): listens to `focus` and `visibilitychange` while `status === 'email-unverified'` with `inFlight` lock and 2,000 ms throttle.
   - `signInWithGoogle()` (`lines 648–682`): uses `GoogleAuthProvider` (`email`, `profile`, `prompt: 'select_account'`), `signInWithPopup`, and falls back to `signInWithRedirect` **only** when `auth/popup-blocked` occurs in a top-level window (`window.top === window.self`).
   - `firebase.json`: sets `Cross-Origin-Opener-Policy: same-origin-allow-popups` (compatible with `signInWithPopup`).
   - Error mapping (`lines 431–433`): maps messages matching `unable to verify client` or `invalid_request` to a Google OAuth consent-screen / authorized-origins / provider-credentials guidance string.

### Items Requiring Firebase Console / Interactive User Verification (Not Readable Here)
| Item | Why Unverified | Where to Check |
|---|---|---|
| Email/Password provider enabled | Not exposed by unauthenticated public endpoint | Firebase Console → Authentication → Sign-in method |
| Email verification template & sender domain | Console-only | Firebase Console → Authentication → Templates |
| Google Sign-In provider enabled & Web Client ID match | Console-only | Firebase Console → Authentication → Sign-in method → Google |
| OAuth Consent Screen status (`Testing` vs `In production`), support email, test users | Console-only | Google Cloud Console → Google Auth Platform / OAuth consent screen |
| OAuth Web Client Authorized JavaScript origins & Redirect URI (`https://shepherddesk-ae14a.firebaseapp.com/__/auth/handler`) | Console-only | Google Cloud Console → Credentials → Web client (auto-created by Google Service) |
| **`Unable to verify client` root cause** | Hypothesis until OAuth console & interactive browser network trace are inspected | Likely causes: (1) OAuth consent screen in Testing / incomplete metadata or missing test user; (2) OAuth Web Client origin/redirect mismatch; (3) Google Sign-In attempted on unauthorized `ais-pre-...` domain or embedded iframe blocking third-party storage |
| End-to-end Email/Password signup, verification link, password reset, and Google Sign-In | Requires interactive user test | After Rules/IAM/Domains are verified (do **not** create demo records in prod) |

---

## 5. Blocker 5 — Cloud Functions v2 Backend Review

### Verified Architecture & Configuration
| Setting | Source | Observed Value |
|---|---|---|
| Hosting rewrite | `firebase.json:54–65` | `/api/**` → `{ functionId: "api", region: "europe-west2" }`; `**` → `/index.html` |
| Functions source & runtime | `firebase.json:68–90` | `source: "."`, `codebase: "default"`, `runtime: "nodejs22"`, `predeploy: ["npm run build:functions"]` |
| Entry point & bundle | `package.json:6,14` | `main: "dist-functions/index.mjs"` (built cleanly via esbuild, `483 KB`, `target=node22`, `format=esm`, `--packages=external`) |
| `onRequest` options | `src/server/cloudFunction.ts:58–70` | `region: 'europe-west2'`, `cors: false`, `memory: '512MiB'`, `timeoutSeconds: 60`, `maxInstances: 20`, `invoker: 'public'`, **`serviceAccount`: UNSET** |
| CORS allowlist | `src/server/app.ts:58–117` | Prod always permits `https://shepherddesk-ae14a.web.app` and `https://shepherddesk-ae14a.firebaseapp.com`, plus HTTPS origins from `APP_URL` and `ALLOWED_ORIGINS`. Wildcard `*` and `null` are rejected. Dev origins (`localhost:3000/5173`) excluded in prod. |
| Live local CORS check | `curl` against `:3000` | `GET /api/health` → `200` (all security headers present); `Origin: https://evil.example` → `403`; `OPTIONS` from `https://shepherddesk-ae14a.web.app` → `204`; **`Origin: https://ais-pre-qxdspl7usdyscvn6bdwvpp-254602688527.europe-west2.run.app` → `403`** (confirmed because `ALLOWED_ORIGINS` is unset). |
| Required prod env vars | `src/server/firebaseAdmin.ts`, `app.ts` | Platform-injected `FIREBASE_CONFIG`, `FUNCTION_TARGET`, `GCLOUD_PROJECT`; recommended explicit `FIREBASE_PROJECT_ID=shepherddesk-ae14a`, `FIREBASE_FIRESTORE_DATABASE_ID=(default)`, `ALLOWED_ORIGINS=<https origins if custom domains exist>`. |
| Admin SDK init | `src/server/firebaseAdmin.ts:165–209` | ADC only, validates project ID `shepherddesk-ae14a` and DB `(default)`, fails `503 FIREBASE_CONFIG_ERROR` on mismatch. |

### Packaging & Runtime Observations (Non-Blocking Hardening Notes)
1. **Explicit `serviceAccount` omitted** in `src/server/cloudFunction.ts` — add `serviceAccount: 'shepherddesk-api-runtime@shepherddesk-ae14a.iam.gserviceaccount.com'` after provisioning the SA (requires approval).
2. **`dependencies` vs `devDependencies` bloat** in `package.json`: build/test-only packages (`@firebase/eslint-plugin-security-rules`, `eslint`, `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `vitest`) are declared in `dependencies` instead of `devDependencies`, increasing Cloud Build install size/time during Cloud Functions v2 deploy.
3. **Lockfile mismatch for Cloud Build**: repository uses `bun.lock` with `"overrides": { "cross-spawn": "7.1.2" }`, no `package-lock.json`. Cloud Functions v2 Cloud Build uses `npm install`, which honors `overrides` on npm 8.3+ but does not read `bun.lock`. Confirm Cloud Build installs `firebase-admin@14.7.0`, `firebase-functions@7.4.1`, and `express@4.x` cleanly before live deploy.
4. **Rate-limiter dependency**: `FirestoreRateLimitStore` persists counters in `_rateLimits/{hash}` and fails closed (`503`) on all mutation endpoints in prod if Admin Firestore lacks `roles/datastore.user`.

### API Endpoint Inventory (`src/server/app.ts` — 38 Routes: 3 `GET`, 35 `POST`)
- **Public (IP rate-limited, no Auth token)**:
  - `GET /api/health` (policy `health`: 120/min)
- **Session & Onboarding (Bearer ID token required)**:
  - `GET /api/onboarding/session` (`sessionRead`: 60/min)
  - `POST /api/onboarding/complete` (`onboardingComplete`: 5/10min, fail-closed)
- **Membership & Join-Request Governance (Bearer ID token; Overseer-only for list/decision; fail-closed)**:
  - `POST /api/membership/join-request` (`joinRequest`: 5/10min, fail-closed)
  - `GET /api/membership/join-requests` (`sessionRead`: 60/min, active Overseer only)
  - `POST /api/membership/join-requests/:requestUid/decision` (`authorityMutation`: 25/min, fail-closed, active Overseer only, cannot assign Overseer)
- **Authority Governance (Bearer ID token; `authorityMutation`: 25/min, fail-closed)**:
  - `POST /api/authority/positions`, `/appointments`, `/appointments/:appointmentId/status`, `/delegations`, `/delegations/:delegationId/revoke`, `/plans/:planId/delegation`, `/services/:serviceId/appointments/revoke`
  - `POST /api/monthly-plans/:planId/publish`, `/api/leaders`, `/api/leaders/:leaderId/update`
- **Operations & Audit (Bearer ID token; `operationsMutation`: 45/min, fail-closed)**:
  - `POST /api/announcements`, `/announcements/:announcementId/pin`
  - `POST /api/tasks`, `/tasks/:taskId/progress`, `/tasks/:taskId/update`, `/tasks/:taskId/delete`
  - `POST /api/monthly-plans/ensure`
  - `POST /api/services`, `/services/:serviceId/update`, `/services/:serviceId/checklist/toggle`, `/services/:serviceId/checklist/add`
  - `POST /api/calendar-events`, `/calendar-events/:eventId/update`
  - `POST /api/meetings`, `/meetings/:meetingId/update`
  - `POST /api/groups`, `/groups/:groupId/update`, `/groups/:groupId/activities`
  - `POST /api/reports`, `/notifications/mark-read`, `/operations/workflow-event`, `/audit/denied`

### Safe Endpoint Verification Plan (Post-Deployment Only)
1. **Unauthenticated probes (zero writes)**:
   - `GET /api/health` → expect `200`, `{"ok":true,"status":"healthy"}`, all security headers, `Cache-Control: no-store`.
   - `GET /api/onboarding/session` (no header) → expect `401 UNAUTHENTICATED`.
   - `GET /api/health` with `Origin: https://evil.example` → expect `403 CORS_FORBIDDEN`.
   - `OPTIONS /api/onboarding/session` with `Origin: https://shepherddesk-ae14a.web.app` → expect `204` + matching `Access-Control-Allow-Origin`.
   - Wrong HTTP method (e.g., `POST /api/health`) → expect `405 METHOD_NOT_ALLOWED`.
2. **Authenticated read probes (approved non-demo test user only)**:
   - `GET /api/onboarding/session` with valid verified ID token → expect `200` (no `caller-rest-fallback` / `403` / `503`).
   - `GET /api/membership/join-requests?churchId=<test>&status=Pending` as non-Overseer → expect `403 OVERSEER_ONLY`.
   - Cross-tenant `churchId` query → expect `403 TENANT_MISMATCH`.
3. **Rate-limit & fail-closed checks**:
   - Confirm `_rateLimits` documents are created with `expireAt` TTL field during authenticated requests (no `503 RATE_LIMIT_UNAVAILABLE`).
   - Confirm malformed JSON returns `400 VALIDATION_ERROR` and non-JSON `Content-Type` returns `415`.
4. **Mutations (explicit test workspace only, clean up afterwards if approved)**:
   - Exercise task create/update/delete, join-request approve/decline (including verifying `Church Overseer` assignment is rejected with `400 OVERSEER_ASSIGNMENT_FORBIDDEN`).

---

## 6. Consolidated Remediation Plan & Approval Gates

### Root Cause / Dependency Matrix

| # | Blocker | Status | Depends On | Required Access | Explicit Approval Required? |
|---|---|---|---|---|---|
| 1 | **Verify project ownership & Blaze billing** | Hypothesis (unverified in sandbox) | — | GCP Console Owner / Billing Viewer | Read-only check first; **YES** before any billing change |
| 2 | **Run Firestore Emulator suite in Cloud Shell** | Blocked by `NO_JAVA` in sandbox | — | Cloud Shell (no prod creds) | **NO** (isolated `demo-shepherddesk-rules`) |
| 3 | **Export & diff deployed `firestore.rules`** | Hypothesis (deployed rules unreadable here) | — | Firebase Console / CLI (`firebaserules.viewer`) | **NO** (read-only) |
| 4 | **Deploy `firestore.rules` & `firestore.indexes.json`** | Ready locally (`lint:rules` + 16/16 static pass) | Steps 2 & 3 | Firebase Rules & Indexes Admin | **YES — Explicit Approval Gate** |
| 5 | **Create dedicated runtime SA & grant least-privilege IAM** (`roles/datastore.user`, `roles/logging.logWriter`) | Confirmed root cause of prod/preview `7 PERMISSION_DENIED` | Step 1 | GCP IAM Admin / Security Admin | **YES — Explicit Approval Gate** |
| 6 | **Bind `serviceAccount` in `src/server/cloudFunction.ts` & move dev-only deps out of `dependencies` (optional cleanup)** | Code gap confirmed | Step 5 (SA email confirmed) | Repo edit | **YES — Approve before modifying server code** |
| 7 | **Audit/update Auth providers, OAuth consent screen & `authorizedDomains`** (add `ais-pre-...` if needed, review `shepherd-desk-phi.vercel.app`) | `ais-pre-...` missing (confirmed); provider/OAuth unverified | — | Firebase Auth Admin & OAuth Console | **YES — Explicit Approval Gate** |
| 8 | **Deploy Cloud Functions v2 `api` (`europe-west2`) & configure `ALLOWED_ORIGINS`** | Build passes (`483 KB`) | Steps 1, 4, 5, 6 | Cloud Functions Admin + `serviceAccountUser` on runtime SA | **YES — Explicit Approval Gate** |
| 9 | **Deploy Hosting (`dist/`)** (preview channel first, then live) | Build passes (`2,253.48 KiB` precache) | Steps 4, 7, 8 | Firebase Hosting Admin | **YES — Explicit Approval Gate** |
| 10 | **Run live endpoint & Auth verification suite** | Pending | Steps 7, 8, 9 | Approved test account | **YES — Approve any test workspace/data writes** |

### Security Implications
- **Do not** loosen `firestore.rules` to resolve `403 FIRESTORE_RULES_REQUIRED`; deploying the existing hardened ruleset preserves strict owner-only and tenant-isolated enforcement.
- **Do not** grant broad roles (`Editor`/`Owner`) or Firestore roles to `ais-sandbox@ais-europe-west2-625cf64811ae4.iam.gserviceaccount.com` (shared across all AI Studio preview apps).
- **Do not** embed or commit service-account JSON keys anywhere in the repository or runtime secrets.
- Always keep `cors: false` in `onRequest()` so Express enforces the strict origin allowlist, and keep `Cross-Origin-Opener-Policy: same-origin-allow-popups` in `firebase.json` for popup Auth.
- Removing `shepherd-desk-phi.vercel.app` (if unused) reduces unnecessary OAuth/redirect attack surface.

### Verification & Rollback Procedures
- **Verification**: Follow Section 3 for emulator rules verification, Section 5 for staged HTTP/CORS/auth endpoint probes, and confirm Cloud Logging shows zero `7 PERMISSION_DENIED`, `FIRESTORE_RULES_REQUIRED`, or `RATE_LIMIT_UNAVAILABLE` entries.
- **Rollback**:
  - *Firestore Rules*: Re-release the previous ruleset version from Firebase Console → Firestore Database → Rules → History (instant rollback).
  - *Cloud Functions v2*: Redeploy the prior known-good revision or revert traffic in Cloud Run Console (`europe-west2`, service `api`) to the previous revision (zero data loss).
  - *Hosting*: Roll back to the previous release in Firebase Console → Hosting → Release history (instant rollback).
  - *IAM*: Revoke newly added bindings on `shepherddesk-api-runtime@shepherddesk-ae14a.iam.gserviceaccount.com` (note: revoking `roles/datastore.user` immediately fails closed on mutation endpoints with `503`).
