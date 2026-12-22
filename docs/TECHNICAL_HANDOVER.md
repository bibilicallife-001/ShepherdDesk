# ShepherdDesk Technical Handover

## 1. System Overview & Stack
ShepherdDesk is a multi-tenant church leadership and ministry operations Progressive Web App (PWA).

- **Frontend**: React 19, TypeScript (`7.0.2`), Vite 8 (`8.3.8`), Tailwind CSS v4, `lucide-react`, `zod`, `vite-plugin-pwa` (Workbox `generateSW` + `/sw-push.js`).
- **Backend**: Express 4 (`src/server/app.ts`) wrapped for Firebase Cloud Functions v2 (`src/server/cloudFunction.ts` → `dist-functions/index.mjs`, Node 22, region `europe-west2`). Standalone local/Node entry: `server.ts`.
- **Data & Auth**: Firebase Authentication (Email/Password + Google Sign-In) and Cloud Firestore `(default)` on project `shepherddesk-ae14a`.
- **Build & Test**: Vitest 5 (`vitest run`), ESLint 10 (`@firebase/eslint-plugin-security-rules`), `esbuild`, `tsc --noEmit`.

## 2. Authority Hierarchy & Multi-Tenant Security Model
Detailed invariants live in `../security_spec.md` and `../walkthrough.md`.

- **Permanent 6-Tier Hierarchy** (strictly separated from temporary appointments):
  1. `Church Overseer` (highest authority per church; immutable against deletion, demotion, or creation via join requests)
  2. `Assistant Pastor`
  3. `Minister`
  4. `Group Leader`
  5. `Team Leader`
  6. `Team Member`
- **Temporary Scoped Appointments**: `Monthly Service Leader`, `Weekly Service Leader`, `Guest Leader` (with explicit validity dates, permissions, responsibilities, and `Active`/`Completed`/`Cancelled`/`Revoked`/`Replaced` lifecycle).
- **Scoped Delegations**: Stored in `/churches/{churchId}/delegations/{id}`. Subdelegation is blocked unless both `canSubdelegate` and `overseerApprovedSubdelegation` are true and within parent expiry bounds. Revocation takes effect immediately and clears linked UIDs on `services`/`monthlyPlans`.
- **Tenant & PII Isolation**: All church data is scoped under `/churches/{churchId}/*`. Personal PII (email, phone, address) lives under `/users/{uid}/private/{docId}` readable/writable only by `request.auth.uid == uid`.
- **Guest Isolation**: Visiting Guest Leaders can read only explicitly assigned services (`guestLeaderUids`), own appointments (`targetUid`), own tasks (`assigneeUid`), own notifications, and targeted `Selected Leaders` announcements (`targetLeaderUids`).
- **Immutable Audit Trail**: `/churches/{churchId}/auditLogs` and `/churches/{churchId}/activityFeed` reject `update` and `delete`.

## 3. Repository Structure

| Path | Responsibility |
|---|---|
| `src/App.tsx`, `src/main.tsx` | Root app shell, lazy-loaded routes, `ErrorBoundary` wrappers, PWA SW registration (`onOfflineReady`, `onNeedRefresh`, `onRegisterError`). |
| `src/lib/firebase.ts` | Client Firebase initialization, config verification, VAPID key validation, connectivity diagnostics, serialized cache resets. |
| `src/state/AuthContext.tsx` | Auth lifecycle (Email/Password, email verification + forced token refresh retry, Google Sign-In popup/redirect, session recovery via `/api/onboarding/session`). |
| `src/state/ShepherdDeskContext.tsx` | Tenant-scoped workspace state, real-time Firestore listeners, `callAuthorityEndpoint` (fail-closed), surgical rollbacks, chunked notification batching, PWA update toast. |
| `src/utils/optimisticRollback.ts` | Pure helpers: `removeCreatedItem`, `restoreUpdatedItem`, `restoreUpdatedItems`, `restoreDeletedItem`, `chunkItems`, `rollbackIdsBySnapshot`. |
| `src/utils/permissions.ts` | Client-side capability gating (mirrored and enforced server-side and in `firestore.rules`). |
| `src/utils/reportExport.ts` | RFC-4180 CSV export with BOM prefix and CWE-1236 spreadsheet formula-injection neutralization. |
| `src/components/ui/ErrorBoundary.tsx` | App-scope and route-scope crash boundaries with sanitized user-facing messages and `resetKey` auto-recovery. |
| `src/components/leadership/JoinRequestsPanel.tsx` | Overseer join-request queue with stale-response protection, workspace reset, and approve/reject confirmation. |
| `src/hooks/usePWAInstall.ts` | Install prompt manager clearing single-use `deferredPrompt` before awaiting `prompt()`/`userChoice`. |
| `src/repositories/firestore/` | Client Firestore repository adapters (including `firestoreChurchRepository` for profile/settings updates). |
| `src/server/app.ts` | Express API app, strict CORS allowlist, security/no-cache headers, 512 kb JSON limit, centralized error handling. |
| `src/server/cloudFunction.ts` | Cloud Functions v2 `api` entrypoint (`europe-west2`, Node 22, `cors: false`, `512MiB`, `timeoutSeconds: 60`, `maxInstances: 20`). |
| `src/server/firebaseAdmin.ts` | Firebase Admin SDK initialization and strict project/database config validator. |
| `src/server/onboardingService.ts` | Auth verification, session snapshot recovery, onboarding completion, join-request submit/list/decide. |
| `src/server/authorityService.ts` | Transactional permanent position updates, temporary appointments, delegations, revocations, appointment status transitions. |
| `src/server/operationsService.ts`, `workspaceOperationsService.ts` | Server-verified CRUD for leaders, groups, monthly plans, services, checklists, calendar, tasks (including delete), meetings, announcements, reports, notifications, audit logs. |
| `src/server/rateLimiter.ts` | Distributed Firestore rate limiter with bounded in-memory fallback on non-critical routes and fail-closed `503` on critical writes. |

## 4. API Endpoint Surface (`src/server/app.ts`)
All routes accept only `GET` or `POST` (+ `OPTIONS` preflight). Disallowed methods return `405 METHOD_NOT_ALLOWED`. Non-JSON `POST` bodies return `415 UNSUPPORTED_MEDIA_TYPE`. Bodies > `512kb` return `413 PAYLOAD_TOO_LARGE`. Unauthenticated calls to protected endpoints return `401`.

- **Health & Onboarding**: `GET /api/health`, `GET /api/onboarding/session`, `POST /api/onboarding/complete`
- **Membership Governance**: `POST /api/membership/join-request`, `GET /api/membership/join-requests`, `POST /api/membership/join-requests/:requestUid/decision`
- **Authority & Delegations**: `POST /api/authority/positions`, `POST /api/authority/appointments`, `POST /api/authority/appointments/:appointmentId/status`, `POST /api/authority/delegations`, `POST /api/authority/delegations/:delegationId/revoke`, `POST /api/authority/plans/:planId/delegation`
- **Announcements & Notifications**: `POST /api/announcements`, `POST /api/announcements/:announcementId/pin`, `POST /api/notifications/mark-read`
- **Tasks**: `POST /api/tasks`, `POST /api/tasks/:taskId/progress`, `POST /api/tasks/:taskId/update`, `POST /api/tasks/:taskId/delete`
- **Planning & Services**: `POST /api/monthly-plans/ensure`, `POST /api/monthly-plans/:planId/publish`, `POST /api/services`, `POST /api/services/:serviceId/update`, `POST /api/services/:serviceId/checklist/toggle`, `POST /api/services/:serviceId/checklist/add`
- **Calendar, Meetings, Groups, Leaders**: `POST /api/calendar-events`, `POST /api/calendar-events/:eventId/update`, `POST /api/meetings`, `POST /api/meetings/:meetingId/update`, `POST /api/groups`, `POST /api/groups/:groupId/update`, `POST /api/groups/:groupId/activities`, `POST /api/leaders`, `POST /api/leaders/:leaderId/update`
- **Reports, Workflow & Audit**: `POST /api/reports`, `POST /api/operations/workflow-event`, `POST /api/audit/denied`

## 5. Firestore Collections & Indexes
- **Root collections**: `/users/{uid}` (with subcollections `private/{docId}` and `memberships/{churchId}`), `/churches/{churchId}`.
- **Church subcollections**: `members`, `settings`, `leaders`, `groups` (`members`), `monthlyPlans`, `appointments`, `delegations`, `services`, `calendarEvents`, `tasks`, `meetings`, `announcements`, `notifications`, `activityFeed`, `reports`, `auditLogs`, `invitations`, `joinRequests`.
- **Composite indexes (`firestore.indexes.json`)**:
  1. `announcements`: `audience ASC`, `targetLeaderUids CONTAINS`.
  2. `appointments`: `appointmentType ASC`, `targetUid ASC`.

## 6. Key Reliability & UX Patterns (Phases 7C–7E)
- **Fail-Closed Client RPC**: `callAuthorityEndpoint` requires active auth/persistence and valid ID token (with one `401` refresh retry) and returns `{ ok: false }` on any error.
- **Church Profile & Settings (Phase 7E Decision 1)**: Retained on `firestoreChurchRepository` client path with input validation and surgical per-workspace rollback preserving local `notificationPreferences`.
- **Deletion Scope (Phase 7E Decision 2)**: Server-verified deletion is implemented for **Tasks only**. Deletion of Groups, Events, Meetings, and Announcements is intentionally deferred until live IAM and rules blockers are resolved.
- **Surgical Optimistic Rollbacks**: Zero whole-array `prev*Snapshot` or `prevWorkspaces` rollbacks remain in `ShepherdDeskContext.tsx`.
- **Chunked Notification Updates**: `markAllNotificationsRead` processes all unread items in chunks of `100` with partial-failure rollback of only failed chunks.
- **Multi-Tenant UI Isolation**: All 13 pages, `AppShell`, `NotificationDropdown`, and `JoinRequestsPanel` reset local transient state (filters, selections, modals, drafts) on `activeChurch.id`.
- **Offline & PWA**: Firestore uses `experimentalAutoDetectLongPolling` and persistent multi-tab cache; Service Worker excludes `/api/*` and `/__*`; `main.tsx` broadcasts update-available events to the toast queue.

## 7. Verification Baseline (As of Phase 7E / Phase 7F)
- TypeScript (`npm run lint`): **Passed (0 errors)**
- Unit & Integration Tests (`npm test`): **25/25 files, 207/207 tests passed**
- Static Firestore Rules Tests (`npm run test:rules:static`): **16/16 passed**
- Firestore Rules Lint (`npm run lint:rules`): **Passed (0 errors)**
- Production Build (`npm run build`): **Passed** (`dist/` PWA 43 precached entries / 2,615.19 KiB; `dist-functions/index.mjs` 482.3 kb)
- Firestore Emulator Suite (`npm run test:rules:emulator`): **Not executed (`NO_JAVA`)**

## 8. Outstanding Blockers & Recommended Post-Launch Backlog
### Blockers (Must Clear Before Production Deploy)
1. `403 FIRESTORE_RULES_REQUIRED` on `/api/onboarding/session`.
2. `503 SERVICE_UNAVAILABLE` from preview Admin SDK IAM (`7 PERMISSION_DENIED`).
3. Firestore Emulator execution blocked by missing Java JDK.
4. Live Email/Password, email verification, and Google Sign-In verification pending.
5. Live backend endpoint verification on Cloud Functions v2 pending.

### Post-Launch Backlog (Non-Blocking)
- Implement deletion workflows for Groups, Calendar Events, Meetings, and Announcements (once Admin IAM and rules blockers are live-verified).
- Split/lazy-load `country-state-city` (`vendor-locations`, 656.26 kB) and review `vendor-firebase` (686.43 kB) and `index` (660.54 kB) chunk sizes.
- Remove unused dependencies (`@google/genai`, `motion`) if confirmed unneeded, and address transitive vulnerabilities (`@grpc/grpc-js@1.9.16`, build-time `cross-spawn`/`glob`/`minimatch`) in a tested upgrade branch.
- Standardize lockfile strategy (add CI check for `bun audit` since repo uses `bun.lock` rather than `package-lock.json`).
