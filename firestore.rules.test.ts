import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

describe('Firestore Security Rules — Dirty Dozen Invariant Audit', () => {
  const rulesText = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    firestore?: Record<string, { schema?: unknown; description?: string }>;
  };

  it('enforces rules_version 2 and global default-deny safety net', () => {
    expect(rulesText).toMatch(/rules_version\s*=\s*'2';/);
    expect(rulesText).toMatch(/match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  });

  it('never uses wide-open read/write conditions', () => {
    expect(rulesText).not.toMatch(/allow\s+read,\s*write:\s*if\s+true/);
    expect(rulesText).not.toMatch(/allow\s+create:\s*if\s+true/);
    expect(rulesText).not.toMatch(/allow\s+update:\s*if\s+true/);
    expect(rulesText).not.toMatch(/request\.auth\.uid\s*!=\s*null\s*;/);
  });

  it('requires verified email on all mutating onboarding and church rules', () => {
    expect(rulesText).toContain('request.auth.token.email_verified == true');
    const createBlocks = (rulesText.match(/allow create:[\s\S]*?;/g) || []).filter(
      (block) => block.trim() !== 'allow create: if false;'
    );
    expect(createBlocks.length).toBeGreaterThanOrEqual(8);
    for (const block of createBlocks) {
      expect(block).toContain('isEmailVerified()');
    }
  });

  it('prevents self-escalation to Church Overseer except during atomic brand-new church bootstrap', () => {
    // Church create requires non-existent church + getAfter membership as Church Overseer
    expect(rulesText).toContain('!exists(churchPath(churchId))');
    expect(rulesText).toContain("getAfter(memberPath(churchId, request.auth.uid)).data.permanentPosition == 'Church Overseer'");

    // Subordinate member create forbids creating another Church Overseer
    expect(rulesText).toContain("incoming().permanentPosition != 'Church Overseer'");

    // Updating memberships strictly requires existing Church Overseer
    expect(rulesText).toMatch(/match \/members\/\{memberUid\}[\s\S]*?allow update:[\s\S]*?isChurchOverseer\(churchId\)/);
  });

  it('enforces strict PII isolation and denies destructive client deletes across all collections', () => {
    expect(rulesText).toContain('match /private/{docId}');
    expect(rulesText).toContain('docId == \'profile\'');
    expect(rulesText).not.toMatch(/allow delete:\s*if\s+true/);
    expect(rulesText).toContain('allow update, delete: if false;');
  });

  it('enforces strict server timestamps and keys().hasAll / hasOnly / affectedKeys().hasOnly checks', () => {
    expect(rulesText).toContain('incoming().createdAt == request.time');
    expect(rulesText).toContain('incoming().updatedAt == request.time');
    expect(rulesText).toContain('.keys().hasAll(');
    expect(rulesText).toContain('.keys().hasOnly(');
    expect(rulesText).toContain('.affectedKeys().hasOnly(');
  });

  it('restricts join requests strictly to Team Member and Pending initial status', () => {
    expect(rulesText).toContain("data.requestedPosition == 'Team Member'");
    expect(rulesText).toMatch(/match \/joinRequests\/\{requestUid\}[\s\S]*?allow create:[\s\S]*?incoming\(\)\.status == 'Pending'/);
    expect(rulesText).toMatch(/match \/invitations\/\{inviteId\}[\s\S]*?allow get:[\s\S]*?isChurchOverseer\(churchId\)/);
  });

  it('covers all Phase 2B and Phase 3 collection paths declared in firebase-blueprint.json', () => {
    const paths = Object.keys(blueprint.firestore || {});
    expect(paths.length).toBeGreaterThanOrEqual(23);
    const expectedPaths = [
      '/users/{userId}',
      '/users/{userId}/private/{docId}',
      '/users/{userId}/memberships/{churchId}',
      '/churches/{churchId}',
      '/churches/{churchId}/members/{memberUid}',
      '/churches/{churchId}/settings/{settingId}',
      '/churches/{churchId}/leaders/{leaderId}',
      '/churches/{churchId}/groups/{groupId}',
      '/churches/{churchId}/groups/{groupId}/members/{membershipId}',
      '/churches/{churchId}/monthlyPlans/{planId}',
      '/churches/{churchId}/appointments/{appointmentId}',
      '/churches/{churchId}/services/{serviceId}',
      '/churches/{churchId}/calendarEvents/{eventId}',
      '/churches/{churchId}/tasks/{taskId}',
      '/churches/{churchId}/meetings/{meetingId}',
      '/churches/{churchId}/announcements/{announcementId}',
      '/churches/{churchId}/notifications/{notificationId}',
      '/churches/{churchId}/activityFeed/{activityId}',
      '/churches/{churchId}/reports/{reportId}',
      '/churches/{churchId}/auditLogs/{logId}',
      '/churches/{churchId}/invitations/{inviteId}',
      '/churches/{churchId}/joinRequests/{requestUid}',
      '/onboardingIdempotency/{idempotencyDocId}',
    ];
    for (const p of expectedPaths) {
      expect(paths).toContain(p);
    }
  });

  it('denies all direct client writes to operational server-governed collections while preserving read isolation', () => {
    for (const collectionMatch of [
      /match \/appointments\/\{appointmentId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/delegations\/\{delegationId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/leaders\/\{leaderId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/groups\/\{groupId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/members\/\{membershipId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/monthlyPlans\/\{planId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/services\/\{serviceId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/calendarEvents\/\{eventId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/tasks\/\{taskId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/meetings\/\{meetingId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/reports\/\{reportId\}[\s\S]*?allow create, update, delete: if false;/,
    ]) {
      expect(rulesText).toMatch(collectionMatch);
    }
  });

  it('locks auditLogs, activityFeed, and reports against client writes and restricts sensitive reads', () => {
    expect(rulesText).toMatch(
      /match \/auditLogs\/\{logId\}[\s\S]*?allow get:[\s\S]*?isChurchOverseer\(churchId\)[\s\S]*?allow create, update, delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/activityFeed\/\{activityId\}[\s\S]*?allow create, update, delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/reports\/\{reportId\}[\s\S]*?allow get:[\s\S]*?isSeniorLeadership\(churchId\)[\s\S]*?allow create, update, delete: if false;/
    );
  });

  it('restricts church profile updates and church settings updates to Church Overseer only', () => {
    expect(rulesText).toMatch(
      /match \/churches\/\{churchId\}[\s\S]*?allow update:[\s\S]*?isChurchOverseer\(churchId\)/
    );
    expect(rulesText).toMatch(
      /match \/settings\/\{settingId\}[\s\S]*?allow update:[\s\S]*?isChurchOverseer\(churchId\)/
    );
  });

  it('enforces Phase 4 scoped delegations, Cancelled appointments, Overseer immutability, and Guest isolation', () => {
    const paths = Object.keys(blueprint.firestore || {});
    expect(paths).toContain('/churches/{churchId}/delegations/{delegationId}');

    expect(rulesText).toContain('function isValidDelegationRecord(data, churchId, delegationId)');
    expect(rulesText).toContain('function isNonGuestMember(churchId)');
    expect(rulesText).toContain('match /delegations/{delegationId}');
    expect(rulesText).toContain("'Cancelled'");

    // Overseer cannot be demoted via member updates and leaders cannot self-escalate to Overseer
    expect(rulesText).toContain("incoming().permanentPosition == existing().permanentPosition");
    expect(rulesText).toContain("incoming().permanentPosition != 'Church Overseer'");

    // Guest users cannot read directory, groups, plans, meetings, or delegations
    expect(rulesText).toMatch(/match \/leaders\/\{leaderId\}[\s\S]*?allow get:[\s\S]*?isNonGuestMember\(churchId\)/);
    expect(rulesText).toMatch(/match \/monthlyPlans\/\{planId\}[\s\S]*?allow get:[\s\S]*?isNonGuestMember\(churchId\)/);
    expect(rulesText).toMatch(/match \/delegations\/\{delegationId\}[\s\S]*?allow get:[\s\S]*?isNonGuestMember\(churchId\)/);
  });

  it('enforces Phase 7B.1 and 7B.4 authority locks on members, memberships, and operational collections alongside Guest isolation', () => {
    // Members & memberships lock permanentPosition and status from client mutations
    expect(rulesText).toMatch(
      /match \/members\/\{memberUid\}[\s\S]*?allow update:[\s\S]*?incoming\(\)\.permanentPosition == existing\(\)\.permanentPosition[\s\S]*?incoming\(\)\.status == existing\(\)\.status/
    );
    expect(rulesText).toMatch(
      /match \/memberships\/\{churchId\}[\s\S]*?allow update:[\s\S]*?incoming\(\)\.permanentPosition == existing\(\)\.permanentPosition[\s\S]*?incoming\(\)\.status == existing\(\)\.status/
    );
    expect(rulesText).toContain("(data.permanentPosition == 'Guest') == data.isGuest");
    expect(rulesText).toContain("data.permanentPosition != 'Church Overseer' || data.activeStatus == 'Active'");

    // Leaders, services, and tasks deny all direct client writes while maintaining Guest read equality filters
    expect(rulesText).toMatch(/match \/leaders\/\{leaderId\}[\s\S]*?allow create, update, delete: if false;/);
    expect(rulesText).toMatch(
      /match \/services\/\{serviceId\}[\s\S]*?request\.auth\.uid in existing\(\)\.guestLeaderUids[\s\S]*?allow create, update, delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/tasks\/\{taskId\}[\s\S]*?existing\(\)\.assigneeUid == request\.auth\.uid[\s\S]*?allow create, update, delete: if false;/
    );

    // Guests restricted to targeted announcements and own notifications
    expect(rulesText).toMatch(
      /match \/announcements\/\{announcementId\}[\s\S]*?request\.auth\.uid in existing\(\)\.targetLeaderUids/
    );
    expect(rulesText).toMatch(
      /match \/notifications\/\{notificationId\}[\s\S]*?allow update:[\s\S]*?'recipientUid' in existing\(\)\s*&&\s*existing\(\)\.recipientUid == request\.auth\.uid/
    );
  });

  it('enforces Phase 7B.2 backend-only creation for notifications, activityFeed, and auditLogs', () => {
    expect(rulesText).toMatch(
      /match \/notifications\/\{notificationId\}[\s\S]*?allow create: if false;[\s\S]*?affectedKeys\(\)\.hasOnly\(\['isRead', 'status', 'updatedAt'\]\)[\s\S]*?allow delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/activityFeed\/\{activityId\}[\s\S]*?allow create, update, delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/auditLogs\/\{logId\}[\s\S]*?allow get: if isValidId\(churchId\) && isValidId\(logId\) && isChurchOverseer\(churchId\);[\s\S]*?allow create, update, delete: if false;/
    );
  });

  it('enforces Phase 7B.2 announcement audience restrictions and Guest Leader task read isolation', () => {
    expect(rulesText).toContain('function isExecutiveAnnouncementAudience(audience)');
    expect(rulesText).toMatch(
      /match \/announcements\/\{announcementId\}[\s\S]*?allow create:[\s\S]*?\(!isExecutiveAnnouncementAudience\(incoming\(\)\.audience\) \|\| isSeniorLeadership\(churchId\)\)/
    );
    expect(rulesText).toMatch(
      /match \/announcements\/\{announcementId\}[\s\S]*?allow update:[\s\S]*?\(!isExecutiveAnnouncementAudience\(incoming\(\)\.audience\) \|\| isSeniorLeadership\(churchId\)\)[\s\S]*?\(!isExecutiveAnnouncementAudience\(existing\(\)\.audience\) \|\| isSeniorLeadership\(churchId\)\)/
    );

    expect(rulesText).toMatch(
      /match \/tasks\/\{taskId\}[\s\S]*?allow get:[\s\S]*?existing\(\)\.assigneeUid == request\.auth\.uid[\s\S]*?allow list:[\s\S]*?existing\(\)\.assigneeUid == request\.auth\.uid[\s\S]*?allow create, update, delete: if false;/
    );
  });

  it('enforces Phase 7B.2 strict ISO date, 24-hour time, date-order, and 11-field report metric validation', () => {
    expect(rulesText).toContain('function isValidIsoDate(val)');
    expect(rulesText).toContain('function isValidOptionalIsoDate(val)');
    expect(rulesText).toContain('function isValidTime24(val)');
    expect(rulesText).toContain('data.validUntil >= data.validFrom');
    expect(rulesText).toContain('data.startDate <= data.expiryDate');
    expect(rulesText).toContain('data.expirationDate >= data.publishDate');
    expect(rulesText).toContain('data.summaryMetrics.keys().hasAll([');
    expect(rulesText).toContain('data.summaryMetrics.keys().hasOnly([');
    expect(rulesText).toContain('data.summaryMetrics.serviceReadinessPct <= 100');
  });

  it('safely allows owner 404 checks on non-existent onboardingIdempotency docs without leaking cross-user keys', () => {
    expect(rulesText).toMatch(
      /match \/onboardingIdempotency\/\{idempotencyDocId\}[\s\S]*?allow get:[\s\S]*?resource != null && existing\(\)\.uid == request\.auth\.uid[\s\S]*?resource == null[\s\S]*?idempotencyDocId\[0:request\.auth\.uid\.size\(\) \+ 1\] == request\.auth\.uid \+ '_'/
    );
  });
});


