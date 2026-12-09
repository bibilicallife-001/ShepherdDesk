# ShepherdDesk Phase 4 Security & Authority Specification

## 1. Core Data & Authority Invariants
1. **Tenant Isolation**: Every `/churches/{churchId}` document and subcollection (`members`, `settings`, `leaders`, `groups`, `groups/{groupId}/members`, `monthlyPlans`, `appointments`, `delegations`, `services`, `calendarEvents`, `tasks`, `meetings`, `announcements`, `notifications`, `activityFeed`, `reports`, `auditLogs`, `invitations`, `joinRequests`) is readable only by verified active members of `{churchId}` (with `auditLogs` and `invitations` restricted to `Church Overseer`, `delegations` restricted to non-Guest members, and `reports` restricted to senior leadership).
2. **PII Isolation**: User email, international phone number, and personal residential address live strictly under `/users/{uid}/private/{docId}` and are readable/writable only by `request.auth.uid == uid`.
3. **Permanent 6-Tier Hierarchy Protection**:
   - The Church Overseer is the highest operational authority within each church; no role may be placed above the Church Overseer.
   - `/churches/{churchId}/members/{uid}` permits `Church Overseer` creation ONLY during atomic initial bootstrap of a non-existent church (`!exists(/churches/{churchId})` + `overseerUid == request.auth.uid`).
   - Non-Overseers cannot update `permanentPosition` or `status` on any member or leader document, and cannot promote or demote a `Church Overseer`.
4. **Scoped Temporary Appointments & Month Boundaries**:
   - Permanent hierarchy positions (`Church Overseer` -> `Assistant Pastor` -> `Minister` -> `Group Leader` -> `Team Leader` -> `Team Member`) remain strictly separate from temporary appointments (`Monthly Service Leader`, `Weekly Service Leader`, `Guest Leader`).
   - Monthly Service Leaders cannot appoint Weekly Service Leaders unless explicitly authorized (`delegatedWeeklyAuthority == true` or active `DelegationRecord`), and Weekly appointments cannot fall outside the assigned month or overlap conflicting same-day service time windows.
   - Appointments support explicit `validFrom`, optional `validUntil`, explicit permissions/responsibilities, and `Active` / `Completed` / `Cancelled` / `Revoked` / `Replaced` lifecycle transitions.
5. **First-Class Scoped Delegations & Anti-Subdelegation**:
   - `/churches/{churchId}/delegations/{delegationId}` stores delegator, delegatee, explicit authority/authorities, scope type (`Church-wide`, `Monthly Cycle`, `Service`, `Ministry Group`), start/expiry dates, status (`Active`, `Revoked`, `Expired`), revocation metadata, and `canSubdelegate` / `overseerApprovedSubdelegation` flags.
   - Subdelegation (`canSubdelegate == true`) is blocked unless `overseerApprovedSubdelegation == true` and approved by the Church Overseer.
   - Revocation takes effect immediately; expired delegations cease authorizing actions.
6. **Strict Guest Leader Isolation**:
   - Visiting `Guest` accounts cannot read or list the full leadership directory (`leaders`), ministry groups (`groups`), monthly service plans (`monthlyPlans`), delegations (`delegations`), meetings (`meetings`), operational reports (`reports`), or activity feeds (`activityFeed`).
   - Guests can only read their own explicitly assigned `services` (`request.auth.uid in guestLeaderUids`), their own `appointments` (`targetUid == request.auth.uid`), their own assigned `tasks` (`assigneeUid == request.auth.uid`), their own `notifications`, and `Selected Leaders` announcements targeting them.
7. **Immutable Audit Trail**: `/churches/{churchId}/auditLogs/{logId}` records all permanent position changes, appointments, delegations, revocations, and denied sensitive attempts, and cannot be updated or deleted.

## 2. Adversarial Invariants (Dirty Dozen + Phase 4 Extensions)
1. **Unauthenticated read/write**: Rejected with `PERMISSION_DENIED` across every root and tenant subcollection.
2. **Cross-user PII scrape**: User `u2` cannot read or write `/users/u1/private/profile`.
3. **Cross-church operational read/write**: Verified Overseer of `church-A` cannot read or mutate `/churches/church-B/{collection}/{id}`.
4. **Self-assign / Promote to Church Overseer**: Rejected (`!exists(churchPath(churchId))` & Overseer immutability).
5. **Non-Overseer permanent position modification**: Active Assistant Pastor or Team Member cannot change `permanentPosition` on `members` or `leaders`.
6. **Un-delegated Weekly/Guest appointment**: Monthly Leader without explicit delegation cannot create Weekly or Guest appointments or reassign `weeklyLeaderId`.
7. **Unauthorized subdelegation escalation**: Non-Overseer creating a delegation with `canSubdelegate == true` or Overseer-reserved service-appointment authorities is denied (`PERMISSION_DENIED`).
8. **Out-of-month or conflicting Weekly Leader appointment**: Rejected by application/backend validation and conflict guard before write.
9. **Guest reading leadership directory, groups, monthly plans, or reports**: Rejected with `PERMISSION_DENIED` (`isNonGuestMember` rule enforcement).
10. **Guest reading unrelated services or writing operational records**: Rejected (`guestLeaderUids` ownership & `isNonGuestMember` write checks).
11. **Audit log tampering**: Any `update` or `delete` on `auditLogs` or `activityFeed` is rejected (`PERMISSION_DENIED`).
12. **Shadow/ghost field injection & timestamp forgery**: Unknown keys rejected by `keys().hasOnly(...)` / `affectedKeys().hasOnly(...)` and client-spoofed timestamps rejected (`request.time`).
