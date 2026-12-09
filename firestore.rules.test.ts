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
    const createBlocks = rulesText.match(/allow create:[\s\S]*?;/g) || [];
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

  it('enforces scoped Monthly/Weekly/Guest appointment delegation and prevents non-overseer plan takeover', () => {
    expect(rulesText).toContain('hasDelegatedWeeklyAuthorityForPlan(churchId, incoming().planId)');
    expect(rulesText).toContain('hasGuestAuthorityForPlan(churchId, incoming().planId)');
    expect(rulesText).toMatch(
      /match \/monthlyPlans\/\{planId\}[\s\S]*?allow create:[\s\S]*?isChurchOverseer\(churchId\)/
    );
    expect(rulesText).toMatch(
      /match \/services\/\{serviceId\}[\s\S]*?!incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasAny\(\['monthlyLeaderId', 'monthlyLeaderUid'\]\)/
    );
    expect(rulesText).toMatch(
      /match \/services\/\{serviceId\}[\s\S]*?existing\(\)\.weeklyLeaderUid == request\.auth\.uid/
    );
  });

  it('keeps auditLogs and activityFeed strictly append-only and restricts audit reads to Church Overseer', () => {
    expect(rulesText).toMatch(
      /match \/auditLogs\/\{logId\}[\s\S]*?allow get:[\s\S]*?isChurchOverseer\(churchId\)[\s\S]*?allow update, delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/activityFeed\/\{activityId\}[\s\S]*?allow update, delete: if false;/
    );
    expect(rulesText).toMatch(
      /match \/reports\/\{reportId\}[\s\S]*?allow get:[\s\S]*?isSeniorLeadership\(churchId\)[\s\S]*?allow delete: if false;/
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
    expect(rulesText).toContain("existing().permanentPosition != 'Church Overseer'");
    expect(rulesText).toContain("incoming().permanentPosition != 'Church Overseer'");

    // Guest users cannot read directory, groups, plans, meetings, or delegations
    expect(rulesText).toMatch(/match \/leaders\/\{leaderId\}[\s\S]*?allow get:[\s\S]*?isNonGuestMember\(churchId\)/);
    expect(rulesText).toMatch(/match \/monthlyPlans\/\{planId\}[\s\S]*?allow get:[\s\S]*?isNonGuestMember\(churchId\)/);
    expect(rulesText).toMatch(/match \/delegations\/\{delegationId\}[\s\S]*?allow get:[\s\S]*?isNonGuestMember\(churchId\)/);
  });

  it('enforces Phase 4 audit hardening: Overseer delete/status lock, delegation list/update locks, Guest targetLeaderUids, notification ownership, and Guest audit restrictions', () => {
    // Church Overseer cannot be deleted or deactivated in members, memberships, or leaders
    expect(rulesText).toMatch(
      /match \/leaders\/\{leaderId\}[\s\S]*?allow delete:[\s\S]*?existing\(\)\.permanentPosition != 'Church Overseer'/
    );
    expect(rulesText).toMatch(
      /match \/members\/\{memberUid\}[\s\S]*?allow update:[\s\S]*?existing\(\)\.permanentPosition != 'Church Overseer'\s*\|\|\s*incoming\(\)\.status == 'Active'/
    );
    expect(rulesText).toMatch(
      /match \/memberships\/\{churchId\}[\s\S]*?allow update:[\s\S]*?existing\(\)\.permanentPosition != 'Church Overseer'\s*\|\|\s*incoming\(\)\.status == 'Active'/
    );
    expect(rulesText).toContain("(data.permanentPosition == 'Guest') == data.isGuest");
    expect(rulesText).toContain("data.permanentPosition != 'Church Overseer' || data.activeStatus == 'Active'");

    // Delegation authorities array validated and restricted against Assistant Pastor escalation & post-revocation tampering
    expect(rulesText).toContain('data.authorities.hasOnly(');
    expect(rulesText).toContain('data.authority in data.authorities');
    expect(rulesText).toContain('data.startDate <= data.expiryDate');
    expect(rulesText).toContain("!incoming().authorities.hasAny(['APPOINT_WEEKLY_LEADERS', 'APPOINT_GUEST_LEADERS', 'MANAGE_SERVICE_SCHEDULE'])");
    expect(rulesText).toMatch(/match \/delegations\/\{delegationId\}[\s\S]*?allow update:[\s\S]*?existing\(\)\.status == 'Active'/);

    // Appointments lock immutable fields & closed status
    expect(rulesText).toMatch(
      /match \/appointments\/\{appointmentId\}[\s\S]*?allow update:[\s\S]*?existing\(\)\.status == 'Active' \|\| incoming\(\)\.status == existing\(\)\.status/
    );

    // Services check UID fields alongside leader ID fields
    expect(rulesText).toContain("(!('weeklyLeaderUid' in incoming()) || incoming().weeklyLeaderUid == '')");
    expect(rulesText).toContain("(!('guestLeaderUids' in incoming()) || incoming().guestLeaderUids.size() == 0)");

    // Guests restricted to targeted announcements, own notifications, and denial-only audit logs
    expect(rulesText).toMatch(
      /match \/announcements\/\{announcementId\}[\s\S]*?request\.auth\.uid in existing\(\)\.targetLeaderUids/
    );
    expect(rulesText).toMatch(
      /match \/notifications\/\{notificationId\}[\s\S]*?allow update:[\s\S]*?'recipientUid' in existing\(\) && existing\(\)\.recipientUid == request\.auth\.uid/
    );
    expect(rulesText).toMatch(
      /match \/auditLogs\/\{logId\}[\s\S]*?allow create:[\s\S]*?incoming\(\)\.action == 'AUTHORITY_ACTION_DENIED'/
    );
  });
});


