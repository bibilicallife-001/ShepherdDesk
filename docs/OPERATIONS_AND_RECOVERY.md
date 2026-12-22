# Operations, Monitoring, Backup & Recovery Plan

## 1. Firestore Backup, Export, Restore & PITR Procedures

ShepherdDesk stores authoritative church governance data in Cloud Firestore `(default)` on project `shepherddesk-ae14a`. **No production backups or PITR changes have been enabled in Phase 7F** — operators must configure them before launch (see [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md)).

### 1.1 Recommended Protection Tiers (To Configure Prior to Launch)
1. **Point-in-Time Recovery (PITR)** *(requires Blaze plan)*: Enable 7-day PITR on `(default)` in Google Cloud Console → Firestore → Backups / PITR for fine-grained recovery down to minute granularity.
2. **Scheduled Managed Exports to GCS**: Create a dedicated, versioned, region-matched (`europe-west2`) Cloud Storage bucket (e.g., `gs://shepherddesk-ae14a-firestore-backups`) with uniform bucket-level access, retention policy, and lifecycle expiry (e.g., 30 days daily, 12 months monthly). Do **not** make the bucket public.
3. **Backup IAM Least Privilege**: Grant backup/export automation only `roles/datastore.importExportAdmin` and bucket write permissions (`roles/storage.objectCreator`). Never grant `roles/owner` to scheduled jobs.

### 1.2 On-Demand Export Command (Reference Only)
```bash
# Export full Firestore database to a timestamped prefix (do not run until bucket exists & approved)
gcloud firestore export gs://shepherddesk-ae14a-firestore-backups/manual/$(date -u +%Y%m%dT%H%M%SZ) \
  --project=shepherddesk-ae14a \
  --database='(default)'
```
For targeted recovery exports, pass `--collection-ids=churches,users`.

### 1.3 Restoration Procedure (Controlled Recovery)
> **Warning**: Importing over an active `(default)` database overwrites documents with matching IDs. **Always restore to a temporary staging database first** whenever possible to verify document integrity before touching production.

1. Announce maintenance window / pause write traffic (or deploy a maintenance response if severe corruption occurred).
2. Identify the clean export prefix or PITR timestamp prior to the incident.
3. **Verify backup integrity** in a separate test/staging database:
   ```bash
   gcloud firestore import gs://shepherddesk-ae14a-firestore-backups/<TIMESTAMP_PREFIX> \
     --project=shepherddesk-ae14a \
     --database=<STAGING_DB_ID>
   ```
4. Validate counts and invariants: `churches/{churchId}/members`, `users/{uid}/memberships/{churchId}`, `leaders`, `monthlyPlans`, `appointments`, `delegations`, `services`, `tasks`, and `auditLogs`.
5. Only after verification and incident-owner sign-off, restore targeted collections (using `--collection-ids`) or perform the approved production import.
6. Confirm indexes (`firestore.indexes.json`) and rules (`firestore.rules`) match the restored schema.
7. Re-run Gate 5 smoke verification before reopening user traffic.

### 1.4 Backup Verification Drills
Run a quarterly restore drill into an isolated database/project and record: backup timestamp, restore duration (actual RTO), latest recovered record timestamp (actual RPO), and integrity spot-check result.

---

## 2. Monitoring, Logging & Error Diagnosis

### 2.1 Existing Structured Log Prefixes
All backend logs avoid printing passwords, ID tokens, or raw PII payloads.

| Prefix | Source | Meaning & Severity |
|---|---|---|
| `[CloudFunction] Invalid server Firebase configuration.` | `src/server/cloudFunction.ts` | Fatal misconfiguration (`503 FIREBASE_CONFIG_ERROR`). Check `FIREBASE_PROJECT_ID`, `FIREBASE_CONFIG`, `FIREBASE_FIRESTORE_DATABASE_ID`. |
| `[Health] Firebase server configuration check failed.` | `src/server/app.ts` | `/api/health` returned `503 misconfigured`. |
| `[Config] ...` | `src/server/onboardingService.ts` | Project/database mismatch or malformed `FIREBASE_CONFIG` JSON. |
| `[API Error] {...}` | `src/server/app.ts` | Structured JSON containing `method`, `path`, `status`, `code`, and optional `denialCategory`, `firestoreOperation`, `firestorePathPattern`. |
| `[API Internal Error] {...}` | `src/server/app.ts` | Unhandled `500 INTERNAL_ERROR` with `method`, `path`, `errorCode`. |
| `[onboardingService] Firestore REST 403 on GET` | `src/server/onboardingService.ts` | Caller-scoped Firestore REST access denied (includes `pathPattern`, `runQueryAttempted`, `runQueryStatus`, `directMembershipFallbackAttempted`, `directMembershipFallbackStatus`). |
| `[onboardingService] Join-request governance backend unavailable` | `src/server/onboardingService.ts` | Admin SDK failed (commonly `7 PERMISSION_DENIED` IAM or transient outage) — endpoint fails closed with `503 SERVICE_UNAVAILABLE`. |
| `[authorityService] Firestore REST ... error` | `src/server/authorityService.ts` | REST fallback failure with HTTP status code. |
| `[operationsService]` / `[workspaceOperationsService] Admin Firestore unavailable` | `src/server/*.ts` | Admin SDK unavailable or transient failure. |
| `[RateLimiter] ...` | `src/server/rateLimiter.ts` | Rate-limit store fallback to bounded in-memory limiter, or `429` authenticated/IP limit exceeded. |
| `[ErrorBoundary] {...}` | `src/components/ui/ErrorBoundary.tsx` | Client render crash caught by app/route boundary (`scope`, `name`, `hasComponentStack`). |

### 2.2 Common Error Code Diagnosis Table

| HTTP Status | Code | Typical Root Cause | Immediate Diagnostic Action |
|---|---|---|---|
| `401` | `UNAUTHENTICATED` | Missing, expired, or revoked Bearer Firebase ID token. | Verify client calls `getIdToken(true)` retry; check system clock skew & Firebase Auth project match. |
| `403` | `EMAIL_NOT_VERIFIED` | Token `email_verified` claim is false. | Have user complete email verification, refresh token (`getIdToken(true)`), and confirm `AuthContext` retry path. |
| `403` | `FIRESTORE_RULES_REQUIRED` | Deployed Firestore rules denied caller REST read on `users/{uid}` or `users/{uid}/memberships/{churchId}`. | Compare live deployed rules with `firestore.rules`; check `diagnostics.firestorePathPattern` and `runQueryStatus`. |
| `403` | `CORS_FORBIDDEN` | Request `Origin` not in allowlist. | Verify origin uses `https://` and matches `ALLOWED_ORIGINS` or `APP_URL`. |
| `405` | `METHOD_NOT_ALLOWED` | Wrong HTTP verb (all routes allow only `GET` or `POST` + `OPTIONS`). | Inspect caller request method against [TECHNICAL_HANDOVER.md](./TECHNICAL_HANDOVER.md). |
| `413` | `PAYLOAD_TOO_LARGE` | Request body exceeds `512kb` JSON limit. | Check client payload size / batch chunking. |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | `POST` body sent without `Content-Type: application/json`. | Fix caller headers. |
| `429` | Rate limit exceeded | Policy threshold hit (`src/server/rateLimiter.ts`). | Inspect `Retry-After` header and `[RateLimiter]` logs; distinguish abuse from client retry loops. |
| `503` | `SERVICE_UNAVAILABLE` | Admin SDK lacks Firestore IAM (`7 PERMISSION_DENIED`) or backend temporarily unreachable. | Check Cloud Functions runtime service account IAM roles and Cloud Firestore status. |
| `503` | `RATE_LIMIT_UNAVAILABLE` | Fail-closed rate-limit store error on critical endpoints (`onboardingComplete`, `joinRequest`, `authorityWrite`). | Check Firestore availability & Admin SDK permissions. |
| `503` | `FIREBASE_CONFIG_ERROR` | Server project/database mismatch or malformed `FIREBASE_CONFIG`. | Check Cloud Functions environment configuration. |

### 2.3 Recommended Alerting Rules (Configure in Google Cloud Monitoring)
- **Availability**: Uptime check on `https://shepherddesk-ae14a.web.app/api/health` every 5 minutes (alert on 2 consecutive non-200 responses).
- **Server Errors**: Alert if Cloud Function `api` `5xx` rate exceeds `1%` over 5 minutes or any `FIREBASE_CONFIG_ERROR` occurs.
- **Permission Denials**: Alert on spikes in `[onboardingService] Join-request governance backend unavailable` or `Firestore REST 403`.
- **Billing / Runaway Traffic**: Set Cloud Billing budget alerts at 50%, 80%, and 100%, and monitor `api` instance count against `maxInstances: 20`.
- **Auth Anomalies**: Monitor Firebase Authentication logs for abnormal sign-up or password-reset spikes.

---

## 3. Incident Response Playbook

| Severity | Definition | Target Initial Response | Example Scenarios |
|---|---|---|---|
| **SEV-1 (Critical)** | Complete outage, cross-tenant data exposure, or confirmed unauthorized privilege escalation. | Immediate (<15 min) | `api` down globally; `firestore.rules` leak; Overseer takeover attempt succeeding. |
| **SEV-2 (High)** | Core workflow blocked for a subset of users (auth, onboarding, appointments, tasks). | <1 hour | `403 FIRESTORE_RULES_REQUIRED`; `503 SERVICE_UNAVAILABLE`; Google Sign-In broken on live domain. |
| **SEV-3 (Medium)** | Degraded non-critical feature or partial failure with safe fallback. | Next business day | Push notifications failing; CSV export glitch; rate-limiter falling back to in-memory. |
| **SEV-4 (Low)** | Cosmetic UI issue or documentation gap. | Scheduled backlog | Minor layout overflow; outdated dev dependency. |

### Response Workflow
1. **Triage & Contain**: Assign an incident lead; determine severity; if a security or cross-tenant breach is suspected, immediately roll back the offending release and revoke compromised sessions/tokens via Firebase Admin Auth (`revokeRefreshTokens`).
2. **Diagnose**: Pull structured logs from Cloud Logging (`resource.type="cloud_run_revision"` or `cloud_function`, filter `severity>=WARNING`), check `/api/health`, and correlate HTTP `code` and `diagnostics.firestorePathPattern`.
3. **Remediate**: Apply a surgical fix or execute rollback (Section 4). Never weaken `firestore.rules`, bypass email verification, or add wildcard CORS as a quick fix.
4. **Verify**: Run smoke checks across sign-in, session fetch, tenant isolation, and affected workflow.
5. **Post-Incident Review**: Document timeline, root cause, affected tenants (if any), permanent fix, and regression test added.

---

## 4. Rollback Procedures

| Component | Rollback Method | Notes |
|---|---|---|
| **Firebase Hosting** | Firebase Console → Hosting → Release History → **Roll back** to previous release. | Instant global edge revert. Note: users with cached `sw.js` pick up the reverted bundle on next refresh because `/sw.js` and `/index.html` send `no-cache, no-store, must-revalidate`. |
| **Cloud Functions v2 (`api`)** | Re-deploy previous known-good Git commit (`firebase deploy --only functions:api --project shepherddesk-ae14a`), or route traffic to the previous Cloud Run revision in Cloud Console → Cloud Run → `api` → Revisions. | Traffic splitting / revision revert restores service in seconds without rebuilding. |
| **Firestore Security Rules** | Firebase Console → Firestore → Rules → **History** → restore previous release (or deploy previous commit's `firestore.rules`). | Takes effect within ~1 minute. **Never** roll back to an overly permissive rule set. |
| **Firestore Indexes** | Re-deploy previous `firestore.indexes.json` (do not delete active indexes needed by the rolled-back app version). | Keep additive indexes until all older clients are retired. |
| **Client PWA Stuck Cache** | Ensure Hosting serves `no-cache` headers on `/sw.js` and `/index.html`; advise affected user to hard-refresh or unregister the service worker once. | `main.tsx` emits `shepherddesk:pwa-update-available` toast when `onNeedRefresh` fires. |

---

## 5. Disaster Recovery (DR) Plan

### Target Objectives (Proposed — Confirm with Project Owner Before Launch)
- **RPO (Recovery Point Objective)**: `<= 1 hour` with PITR enabled (7-day window); `<= 24 hours` with daily GCS exports as secondary defense.
- **RTO (Recovery Time Objective)**: `<= 2 hours` for Hosting/Functions redeploy; `<= 4 hours` for full Firestore database restore and verification.

### Failure Scenarios & Recovery Paths
1. **Accidental Data Deletion / Bad Migration**: Restore from PITR (if within 7 days) or latest GCS export to a staging database first, diff affected church documents, and selectively import back.
2. **Region Disruption (`europe-west2`)**: Hosting is globally replicated. Redeploy Cloud Function `api` to a secondary region (updating `CLOUD_FUNCTION_REGION` and `firebase.json` rewrite) only if GCP confirms prolonged regional outage; note Firestore `(default)` remains pinned to its creation region unless multi-region was selected at database creation.
3. **Compromised Operator Account / Bad Deploy**: Revoke credentials in Google Cloud IAM, rotate exposed secrets, inspect Cloud Audit Logs for unauthorized changes, roll back Hosting/Functions/Rules to last known-good signed commit.
4. **Source Repository Loss**: Maintain protected remote repository backups and verified build/config documentation (excluding `.env` and secrets).
