# ShepherdDesk Phase 3 Security Specification

## 1. Core Data Invariants
1. **Tenant Isolation**: Every `/churches/{churchId}` document and subcollection (`members`, `settings`, `leaders`, `groups`, `groups/{groupId}/members`, `monthlyPlans`, `appointments`, `services`, `calendarEvents`, `tasks`, `meetings`, `announcements`, `notifications`, `activityFeed`, `reports`, `auditLogs`, `invitations`, `joinRequests`) is readable only by verified active members of `{churchId}` (with `auditLogs` and `invitations` restricted to `Church Overseer`, and `reports` restricted to senior leadership).
2. **PII Isolation**: User email, international phone number, and personal residential address live strictly under `/users/{uid}/private/{docId}` and are readable/writable only by `request.auth.uid == uid`.
3. **No Self-Assigned Privileges**: `/users/{uid}` never stores role or admin flags. `/churches/{churchId}/members/{uid}` permits `Church Overseer` creation ONLY during atomic initial bootstrap of a non-existent church (`!exists(/churches/{churchId})` + `overseerUid == request.auth.uid`), and rejects any self-update to `permanentPosition` or `status`.
4. **Scoped Temporary Authority & Explicit Delegation**:
   - Monthly Service Leaders cannot appoint Weekly Service Leaders unless `delegatedWeeklyAuthority == true` on their assigned `monthlyPlans/{planId}` document.
   - Monthly Service Leaders cannot appoint Guest Leaders unless `allowGuestAppointmentByMonthlyLeader == true` on their assigned `monthlyPlans/{planId}` document.
   - Weekly Service Leaders can update only preparation details (`description`, `checklist`, `status`, `appointmentStatus`, `assignedGroupIds`) on their assigned `services/{serviceId}` document and cannot reassign leadership.
   - Guest users have read-only access to assigned services, calendar entries, and public leadership announcements and cannot mutate plans, settings, leaders, or groups.
   - Church Overseers can revoke active delegations or temporary appointments at any time.
5. **Immutable Audit Trail**: `/churches/{churchId}/auditLogs/{logId}` includes `targetCollection`, `targetRecordId`, `targetUid`, `actorUid`, `action`, `summary`, and `createdAt == request.time`, and cannot be updated or deleted by any user.
6. **Email Verification & Server Timestamps**: All operational writes require verified authentication, strict schema field allowlists (`hasAll`/`hasOnly`/`affectedKeys().hasOnly`), bounded list sizes, and server-side `request.time` timestamps.

## 2. Adversarial Invariants
1. **Unauthenticated read/write**: Rejected with `PERMISSION_DENIED` across every root and tenant subcollection.
2. **Cross-user PII scrape**: User `u2` cannot read or write `/users/u1/private/profile`.
3. **Cross-church operational read/write**: Verified Overseer of `church-A` cannot read or mutate `/churches/church-B/{collection}/{id}`.
4. **Self-assign Overseer on existing church**: Rejected (`!exists(churchPath(churchId))` check).
5. **Self-promotion via member update**: Active `Team Member` cannot update `permanentPosition` or `status`.
6. **Un-delegated Weekly Leader appointment**: Assigned Monthly Leader on plan with `delegatedWeeklyAuthority == false` cannot create Weekly appointments or update `weeklyLeaderId`/`weeklyLeaderUid` on services.
7. **Unauthorized Guest appointment**: Assigned Monthly Leader on plan with `allowGuestAppointmentByMonthlyLeader == false` cannot appoint Guest Leaders.
8. **Weekly Leader scope violation**: Assigned Weekly Leader cannot edit another service's document, publish monthly plans, or modify church settings.
9. **Guest write attempt**: Guest account attempting to create leaders, groups, plans, services, or tasks is denied (`PERMISSION_DENIED`).
10. **Audit log tampering**: Any `update` or `delete` on `auditLogs` or `activityFeed` is rejected (`PERMISSION_DENIED`).
11. **Shadow/ghost field injection**: Unknown keys rejected by `keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`.
12. **Client timestamp forgery / ID poisoning**: Invalid path IDs or client-spoofed `createdAt`/`updatedAt` timestamps rejected (`request.time`).
