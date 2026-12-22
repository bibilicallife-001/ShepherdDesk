# Deployment, Environment & Dependency Audit

> **Note**: This document is a preparation runbook only. Do **not** run deployment commands against `shepherddesk-ae14a` until all gates in [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md) are approved.

## 1. Hosting & Cloud Functions v2 Architecture

| Layer | Configuration Source | Production Behavior |
|---|---|---|
| Firebase Project | `.firebaserc` | Default project alias: `shepherddesk-ae14a`. |
| Firestore Database | `firebase.json`, `src/server/firebaseAdmin.ts` | Database ID: `(default)`. Rules: `firestore.rules`. Indexes: `firestore.indexes.json`. |
| Static SPA & PWA | `firebase.json` (`hosting.public = "dist"`) | Built via `vite build` with `vite-plugin-pwa` (`registerType: 'autoUpdate'`, Workbox `generateSW`, custom push script `/sw-push.js`). |
| Hosting Rewrites | `firebase.json` | `/api/**` → Cloud Function `api` (`europe-west2`); `**` → `/index.html` (SPA fallback). |
| Hosting Headers | `firebase.json` | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`. |
| Caching Policy | `firebase.json` | `no-cache, no-store, must-revalidate` for `/sw.js`, `/sw-push.js`, `/registerSW.js`, `/manifest.webmanifest`, `/index.html`; `public, max-age=31536000, immutable` for `/assets/**`. |
| Service Worker Exclusions | `vite.config.ts` | `navigateFallbackDenylist: [/^\/api\//, /^\/__\//]`; runtime caching uses `NetworkOnly` for same-origin `/api/*` and `/__/*`. |
| API Compute | `src/server/cloudFunction.ts` | Export `api` via `firebase-functions/v2/https` `onRequest`: runtime `nodejs22`, region `europe-west2`, `cors: false` (strict allowlist enforced inside `src/server/app.ts`), `memory: '512MiB'`, `timeoutSeconds: 60`, `maxInstances: 20`, `invoker: 'public'`. |
| Function Bundle | `package.json` (`build:functions`) | `esbuild src/server/cloudFunction.ts --bundle --platform=node --target=node22 --format=esm --packages=external --outfile=dist-functions/index.mjs` (`main` entry in `package.json`). |
| Standalone / Local Server | `server.ts` | Runs Express `createApiApp()` on `PORT` (default `3000`); mounts Vite middleware in dev (`npm run dev`) or serves `dist/` in prod (`npm run start`). |

**CORS Policy (`src/server/app.ts`)**:
- Always permits: `https://shepherddesk-ae14a.web.app`, `https://shepherddesk-ae14a.firebaseapp.com`.
- Conditionally permits: normalized origin from `APP_URL` and comma-separated `ALLOWED_ORIGINS` (HTTPS required when `NODE_ENV=production` or `FUNCTION_TARGET` is set; `*` and `null` are always rejected).
- Dev-only origins (`http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:5173`, `http://127.0.0.1:5173`) are excluded in production runtimes.

---

## 2. Environment Variable Reference

Never commit `.env`, real keys, private VAPID keys, or service-account JSON files. See `../.env.example` for placeholders.

### Client-Side Variables (Bundled into browser via Vite `import.meta.env`)

| Variable | Required | Source | Purpose |
|---|---|---|---|
| `VITE_FIREBASE_API_KEY` | Yes | Firebase Console → Project Settings → Web App | Public Firebase Web API key (must not contain placeholder markers like `YOUR_`). |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | Firebase Console → Web App | Firebase Auth domain; validated to contain `projectId`. |
| `VITE_FIREBASE_PROJECT_ID` | Yes | Firebase Console → Web App | Canonical project ID (`shepherddesk-ae14a`). |
| `VITE_FIREBASE_STORAGE_BUCKET` | Yes | Firebase Console → Web App | Storage bucket; validated to contain `projectId`. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | Firebase Console → Web App | Cloud Messaging sender ID; validated against `appId` prefix `1:<senderId>:`. |
| `VITE_FIREBASE_APP_ID` | Yes | Firebase Console → Web App | Firebase Web App ID. |
| `VITE_FIREBASE_MEASUREMENT_ID` | Optional | Firebase Console → Web App | Analytics measurement ID (not required for core app). |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Optional (defaults to `(default)`) | Firestore | Explicit database ID (`(default)` or valid database ID). `VITE_FIREBASE_DATABASE_ID` is read as fallback in `src/lib/firebase.ts`. |
| `VITE_FIREBASE_VAPID_KEY` | Optional (required for Web Push) | Firebase Console → Cloud Messaging → Web Push certificates | **Public** VAPID key only (`40–200` base64url chars; private key strings are actively rejected). |

### Server-Side Variables (Cloud Functions v2 / Node Backend)

| Variable | Required | Source | Purpose |
|---|---|---|---|
| `FIREBASE_PROJECT_ID` | Recommended | Functions env / `.env` | Explicit server project ID (`shepherddesk-ae14a`). Must match `EXPECTED_FIREBASE_PROJECT_ID` in `src/server/firebaseAdmin.ts`. |
| `FIREBASE_FIRESTORE_DATABASE_ID` | Optional (defaults to `(default)`) | Functions env / `.env` | Must resolve to `(default)`; mismatches fail config validation (`503 FIREBASE_CONFIG_ERROR`). |
| `ALLOWED_ORIGINS` | Recommended in prod | Functions env | Comma-separated explicit HTTPS origins allowed by Express CORS (never `*`). |
| `APP_URL` | Optional | Hosting/runtime injection | Self-referential app URL; its origin is added to the CORS allowlist (HTTPS enforced in prod). |
| `PORT` | Standalone only | Runtime | HTTP listen port for `server.ts` (default `3000`). |
| `NODE_ENV` | Runtime | Runtime | Enables production mode (strict HTTPS origins, dev CORS disabled, serves `dist/`). |
| `DISABLE_HMR` | Dev/CI only | Runtime | Disables Vite HMR and file watching when `'true'`. |
| `GEMINI_API_KEY` | Not used by current UI/API | `.env.example` template | Present in platform `.env.example`; `@google/genai` is currently unreferenced in `src/` and `server.ts`. |

### Platform-Injected Server Variables (Do Not Manually Override in Cloud Functions)

| Variable | Provided By | Purpose |
|---|---|---|
| `FIREBASE_CONFIG` | Cloud Functions v2 | JSON object containing `projectId` (validated against `shepherddesk-ae14a`; malformed JSON triggers `503`). |
| `FUNCTION_TARGET` | Cloud Functions v2 | Signals Cloud Functions runtime; forces strict project-env validation and production rate-limiter behavior. |
| `GCLOUD_PROJECT` / `GOOGLE_CLOUD_PROJECT` | GCP / Cloud Functions | Secondary server project ID fallback checked for consistency. |

**Service Account / Credentials**: Cloud Functions v2 uses **Application Default Credentials (ADC)**. Never store or deploy a service-account JSON key file in the repository or frontend bundle.

---

## 3. Future Deployment Instructions (Execute Only After Approval Gates Pass)

Prerequisites on the release operator's workstation:
- Node.js `22.x` (`package.json` `engines.node = "22"`). Verified locally: `v22.24.0`.
- Java JDK 11+ (required **only** for `npm run test:rules:emulator`). Currently **absent (`NO_JAVA`)**.
- Firebase CLI (`firebase-tools`). Verified locally via npx: `15.39.0`.
- Authenticated operator with appropriate project deploy permissions on `shepherddesk-ae14a` (and Billing enabled on Blaze plan for Cloud Functions v2).
- Valid `.env` / build-time `VITE_FIREBASE_*` environment variables for `shepherddesk-ae14a`.

### Step A — Pre-Deploy Verification (Local, Non-Destructive)
```bash
npm run lint                  # TypeScript check (tsc --noEmit)
npm run lint:rules            # ESLint security rules lint on firestore.rules
npm run test:rules:static     # Static rule assertions (16/16)
npm test                      # Full Vitest suite (excludes emulator test)
npm run test:rules:emulator   # REQUIRES JAVA — run before production deploy
npm run build                 # Builds dist/ (PWA) + dist-functions/index.mjs
```

### Step B — Verify Project Target & Login
```bash
firebase login
firebase use shepherddesk-ae14a
firebase projects:list
```

### Step C — Deploy Rules & Indexes First (Additive/Security Foundation)
```bash
firebase deploy --only firestore:rules,firestore:indexes --project shepherddesk-ae14a
```
Wait for composite indexes in `firestore.indexes.json` to reach `Enabled` status in Firebase Console → Firestore → Indexes before rolling out client code that depends on them (`announcements` and `appointments` queries).

### Step D — Deploy Cloud Functions v2 Backend
`firebase.json` automatically runs `npm run build:functions` via `predeploy`:
```bash
firebase deploy --only functions:api --project shepherddesk-ae14a
```
Verify `/api/health` responds `HTTP 200` with `{"ok":true}` and expected security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store`).

### Step E — Deploy Firebase Hosting (Preview Channel First, Then Live)
```bash
# 1. Optional preview channel smoke test (add channel origin to Auth domains & ALLOWED_ORIGINS if testing auth)
firebase hosting:channel:deploy pre-release --expires 7d --project shepherddesk-ae14a

# 2. Promote to live Hosting after Gate 5 smoke test passes
firebase deploy --only hosting --project shepherddesk-ae14a
```

### Step F — Post-Deploy Verification
Follow Gates 5 and 6 in [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md).

---

## 4. Firebase Authentication Providers & Authorized Domains

Verified from `src/state/AuthContext.tsx`:

| Requirement | Code Reference | Required Firebase Console Configuration |
|---|---|---|
| **Email/Password Provider** | `createUserWithEmailAndPassword`, `signInWithEmailAndPassword`, `sendPasswordResetEmail` | Enable in Firebase Console → Authentication → Sign-in method → Email/Password. |
| **Email Verification** | `sendEmailVerification(cred.user)` on signup & resend; backend verifies `email_verified` claim | Customize email template/sender domain in Authentication → Templates (recommended before public launch). Ensure email action URL redirects to an authorized domain. |
| **Google Sign-In Provider** | `GoogleAuthProvider` (`email`, `profile`, `prompt: 'select_account'`), `signInWithPopup` with top-level `signInWithRedirect` fallback on `auth/popup-blocked` | Enable Google provider; configure OAuth consent screen & public support email in Google Cloud Console. |
| **Authorized Domains** | `signInWithPopup` / `signInWithRedirect` / email action links | Confirm in Authentication → Settings → Authorized domains: `shepherddesk-ae14a.web.app`, `shepherddesk-ae14a.firebaseapp.com`, any custom production domain, and `localhost` (dev only). Add preview URLs only temporarily while testing. |
| **COOP Header Compatibility** | `firebase.json` | Hosting sets `Cross-Origin-Opener-Policy: same-origin-allow-popups` specifically so `signInWithPopup` can communicate back to the opener window. Do **not** tighten to `same-origin`. |

---

## 5. Dependency Audit, Outdated Packages & Build Warnings

All checks below were executed **read-only** on 2026-12-22 (no packages were installed, removed, or upgraded).

### 5.1 Vulnerability Audit
- `npm audit`: Could not run (`ENOLOCK`) because this repository uses `bun.lock` rather than `package-lock.json`.
- `bun audit` (v1.4.5): Reported **8 advisories** across transitive dependencies (**1 critical, 3 high, 3 moderate, 1 low**):

| Package & Version(s) | Severity | Advisory | Dependency Path | Runtime Exposure / Remediation Note |
|---|---|---|---|---|
| `cross-spawn@7.0.6` | 1 critical, 2 high | `GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f` | `eslint`, `vite-plugin-pwa > workbox-build > glob > foreground-child` | **Windows-only** batch/command/argument injection during dev/build tooling. Not bundled into browser or Cloud Function runtime (Linux). Patch to `>=7.1.1` when upgrading tooling. |
| `@grpc/grpc-js@1.9.16, 1.14.7` | 1 high, 1 low | `GHSA-m9gg-hp2v-232j` (`<1.13.6`), `GHSA-f596-whhp-79r4` (`<1.13.6`) | `firebase > @firebase/firestore-compat > @firebase/firestore`, `firebase-admin > @google-cloud/firestore > google-gax` | The `1.9.16` transitive copy is below `1.13.6`. Review with `firebase` / `firebase-admin` patch updates in a dedicated dependency maintenance pass after live verification. |
| `glob@11.1.0` | 1 moderate | `GHSA-3g3m-2fjr-6pw4` | `vite-plugin-pwa > workbox-build` | Build-time only (`AbortSignal` cancellation bypass). Upgrade tooling to `>=13.0.7` in a tested branch. |
| `minimatch@11.0.12, 5.1.9, 10.2.6` | 2 moderate | `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` | `eslint`, `@firebase/eslint-plugin-security-rules`, `vite-plugin-pwa > workbox-build > glob` | Dev/build-time tooling only. Upgrade via tooling refresh. |

> Do **not** run blind `bun audit fix --latest` prior to release — several fixes cross major versions (`express` 4→5, `lucide-react` 0→1, etc.).

### 5.2 Outdated Packages (`npm outdated`, 19 packages)

- **Low-risk patch/minor candidates (evaluate in a dedicated maintenance PR)**:
  - `firebase`: `13.4.0` → `13.5.1`
  - `firebase-admin`: `14.6.0` → `14.7.0`
  - `firebase-functions`: `7.4.0` → `7.4.1`
  - `vite`: `8.3.8` → `8.4.5`
  - `@vitejs/plugin-react`: `6.3.0` → `6.4.0`
  - `eslint`: `10.16.0` → `10.17.0`
  - `typescript`: `7.0.2` → `7.1.2`
  - `tsx`: `4.23.15` → `4.23.16`
  - `@types/react`: `19.3.0` → `19.3.4`
  - `autoprefixer`: `10.7.0` → `10.7.1`
- **Major-version jumps (require migration testing, do NOT auto-upgrade)**:
  - `express`: `4.22.3` → `5.3.0` (plus `@types/express` `4.17.25` → `5.0.6`) — breaking route/error-handling semantics.
  - `@types/node`: `22.20.5` → `26.6.12` — keep aligned with `engines.node = "22"`.
  - `@google/genai`: `2.32.0` → `3.12.0` — **currently unreferenced in `src/` and `server.ts`** (candidate for removal if unused).
  - `motion`: `12.43.0` → `15.0.3` — **currently unreferenced in `src/`** (candidate for removal if unused).
  - `dotenv`: `17.4.2` → `18.0.10` (used in `server.ts`).
  - `esbuild`: `0.25.12` → `0.28.2`.
  - `lucide-react`: `0.546.0` → `1.95.0`.
- **Version tag anomaly**: `@firebase/rules-unit-testing` is installed at `6.0.0`, while npm's `latest` dist-tag points to `5.0.2`. Do not downgrade automatically.

### 5.3 Build Warnings (From Phase 7E `npm run build`)
Vite emitted large-chunk warnings (>500 kB minified) on three client bundles:
- `dist/assets/vendor-firebase-*.js` — **686.43 kB** (gzip: `204.77 kB`)
- `dist/assets/index-*.js` — **660.54 kB** (gzip: `180.11 kB`)
- `dist/assets/vendor-locations-*.js` — **656.26 kB** (gzip: `136.01 kB`)

Additional bundle notes:
- Workbox precaches 43 entries totaling **2,615.19 KiB** (`maximumFileSizeToCacheInBytes` is configured to 5 MiB in `vite.config.ts`).
- `dist-functions/index.mjs` compiles cleanly at **482.3 kb** in 52 ms with no warnings.
- Recommended post-launch optimization (non-blocking): lazy-load `country-state-city` (`vendor-locations`) only when onboarding or Settings location selectors mount, and split `ShepherdDeskContext` / Firebase Auth & Firestore imports where practical.
