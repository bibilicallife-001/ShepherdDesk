# ShepherdDesk Operational Documentation

This directory provides deployment, environment, security operations, recovery, release-gating, and technical handover documentation for **ShepherdDesk** (`shepherddesk-ae14a`, Firestore database `(default)`, Cloud Functions v2 region `europe-west2`).

> **Release Status — NOT DEPLOYED (Preparation Only)**
> All Phase 7F work is documentation and read-only auditing. No deployment, Firebase production change, IAM/billing change, `firestore.rules` edit, or GitHub sync was performed.

## Document Index

| Document | Covers |
|---|---|
| [DEPLOYMENT_AND_ENVIRONMENT.md](./DEPLOYMENT_AND_ENVIRONMENT.md) | Firebase Hosting & Cloud Functions v2 architecture, full environment variable reference (no secrets), deployment runbook, Firebase Auth providers & authorized domains, dependency vulnerability & outdated-package audit, build warnings. |
| [OPERATIONS_AND_RECOVERY.md](./OPERATIONS_AND_RECOVERY.md) | Firestore backup/export/import & PITR recovery procedures, monitoring/logging & error diagnosis, incident response playbook, rollback procedures, and disaster recovery plan. |
| [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md) | Production deployment checklist organized into explicit Go/No-Go approval gates. |
| [TECHNICAL_HANDOVER.md](./TECHNICAL_HANDOVER.md) | End-to-end architecture, authority & security model, API endpoint inventory, data collections & indexes, client reliability patterns, testing matrix, and outstanding work. |
| [PHASE_7H_REMEDIATION_PLAN.md](./PHASE_7H_REMEDIATION_PLAN.md) | Read-only diagnosis of all five Firebase/IAM/emulator/auth/backend blockers, least-privilege runtime service account design, Cloud Shell emulator runbook, verified `authorizedDomains` findings, and approval-gated remediation plan. |

Existing root-level security references (kept unchanged):
- `../security_spec.md` — Phase 4 security & authority invariants and adversarial scenarios.
- `../walkthrough.md` — Resolved security audit issues and safeguards summary.
- `../firestore.rules` — Authoritative Firestore Security Rules (unmodified in Phase 7F).
- `../firestore.indexes.json` — Composite Firestore index definitions.

## Initial Read-Only Gap Assessment (Pre-Phase 7F)

Before Phase 7F, the repository contained only `security_spec.md` and `walkthrough.md`. The following operational documentation was missing:
- Hosting, Cloud Functions v2, and standalone Node runtime architecture guide.
- Consolidated client (`VITE_*`) and server environment variable reference.
- Deployment instructions for Hosting, Functions, Firestore rules, and composite indexes.
- Firebase Authentication provider, email verification, and authorized-domain checklist.
- Firestore backup, PITR, export/import, and restoration runbook.
- Monitoring, structured log prefixes, error-code diagnosis, and incident response guide.
- Dependency vulnerability (`bun audit`), outdated-package (`npm outdated`), and Vite bundle-warning review.
- Production release checklist with approval gates.
- Rollback and disaster-recovery procedures.
- Technical handover consolidating architecture, API routes, testing, and open blockers.

## Outstanding Production Blockers

Production deployment **must remain blocked** until all five items below are resolved and verified:

1. **`403 FIRESTORE_RULES_REQUIRED`** on `GET /api/onboarding/session` — requires deploying/syncing the hardened `firestore.rules` on live project `shepherddesk-ae14a`.
2. **`503 SERVICE_UNAVAILABLE`** on Admin-SDK-backed routes — caused by preview runtime service account IAM lacking Firestore access (`7 PERMISSION_DENIED`).
3. **Firestore Emulator verification pending** — `npm run test:rules:emulator` cannot run in the current container because Java is not installed (`NO_JAVA`).
4. **Live Auth verification pending** — interactive end-to-end tests for Email/Password sign-in, email verification completion, and Google Sign-In against deployed Firebase have not been completed.
5. **Live backend endpoint verification pending** — end-to-end authenticated verification of Cloud Functions v2 `/api/**` endpoints on `europe-west2` (including rate-limit Firestore persistence and join-request governance) remains outstanding.
