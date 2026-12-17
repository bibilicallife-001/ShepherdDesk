# Security Summary

**Reviewed Files**: 31
**Issues Resolved**: 14

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Church Overseer Deletion & Status Lock | `firestore.rules` | 1520, 1656 | Overseer `leaders` doc could be deleted by Overseer, Overseer membership could be marked `Suspended`/`Revoked`, `Group Leader` could edit Overseer `assignmentHistory`, and a duplicate Overseer leader doc could be created. | High | Fixed | Blocked deleting `Church Overseer` leader profiles, locked `status == 'Active'` and `activeStatus == 'Active'` for `Church Overseer`, restricted `leaders` creation to primary `overseerUid`, and blocked non-Overseer writes to Overseer leader records. |
| Delegation Authorities Array Bypass | `firestore.rules` | 847, 1848 | `isValidDelegationRecord` checked only list length and `authority`, allowing a non-Overseer to place Overseer-reserved privileges inside the `authorities` array on creation. | High | Fixed | Validated every item in `authorities`, required `authority in authorities` and `startDate <= expiryDate`, and blocked `APPOINT_WEEKLY_LEADERS`, `APPOINT_GUEST_LEADERS`, and `MANAGE_SERVICE_SCHEDULE` across both `authority` and `authorities` for non-Overseers. |
| Delegation Post-Revocation Mutation | `firestore.rules` | 1861 | Delegators could update `authorities`, `scopeType`, `scopeId`, or flip a `Revoked` delegation back to `Active`. | High | Fixed | Locked `authority`, `authorities`, `scopeType`, `scopeId`, and `startDate` as immutable on update, required `existing().status == 'Active'`, and restricted non-Overseer delegators to revocation fields only. |
| Non-Transactional Server Authority & REST Sync Gap | `src/server/authorityService.ts` | 489 | Server mutations used non-transactional reads before batch writes, REST fallback missed updating `users/{uid}/memberships/{churchId}` on position changes, and `restListCollection` silently returned `[]` on errors. | High | Fixed | Converted all five authority handlers to `adminDb.runTransaction`, added `users/{uid}/memberships/{churchId}` updates and `updateTime`/`exists` preconditions in REST fallback, and made `restListCollection` throw on error responses. |
| Subdelegation & Cross-Church Scope Validation | `src/server/authorityService.ts`, `src/utils/permissions.ts` | 465, 922 | `canDelegateAuthority` checked only `overseerApprovedSubdelegation` without `canSubdelegate` or expiry bounds, and server delegation creation did not verify `scopeId` ownership or delegatee active membership. | High | Fixed | Required both `canSubdelegate` and `overseerApprovedSubdelegation`, enforced `expiryDate <= parent.expiryDate`, verified `scopeId` exists inside the active `churchId`, and confirmed delegatee `Active` non-Guest membership. |
| Appointment Status Validation & Resurrection | `src/server/authorityService.ts`, `firestore.rules` | 1810, 773 | `updateAppointmentStatusOnServer` accepted unvalidated `status`/`churchId`/`appointmentId`, and `appointments` rules allowed modifying closed appointments or `planId`/`serviceId`. | High | Fixed | Added strict Zod schemas (`appointmentStatusUpdateSchema`, `delegationRevokeSchema`), locked closed appointments against reactivation, and locked `appointmentType`, `targetLeaderId`, `planId`, `serviceId`, and `appointedByUid` on updates. |
| Stale Guest / Weekly Access After Revocation | `src/server/authorityService.ts`, `src/state/ShepherdDeskContext.tsx` | 2650, 865 | Revoking or cancelling an appointment left the target leader's `uid` inside `services/{id}.guestLeaderUids` / `weeklyLeaderUid` or `monthlyPlans/{id}.monthlyLeaderUid` in Firestore. | High | Fixed | Synchronized clearing of `guestLeaderIds`/`guestLeaderUids`, `weeklyLeaderId`/`weeklyLeaderUid`, and `monthlyLeaderId`/`monthlyLeaderUid` inside server transactions and client batch persistence on revocation/cancellation. |
| Guest Reading Untargeted Selected-Leader Announcements | `firestore.rules`, `src/state/ShepherdDeskContext.tsx` | 2080, 554 | Any active Guest could read all `'Selected Leaders'` announcements because rules did not verify the caller's `uid` was targeted. | Medium | Fixed | Added `targetLeaderUids` to `Announcement`, enforced `request.auth.uid in existing().targetLeaderUids` in `firestore.rules`, and scoped Guest queries with `where('targetLeaderUids', 'array-contains', actorUid)`. |
| Cross-User Notification Mutation | `firestore.rules` | 2137 | `notifications` `allow update` allowed any active member (including Guests) to mark another member's notification as read. | Medium | Fixed | Added ownership checks requiring `existing().recipientUid == request.auth.uid` (or non-Guest unaddressed church notifications) on `update`. |
| Guest Audit Log Action Restriction | `firestore.rules` | 2207 | `auditLogs` `allow create` permitted Guests to create audit records with arbitrary `action` names. | Low | Fixed | Restricted Guest audit log creation strictly to `incoming().action == 'AUTHORITY_ACTION_DENIED'`. |
| Service Creation UID Field Guard | `firestore.rules` | 1900 | `services` `allow create` checked `weeklyLeaderId` and `guestLeaderIds` against delegation flags without also checking `weeklyLeaderUid` and `guestLeaderUids`. | Medium | Fixed | Required both `*Id` and `*Uid` fields to be empty unless the corresponding Weekly or Guest appointment delegation is active. |
| Client Optimistic Position Rollback | `src/state/ShepherdDeskContext.tsx` | 1402 | `updateLeaderPermanentPosition` applied optimistic state updates without reverting if `/api/authority/positions` rejected the request. | Low | Fixed | Returned a boolean from `syncAuthorityEndpoint` and rolled back local leader state when the backend rejects a position update. |
| Workspace Profile & Settings Optimistic Rollback | `src/state/ShepherdDeskContext.tsx` | 1416 | `updateChurchProfile` and `updateChurchSettings` pushed a success toast immediately and did not revert optimistic `workspaces` state if Firestore rejected the write. | Medium | Fixed | Captured a pre-mutation `workspaces` snapshot, gated success toasts on `persistAsync` resolution, and rolled back local `workspaces` state on write failure. |
| Duplicate Hierarchy Display & Non-Persistent Role Form | `src/pages/SettingsPage.tsx` | 455 | Settings rendered Tiers 2–6 twice as "Custom Operational Sub-Roles" and allowed submitting `hierarchyTiers` updates that were ignored by `churchRepository.updateSettings` and forbidden by `firestore.rules`. | Low | Fixed | Removed the duplicate custom sub-role list and non-persistent "Add Role" form so Settings accurately reflects the standardized six-tier server-enforced hierarchy. |
| Production Rules Deployment & Console Verification | `firestore.rules` | 1 | Updated `firestore.rules` must be deployed to `shepherddesk-ae14a` and live Firebase Console / Emulator verification cannot run locally because Java runtime is absent. | High | Needs Follow-Up | Deploy hardened `firestore.rules` and `firestore.indexes.json` to Firebase project `shepherddesk-ae14a` and verify Firebase Authentication providers and authorized domains in the Firebase Console before production use. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firebase Token Verification | `src/server/onboardingService.ts`, `src/server/firebaseAdmin.ts` | Verifies Bearer Firebase ID tokens and `email_verified` claims server-side before evaluating membership or executing mutations. |
| Tenant & PII Isolation | `firestore.rules`, `src/repositories/firestore/firestoreHelpers.ts` | Default-deny rules isolate every `/churches/{churchId}` subcollection by active membership and restrict `/users/{uid}/private/profile` to `request.auth.uid == uid`. |
| Immutable Audit Trail | `firestore.rules`, `src/server/authorityService.ts` | `auditLogs` and `activityFeed` forbid `update` and `delete`; sensitive mutations write audit records in the same atomic transaction or commit batch. |
| Server-Side Role Lookup | `src/server/authorityService.ts` | Authority decisions load the caller's role from `churches/{churchId}/members/{uid}` rather than trusting frontend role claims. |

## PoC Verification

### Assistant Pastor Delegation Privilege Escalation via `authorities` Array

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Element Validation in Authority Delegation Rules |
| Impact | High |
| Affected File | `firestore.rules:849, 1848` |
| Test Scenario | Direct Firestore write by an Assistant Pastor submitting `authority: 'ASSIGN_TASKS'` with `authorities: ['ASSIGN_TASKS', 'APPOINT_WEEKLY_LEADERS']` |

#### How It Was Fixed
Added `.hasOnly(...)` element validation and `data.authority in data.authorities` inside `isValidDelegationRecord`, and added `!incoming().authorities.hasAny(['APPOINT_WEEKLY_LEADERS', 'APPOINT_GUEST_LEADERS', 'MANAGE_SERVICE_SCHEDULE'])` to the non-Overseer `allow create` rule on `/churches/{churchId}/delegations/{delegationId}`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Direct `create` arrives at `match /delegations/{delegationId}` | Enters `allow create` rule |
| 2 | `isChurchOverseer(churchId)` evaluates `false`; falls through to `isOverseerOrAssistantPastor(churchId)` | Evaluates Assistant Pastor branch |
| 3 | `!incoming().authorities.hasAny(['APPOINT_WEEKLY_LEADERS', 'APPOINT_GUEST_LEADERS', 'MANAGE_SERVICE_SCHEDULE'])` evaluates `false` | **Rejected (`PERMISSION_DENIED`)** |

#### Conclusion
**Fix Verified** - An Assistant Pastor can no longer smuggle Overseer-reserved appointment authorities inside the `authorities` list on delegation creation.

### Revoked Guest Leader Retaining Service Access in `guestLeaderUids`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Incomplete Revocation State Cleanup Across Linked Documents |
| Impact | High |
| Affected File | `src/server/authorityService.ts:965`, `src/state/ShepherdDeskContext.tsx:2740` |
| Test Scenario | Church Overseer revokes an active `Guest Leader` appointment via `/api/authority/appointments/:appointmentId/status` or `cancelOrRevokeAppointment` and the revoked Guest queries `services` by `guestLeaderUids` |

#### How It Was Fixed
Updated `updateAppointmentStatusOnServer` (both Admin SDK transaction and REST fallback commit) and `cancelOrRevokeAppointment` to atomically remove the revoked Guest's `leaderId` and `uid` from `guestLeaderIds` and `guestLeaderUids` on the linked `services/{serviceId}` document in Firestore.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Revocation request passes `appointmentStatusUpdateSchema` (`status: 'Revoked'`) at `src/server/authorityService.ts:920` | Enters transaction |
| 2 | Transaction validates Overseer or delegated Monthly Leader authority and `existingAppt.status === 'Active'` | Authority verified |
| 3 | Transaction updates `appointments/{id}` to `Revoked` AND removes `targetLeaderId`/`targetUid` from `services/{serviceId}.guestLeaderIds` / `guestLeaderUids` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Revoking a Guest Leader appointment immediately removes both the appointment status and the service `guestLeaderUids` entry so direct Firestore queries stop matching.

### Cross-Church Scope Spoofing & Reactivation on Authority Endpoints

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Scope Ownership Check & Unvalidated Status Parameter |
| Impact | High |
| Affected File | `src/server/authorityService.ts:905, 1140` |
| Test Scenario | POST `/api/authority/delegations` with `scopeType: 'Service'`, `scopeId: 'foreign-church-svc'`, or POST `/api/authority/appointments/appt-1/status` with `status: 'Active'` |

#### How It Was Fixed
Added `appointmentStatusUpdateSchema` restricting `status` to `'Cancelled' | 'Revoked' | 'Completed'` and validating path IDs with `VALID_ID_REGEX`, and updated `createDelegationOnServer` to check inside the Firestore transaction that `scopeId` exists inside the caller's active `churchId` before writing.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Payload arrives at `/api/authority/appointments/:appointmentId/status` or `/api/authority/delegations` | Enters service handler |
| 2 | `appointmentStatusUpdateSchema.safeParse` rejects `status: 'Active'` (HTTP `400`); `createDelegationOnServer` checks `scopeSnap?.exists` and `evaluateDelegationPolicy` returns `SCOPE_NOT_FOUND` (HTTP `403`) | Rejected before write |
| 3 | Denied delegation attempts are written to `churches/{churchId}/auditLogs` with `AUTHORITY_ACTION_DENIED` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Foreign-church scope references and closed-appointment reactivation payloads are rejected before any Firestore write occurs.

### Workspace Profile & Settings Failure Rollback

#### Summary
| Field | Value |
|---|---|
| Issue Type | Optimistic UI State Without Rollback on Persistence Failure |
| Impact | Medium |
| Affected File | `src/state/ShepherdDeskContext.tsx:1416` |
| Test Scenario | Trigger `updateChurchProfile` and `updateChurchSettings` when `firestoreChurchRepository.updateWorkspace` / `updateSettings` rejects with permission-denied |

#### How It Was Fixed
Snapshotted `workspaces` before updating state, waited for `persistAsync` completion before pushing the confirmation toast, and restored the prior workspace snapshot on persistence rejection (preserving local user notification preference updates when applicable).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `updateChurchProfile` / `updateChurchSettings` snapshots `workspaces` and applies optimistic UI update | Pre-write state captured |
| 2 | `firestoreChurchRepository.updateWorkspace` / `updateSettings` rejects; `persistAsync` surfaces error and resolves `false` | Persistence failure caught |
| 3 | `.then((ok) => ...)` restores `prevWorkspaces` and skips the success toast | **Handled Safely** |

#### Conclusion
**Fix Verified** - Failed church profile or governance preference writes no longer leave stale unpersisted values or misleading confirmation toasts in client state.
