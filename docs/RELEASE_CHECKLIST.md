# Production Deployment Checklist & Approval Gates

**Project**: ShepherdDesk (`shepherddesk-ae14a`, Firestore `(default)`, region `europe-west2`)  
**Current Overall Status**: **NO-GO — Blocked at Gate 0** (unverified live blockers remain open)

Every gate below requires explicit **Pass** status and named owner sign-off before proceeding to the next gate.

---

## Gate 0 — Resolve Mandatory Release Blockers *(Owner: Platform / Security Lead)*
- [ ] **Blocker 1 — `403 FIRESTORE_RULES_REQUIRED`**: Confirm hardened `firestore.rules` is deployed/synchronized on live `shepherddesk-ae14a` and `GET /api/onboarding/session` returns `200` for verified users.
- [ ] **Blocker 2 — `503 SERVICE_UNAVAILABLE` (Admin SDK IAM)**: Confirm the runtime service account for Cloud Functions v2 (and preview environment if used for testing) holds least-privilege Firestore & Auth permissions (resolving `7 PERMISSION_DENIED`).
- [ ] **Blocker 3 — Firestore Emulator Tests**: Install Java JDK 11+ in CI/release workstation and pass `npm run test:rules:emulator`.
- [ ] **Blocker 4 — Live Authentication Verification**: Interactively verify Email/Password sign-in, email verification completion (including cross-tab detection and token refresh), password reset, and Google Sign-In on a real deployed domain.
- [ ] **Blocker 5 — Live Backend Endpoint Verification**: Verify authenticated Cloud Functions v2 `/api/**` routes on `europe-west2` (session fetch, join-request listing/approval/rejection, tasks create/update/delete, appointments, delegations, notifications mark-read, rate-limiter Firestore store).

**Gate 0 Sign-Off**: `Pending` | Approver: `__________________` | Date: `__________`

---

## Gate 1 — Security, Rules & Data Integrity *(Owner: Security Lead)*
- [ ] `npm run lint:rules` passes with 0 errors.
- [ ] `npm run test:rules:static` passes (`16/16`).
- [ ] `npm run test:rules:emulator` passes against real Firestore Emulator.
- [ ] Confirm `firestore.rules` preserves: default-deny, tenant isolation, PII isolation under `/users/{uid}/private/{docId}`, immutable `auditLogs`/`activityFeed`, Guest isolation, Overseer protection, anti-subdelegation, and no ghost-field injection.
- [ ] Confirm `firebase.json` keeps `Cross-Origin-Opener-Policy: same-origin-allow-popups` and `no-cache` headers for `/sw.js`, `/sw-push.js`, `/registerSW.js`, `/manifest.webmanifest`, `/index.html`.
- [ ] Confirm no secrets, `.env` files, private VAPID keys, or service-account JSON keys exist in Git history or `dist/`.

**Gate 1 Sign-Off**: `Pending` | Approver: `__________________` | Date: `__________`

---

## Gate 2 — Firebase Console, Auth & Environment *(Owner: DevOps / Firebase Admin)*
- [ ] Blaze billing plan active (required for Cloud Functions v2, PITR, GCS exports) with Cloud Billing budget alerts configured (50% / 80% / 100%).
- [ ] Email/Password and Google Sign-In providers enabled in Authentication → Sign-in method.
- [ ] Authorized domains include `shepherddesk-ae14a.web.app`, `shepherddesk-ae14a.firebaseapp.com`, and any custom production domain.
- [ ] OAuth consent screen & email verification template/sender reviewed.
- [ ] All required `VITE_FIREBASE_*` build variables populated from `shepherddesk-ae14a` (no placeholders).
- [ ] `VITE_FIREBASE_VAPID_KEY` set to **public** Web Push certificate key only (if Web Push is enabled).
- [ ] Server env vars (`FIREBASE_PROJECT_ID`, `FIREBASE_FIRESTORE_DATABASE_ID`, `ALLOWED_ORIGINS`) verified; no wildcard `*` in `ALLOWED_ORIGINS`.
- [ ] All composite indexes in `firestore.indexes.json` deployed and showing **Enabled**.

**Gate 2 Sign-Off**: `Pending` | Approver: `__________________` | Date: `__________`

---

## Gate 3 — Code Quality, Build & Dependency Review *(Owner: Tech Lead)*
- [ ] `npm run lint` (`tsc --noEmit`) passes with 0 errors.
- [ ] `npm test` passes (Phase 7E baseline: `25/25` files, `207/207` tests).
- [ ] `npm run build` succeeds (`dist/` PWA + `dist-functions/index.mjs`).
- [ ] Dependency audit (`bun audit` — 8 advisories recorded in `DEPLOYMENT_AND_ENVIRONMENT.md`) reviewed and accepted or patched; `@grpc/grpc-js@1.9.16` risk disposition documented.
- [ ] Bundle size warnings (`vendor-firebase`, `index`, `vendor-locations` > 500 kB) acknowledged and tracked for post-launch optimization.

**Gate 3 Sign-Off**: `Pending` | Approver: `__________________` | Date: `__________`

---

## Gate 4 — Backup, Monitoring & Rollback Readiness *(Owner: Operations Lead)*
- [ ] Firestore 7-day PITR enabled on `(default)`.
- [ ] Scheduled GCS Firestore export bucket provisioned in `europe-west2` (private, versioned, retention + lifecycle policy).
- [ ] At least one restore dry-run verified on a staging database (RTO/RPO recorded).
- [ ] Cloud Monitoring uptime check on `/api/health` (5 min interval) and alerts for `5xx > 1%`, `FIREBASE_CONFIG_ERROR`, and `PERMISSION_DENIED` spikes configured.
- [ ] Previous known-good Git tag and Hosting/Functions rollback steps confirmed with on-call operator (see [OPERATIONS_AND_RECOVERY.md](./OPERATIONS_AND_RECOVERY.md)).

**Gate 4 Sign-Off**: `Pending` | Approver: `__________________` | Date: `__________`

---

## Gate 5 — Staged Rollout & Smoke Verification *(Owner: Release Manager)*
- [ ] Deploy `firestore:rules` and `firestore:indexes`; verify indexes reach `Enabled`.
- [ ] Deploy `functions:api`; confirm `GET /api/health` returns `200 {"ok":true}` with security headers.
- [ ] Deploy Hosting to preview channel (`pre-release`); run smoke checks:
  - [ ] Email/Password sign-up, email verification, sign-in, refresh persistence, sign-out.
  - [ ] Google Sign-In popup (and redirect behavior on popup block).
  - [ ] Cross-tenant isolation check (switching churches resets cached state, modals, drafts, and search).
  - [ ] Overseer join-request review (approve/reject; confirm no join request can create/assign another Church Overseer).
  - [ ] Task create/edit/delete (with confirmation and authorization).
  - [ ] Reports CSV export (empty and populated, formula-injection escaping) & print layout.
  - [ ] Notifications mark-read (including >100 items chunking).
  - [ ] Settings church profile/settings update & persistence.
  - [ ] Offline indicator & PWA install/update prompt check.
- [ ] Promote preview build to live Hosting (`firebase deploy --only hosting`).
- [ ] Remove temporary preview origins from Auth authorized domains and `ALLOWED_ORIGINS` once testing completes.

**Gate 5 Sign-Off**: `Pending` | Approver: `__________________` | Date: `__________`

---

## Gate 6 — Post-Launch Observation (First 24–72 Hours) *(Owner: Operations Lead)*
- [ ] Verify `/api/health` uptime stays green and `5xx` error rate stays below `1%`.
- [ ] Review Cloud Logging for `[API Error]`, `[API Internal Error]`, `[RateLimiter]`, and `[CloudFunction]` entries.
- [ ] Confirm first scheduled Firestore export completes successfully.
- [ ] Monitor Cloud Billing spend against budget alerts.
- [ ] Record final release tag, deploy timestamp, and any follow-up action items (including deferred deletion workflows for Groups, Events, Meetings, Announcements).

**Gate 6 Sign-Off**: `Pending` | Approver: `__________________` | Date: `__________`
