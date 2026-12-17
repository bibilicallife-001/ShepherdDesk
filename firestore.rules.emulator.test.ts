import fs from 'fs';
import path from 'path';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestContext,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const DEMO_PROJECT_ID = 'demo-shepherddesk-rules';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

const CHURCH_A = 'church_alpha_01';
const CHURCH_B = 'church_beta_02';
const CHURCH_BOOT = 'church_bootstrap_03';

const UID_OVERSEER_A = 'uid_overseer_a';
const UID_ASST_PASTOR_A = 'uid_asst_pastor_a';
const UID_MINISTER_A = 'uid_minister_a';
const UID_GROUP_LEAD_A = 'uid_group_lead_a';
const UID_TEAM_MEMBER_A = 'uid_team_member_a';
const UID_GUEST_A = 'uid_guest_a';
const UID_OUTSIDER = 'uid_outsider';
const UID_OVERSEER_B = 'uid_overseer_b';
const UID_UNVERIFIED = 'uid_unverified';

let testEnv: RulesTestEnvironment;

function serverTs() {
  return firebase.firestore.FieldValue.serverTimestamp();
}

function fixedTs(isoDate = '2026-06-01T10:00:00Z') {
  return firebase.firestore.Timestamp.fromDate(new Date(isoDate));
}

function verifiedCtx(uid: string): RulesTestContext {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@shepherddesk.test`,
    email_verified: true,
  });
}

function unverifiedCtx(uid: string): RulesTestContext {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@shepherddesk.test`,
    email_verified: false,
  });
}

function unauthCtx(): RulesTestContext {
  return testEnv.unauthenticatedContext();
}

function buildUserAccountDoc(uid: string, activeChurchId: string) {
  return {
    uid,
    firstName: 'Grace',
    lastName: 'Mwangi',
    displayName: 'Grace Mwangi',
    avatarUrl: '',
    preferredLanguage: 'en',
    timezone: 'UTC',
    activeChurchId,
    onboardingStatus: 'completed',
    termsAcceptedAt: '2026-01-01T00:00:00Z',
    createdAt: serverTs(),
    updatedAt: serverTs(),
  };
}

function buildUserPrivateDoc(uid: string) {
  return {
    uid,
    email: `${uid}@shepherddesk.test`,
    phoneDialCode: '+1',
    phoneNumber: '5550101',
    fullPhone: '+15550101',
    countryCode: 'US',
    countryName: 'United States',
    subdivisionLabel: 'State',
    subdivisionCode: 'TX',
    subdivisionName: 'Texas',
    city: 'Austin',
    addressLine: '100 Faith Way',
    updatedAt: serverTs(),
  };
}

function buildUserMembershipIndexDoc(uid: string, churchId: string, position: string, status = 'Active') {
  return {
    uid,
    churchId,
    churchName: `Church ${churchId}`,
    churchShortName: 'Church',
    churchCity: 'Austin',
    churchCountry: 'United States',
    permanentPosition: position,
    status,
    joinedAt: serverTs(),
    updatedAt: serverTs(),
  };
}

function buildChurchWorkspaceDoc(churchId: string, overseerUid: string) {
  return {
    id: churchId,
    name: `Sanctuary ${churchId}`,
    shortName: 'Sanctuary',
    overseerUid,
    countryCode: 'US',
    countryName: 'United States',
    subdivisionLabel: 'State',
    subdivisionCode: 'TX',
    subdivisionName: 'Texas',
    city: 'Austin',
    addressLine: '200 Grace Blvd',
    locationNotes: '',
    contactDialCode: '+1',
    contactPhone: '5550199',
    fullContactPhone: '+15550199',
    contactEmail: 'office@church.test',
    website: '',
    logoUrl: '',
    denominationOrNetwork: 'Independent',
    primaryVenue: 'Main Sanctuary',
    motto: 'Serve faithfully',
    establishedYear: 2020,
    timezone: 'UTC',
    createdAt: serverTs(),
    updatedAt: serverTs(),
  };
}

function buildChurchMemberDoc(
  churchId: string,
  uid: string,
  position: string,
  appointedByUid: string,
  status = 'Active'
) {
  return {
    uid,
    churchId,
    firstName: 'Test',
    lastName: 'Leader',
    displayName: `Leader ${uid}`,
    permanentPosition: position,
    status,
    appointedByUid,
    joinedAt: serverTs(),
    updatedAt: serverTs(),
  };
}

function buildChurchSettingsDoc(churchId: string) {
  return {
    churchId,
    tagline: 'Leadership. Coordination. Ministry.',
    timezone: 'UTC',
    weekStartsOn: 'Sunday',
    defaultServiceDurationMins: 120,
    allowMonthlyLeaderGuestAppointment: true,
    requireTaskAcknowledgement: true,
    serviceCategories: ['Sunday Service'],
    groupCategories: ['Worship'],
    updatedAt: serverTs(),
  };
}

async function seedStandardTenants() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const ts = fixedTs();

    await db.doc(`users/${UID_OVERSEER_A}`).set({
      ...buildUserAccountDoc(UID_OVERSEER_A, CHURCH_A),
      createdAt: ts,
      updatedAt: ts,
    });
    await db.doc(`users/${UID_OVERSEER_A}/private/profile`).set({
      ...buildUserPrivateDoc(UID_OVERSEER_A),
      updatedAt: ts,
    });
    await db.doc(`users/${UID_TEAM_MEMBER_A}`).set({
      ...buildUserAccountDoc(UID_TEAM_MEMBER_A, CHURCH_A),
      createdAt: ts,
      updatedAt: ts,
    });
    await db.doc(`users/${UID_TEAM_MEMBER_A}/private/profile`).set({
      ...buildUserPrivateDoc(UID_TEAM_MEMBER_A),
      updatedAt: ts,
    });

    await db.doc(`churches/${CHURCH_A}`).set({
      ...buildChurchWorkspaceDoc(CHURCH_A, UID_OVERSEER_A),
      createdAt: ts,
      updatedAt: ts,
    });
    await db.doc(`churches/${CHURCH_A}/settings/default`).set({
      ...buildChurchSettingsDoc(CHURCH_A),
      updatedAt: ts,
    });

    const rolesA: Array<[string, string]> = [
      [UID_OVERSEER_A, 'Church Overseer'],
      [UID_ASST_PASTOR_A, 'Assistant Pastor'],
      [UID_MINISTER_A, 'Minister'],
      [UID_GROUP_LEAD_A, 'Group Leader'],
      [UID_TEAM_MEMBER_A, 'Team Member'],
      [UID_GUEST_A, 'Guest'],
    ];

    for (const [uid, position] of rolesA) {
      await db.doc(`churches/${CHURCH_A}/members/${uid}`).set({
        ...buildChurchMemberDoc(CHURCH_A, uid, position, UID_OVERSEER_A),
        joinedAt: ts,
        updatedAt: ts,
      });
      await db.doc(`users/${uid}/memberships/${CHURCH_A}`).set({
        ...buildUserMembershipIndexDoc(uid, CHURCH_A, position),
        joinedAt: ts,
        updatedAt: ts,
      });
    }

    // Church B workspace & Overseer B
    await db.doc(`churches/${CHURCH_B}`).set({
      ...buildChurchWorkspaceDoc(CHURCH_B, UID_OVERSEER_B),
      createdAt: ts,
      updatedAt: ts,
    });
    await db.doc(`churches/${CHURCH_B}/members/${UID_OVERSEER_B}`).set({
      ...buildChurchMemberDoc(CHURCH_B, UID_OVERSEER_B, 'Church Overseer', UID_OVERSEER_B),
      joinedAt: ts,
      updatedAt: ts,
    });
    await db.doc(`churches/${CHURCH_B}/leaders/ldr_b_1`).set({
      id: 'ldr_b_1',
      churchId: CHURCH_B,
      linkedUid: UID_OVERSEER_B,
      fullName: 'Overseer Beta',
      email: 'overseerb@church.test',
      phone: '',
      permanentPosition: 'Church Overseer',
      isGuest: false,
      groupIds: [],
      responsibilities: [],
      bio: '',
      joinedDate: '2026-01-01',
      activeStatus: 'Active',
      assignmentHistory: [],
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_B,
    });

    // Operational records in Church A
    await db.doc(`churches/${CHURCH_A}/leaders/ldr_a_overseer`).set({
      id: 'ldr_a_overseer',
      churchId: CHURCH_A,
      linkedUid: UID_OVERSEER_A,
      fullName: 'Overseer Alpha',
      email: 'overseera@church.test',
      phone: '',
      permanentPosition: 'Church Overseer',
      isGuest: false,
      groupIds: [],
      responsibilities: [],
      bio: '',
      joinedDate: '2026-01-01',
      activeStatus: 'Active',
      assignmentHistory: [],
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/leaders/ldr_a_guest`).set({
      id: 'ldr_a_guest',
      churchId: CHURCH_A,
      linkedUid: UID_GUEST_A,
      fullName: 'Guest Speaker',
      email: 'guest@church.test',
      phone: '',
      permanentPosition: 'Guest',
      isGuest: true,
      guestOrganization: 'Visiting Fellowship',
      groupIds: [],
      responsibilities: [],
      bio: '',
      joinedDate: '2026-01-01',
      activeStatus: 'Visiting',
      assignmentHistory: [],
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/groups/grp_a_1`).set({
      id: 'grp_a_1',
      churchId: CHURCH_A,
      name: 'Worship Ministry',
      category: 'Worship',
      description: 'Sunday worship choir',
      leaderId: 'ldr_a_overseer',
      leaderUid: UID_OVERSEER_A,
      memberIds: ['ldr_a_overseer'],
      meetingSchedule: 'Thursdays 18:00',
      activities: [],
      status: 'Active',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/groups/grp_a_1/members/gm_1`).set({
      id: 'gm_1',
      churchId: CHURCH_A,
      groupId: 'grp_a_1',
      leaderId: 'ldr_a_overseer',
      memberUid: UID_OVERSEER_A,
      role: 'Group Leader',
      status: 'Active',
      joinedAt: '2026-01-01',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/monthlyPlans/plan_2026_12`).set({
      id: 'plan_2026_12',
      churchId: CHURCH_A,
      month: 12,
      year: 2026,
      theme: 'Grace and Gratitude',
      monthlyLeaderId: 'ldr_a_overseer',
      monthlyLeaderUid: UID_OVERSEER_A,
      appointedById: 'ldr_a_overseer',
      delegatedWeeklyAuthority: true,
      allowGuestAppointmentByMonthlyLeader: true,
      publicationStatus: 'Published',
      publishedAt: '2026-12-01',
      notes: '',
      history: [],
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/services/svc_guest_assigned`).set({
      id: 'svc_guest_assigned',
      churchId: CHURCH_A,
      monthlyPlanId: 'plan_2026_12',
      weekNumber: 1,
      title: 'Guest Sunday Service',
      category: 'Sunday Service',
      date: '2026-12-06',
      startTime: '09:00',
      endTime: '11:00',
      venue: 'Main Sanctuary',
      monthlyLeaderId: 'ldr_a_overseer',
      guestLeaderIds: ['ldr_a_guest'],
      guestLeaderUids: [UID_GUEST_A],
      assignedGroupIds: [],
      description: '',
      checklist: [],
      status: 'Scheduled',
      appointmentStatus: 'Confirmed',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/services/svc_internal_only`).set({
      id: 'svc_internal_only',
      churchId: CHURCH_A,
      monthlyPlanId: 'plan_2026_12',
      weekNumber: 2,
      title: 'Internal Midweek Service',
      category: 'Midweek Service',
      date: '2026-12-09',
      startTime: '18:30',
      endTime: '20:00',
      venue: 'Chapel',
      monthlyLeaderId: 'ldr_a_overseer',
      guestLeaderIds: [],
      guestLeaderUids: [],
      assignedGroupIds: [],
      description: '',
      checklist: [],
      status: 'Scheduled',
      appointmentStatus: 'Confirmed',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/appointments/appt_guest`).set({
      id: 'appt_guest',
      churchId: CHURCH_A,
      appointmentType: 'Guest Leader',
      targetLeaderId: 'ldr_a_guest',
      targetLeaderName: 'Guest Speaker',
      targetUid: UID_GUEST_A,
      planId: 'plan_2026_12',
      serviceId: 'svc_guest_assigned',
      delegatedWeeklyAuthority: false,
      allowGuestAppointment: false,
      appointedByUid: UID_OVERSEER_A,
      appointedByName: 'Overseer Alpha',
      validFrom: '2026-12-06',
      status: 'Active',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/delegations/del_1`).set({
      id: 'del_1',
      churchId: CHURCH_A,
      delegatorLeaderId: 'ldr_a_overseer',
      delegatorUid: UID_OVERSEER_A,
      delegatorName: 'Overseer Alpha',
      delegateeLeaderId: 'ldr_a_minister',
      delegateeUid: UID_MINISTER_A,
      delegateeName: 'Minister Alpha',
      authority: 'ASSIGN_TASKS',
      authorities: ['ASSIGN_TASKS'],
      scopeType: 'Church-wide',
      scopeLabel: 'Church Workspace',
      startDate: '2026-12-01',
      expiryDate: '2026-12-31',
      status: 'Active',
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      notes: '',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/calendarEvents/evt_internal`).set({
      id: 'evt_internal',
      churchId: CHURCH_A,
      title: 'Elders Prayer',
      type: 'Meeting',
      date: '2026-12-08',
      startTime: '19:00',
      endTime: '20:00',
      venue: 'Room B',
      organizerId: 'ldr_a_overseer',
      organizerUid: UID_OVERSEER_A,
      description: '',
      status: 'Scheduled',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/tasks/task_guest`).set({
      id: 'task_guest',
      churchId: CHURCH_A,
      title: 'Confirm sermon audio slides',
      description: 'Send keynote outline',
      assigneeId: 'ldr_a_guest',
      assigneeUid: UID_GUEST_A,
      assigningLeaderId: 'ldr_a_overseer',
      deadline: '2026-12-05',
      priority: 'High',
      status: 'Acknowledgement Pending',
      notes: '',
      history: [],
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/tasks/task_internal`).set({
      id: 'task_internal',
      churchId: CHURCH_A,
      title: 'Prepare communion elements',
      description: '',
      assigneeId: 'ldr_a_minister',
      assigneeUid: UID_MINISTER_A,
      assigningLeaderId: 'ldr_a_overseer',
      deadline: '2026-12-05',
      priority: 'Medium',
      status: 'Not Started',
      notes: '',
      history: [],
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/meetings/mtg_1`).set({
      id: 'mtg_1',
      churchId: CHURCH_A,
      title: 'Monthly Leadership Sync',
      description: '',
      date: '2026-12-04',
      startTime: '18:00',
      endTime: '19:30',
      venue: 'Boardroom',
      organizerId: 'ldr_a_overseer',
      participantIds: ['ldr_a_overseer'],
      agenda: [],
      minutes: '',
      actionItems: [],
      status: 'Scheduled',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/announcements/ann_guest_targeted`).set({
      id: 'ann_guest_targeted',
      churchId: CHURCH_A,
      title: 'Guest Arrival Briefing',
      body: 'Arrive at 08:30 AM.',
      authorId: 'ldr_a_overseer',
      authorUid: UID_OVERSEER_A,
      audience: 'Selected Leaders',
      targetLeaderIds: ['ldr_a_guest'],
      targetLeaderUids: [UID_GUEST_A],
      status: 'Published',
      publishDate: '2026-12-01',
      isPinned: false,
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/announcements/ann_all_leaders`).set({
      id: 'ann_all_leaders',
      churchId: CHURCH_A,
      title: 'All Church Leadership Memo',
      body: 'Internal quarterly schedule.',
      authorId: 'ldr_a_overseer',
      authorUid: UID_OVERSEER_A,
      audience: 'All Church Leadership',
      targetLeaderIds: [],
      targetLeaderUids: [],
      status: 'Published',
      publishDate: '2026-12-01',
      isPinned: false,
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/notifications/ntf_guest`).set({
      id: 'ntf_guest',
      churchId: CHURCH_A,
      recipientUid: UID_GUEST_A,
      category: 'Appointments',
      title: 'Service Assignment',
      message: 'Assigned as Guest Speaker.',
      timestamp: 'Just now',
      isRead: false,
      status: 'Unread',
      targetRoute: 'services',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/notifications/ntf_broadcast`).set({
      id: 'ntf_broadcast',
      churchId: CHURCH_A,
      recipientUid: '',
      category: 'Announcements',
      title: 'Leadership Broadcast',
      message: 'Workspace notice.',
      timestamp: 'Just now',
      isRead: false,
      status: 'Unread',
      targetRoute: 'announcements',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/notifications/ntf_member`).set({
      id: 'ntf_member',
      churchId: CHURCH_A,
      recipientUid: UID_TEAM_MEMBER_A,
      category: 'Task Assignments',
      title: 'New Duty',
      message: 'Check upcoming checklist.',
      timestamp: 'Just now',
      isRead: false,
      status: 'Unread',
      targetRoute: 'tasks',
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/activityFeed/act_1`).set({
      id: 'act_1',
      churchId: CHURCH_A,
      type: 'schedule',
      title: 'Service Scheduled',
      detail: 'Sunday Morning',
      actorName: 'Overseer Alpha',
      timestamp: 'Just now',
      route: 'services',
      createdAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/reports/rpt_1`).set({
      id: 'rpt_1',
      churchId: CHURCH_A,
      title: 'Q4 Operational Summary',
      periodLabel: '2026-Q4',
      status: 'Generated',
      summaryMetrics: {
        totalLeaders: 6,
        activeGroups: 1,
        totalServices: 2,
        servicesWithWeeklyLead: 1,
        serviceReadinessPct: 50,
        totalTasks: 2,
        completedTasks: 0,
        overdueTasks: 0,
        ackPendingTasks: 1,
        upcomingEvents: 1,
        meetingsCount: 1,
      },
      createdAt: ts,
      updatedAt: ts,
      createdByUid: UID_OVERSEER_A,
    });

    await db.doc(`churches/${CHURCH_A}/auditLogs/log_1`).set({
      id: 'log_1',
      churchId: CHURCH_A,
      action: 'APPOINTMENT_CREATED',
      actorUid: UID_OVERSEER_A,
      targetCollection: 'appointments',
      targetRecordId: 'appt_guest',
      targetUid: UID_GUEST_A,
      summary: 'Guest appointment recorded.',
      createdAt: ts,
    });

    await db.doc(`churches/${CHURCH_A}/invitations/inv_pending`).set({
      id: 'inv_pending',
      churchId: CHURCH_A,
      invitedEmail: 'newleader@church.test',
      targetPosition: 'Minister',
      invitedByUid: UID_OVERSEER_A,
      status: 'Pending',
      createdAt: ts,
      updatedAt: ts,
    });
  });
}

describe('Firestore Security Rules — Live Emulator Integration Suite', () => {
  beforeAll(async () => {
    const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST?.split(':');
    const host = emulatorHost?.[0] || '127.0.0.1';
    const port = emulatorHost?.[1] ? Number(emulatorHost[1]) : 8080;

    testEnv = await initializeTestEnvironment({
      projectId: DEMO_PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(RULES_PATH, 'utf8'),
        host,
        port,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  describe('A. Authentication and Identity', () => {
    it('denies unauthenticated reads and writes while allowing verified owners to manage their own profile', async () => {
      await seedStandardTenants();

      const unauthDb = unauthCtx().firestore();
      await assertFails(unauthDb.doc(`users/${UID_OVERSEER_A}`).get());
      await assertFails(unauthDb.doc(`churches/${CHURCH_A}`).get());
      await assertFails(unauthDb.doc(`churches/${CHURCH_A}/members/${UID_OVERSEER_A}`).get());
      await assertFails(unauthDb.doc(`unmappedCollection/doc_1`).get());

      const unverifiedDb = unverifiedCtx(UID_UNVERIFIED).firestore();
      await assertFails(unverifiedDb.doc(`users/${UID_UNVERIFIED}`).set(buildUserAccountDoc(UID_UNVERIFIED, CHURCH_A)));
      await assertFails(
        unverifiedDb.doc(`churches/${CHURCH_A}/joinRequests/${UID_UNVERIFIED}`).set({
          uid: UID_UNVERIFIED,
          churchId: CHURCH_A,
          fullName: 'Unverified User',
          requestedPosition: 'Team Member',
          note: '',
          status: 'Pending',
          createdAt: serverTs(),
          updatedAt: serverTs(),
        })
      );

      const outsiderDb = verifiedCtx(UID_OUTSIDER).firestore();
      await assertSucceeds(outsiderDb.doc(`users/${UID_OUTSIDER}`).set(buildUserAccountDoc(UID_OUTSIDER, CHURCH_A)));
      await assertSucceeds(outsiderDb.doc(`users/${UID_OUTSIDER}/private/profile`).set(buildUserPrivateDoc(UID_OUTSIDER)));

      const outsiderSnap = await assertSucceeds(outsiderDb.doc(`users/${UID_OUTSIDER}/private/profile`).get());
      expect(outsiderSnap.exists).toBe(true);
    });

    it('prevents reading another user PII and blocks self-escalation on membership documents', async () => {
      await seedStandardTenants();

      const memberDb = verifiedCtx(UID_TEAM_MEMBER_A).firestore();
      await assertFails(memberDb.doc(`users/${UID_OVERSEER_A}`).get());
      await assertFails(memberDb.doc(`users/${UID_OVERSEER_A}/private/profile`).get());
      await assertFails(memberDb.doc(`users/${UID_OVERSEER_A}/private/profile`).update({ city: 'Tampered' }));

      await assertFails(
        memberDb.doc(`churches/${CHURCH_A}/members/${UID_TEAM_MEMBER_A}`).update({
          permanentPosition: 'Church Overseer',
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        memberDb.doc(`users/${UID_TEAM_MEMBER_A}/memberships/${CHURCH_A}`).update({
          permanentPosition: 'Church Overseer',
          updatedAt: serverTs(),
        })
      );
    });
  });

  describe('B. Multi-Tenant Isolation', () => {
    it('allows reading own church workspace while blocking cross-tenant reads, writes, and churchId spoofing', async () => {
      await seedStandardTenants();

      const overseerADb = verifiedCtx(UID_OVERSEER_A).firestore();
      await assertSucceeds(overseerADb.doc(`churches/${CHURCH_A}`).get());
      await assertSucceeds(overseerADb.doc(`churches/${CHURCH_A}/leaders/ldr_a_overseer`).get());

      await assertFails(overseerADb.doc(`churches/${CHURCH_B}`).get());
      await assertFails(overseerADb.doc(`churches/${CHURCH_B}/leaders/ldr_b_1`).get());
      await assertFails(overseerADb.doc(`churches/${CHURCH_B}/members/${UID_OVERSEER_B}`).get());
      await assertFails(
        overseerADb.doc(`churches/${CHURCH_B}`).update({
          name: 'Cross-Tenant Hijack',
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        overseerADb.doc(`churches/${CHURCH_A}/announcements/ann_cross`).set({
          id: 'ann_cross',
          churchId: CHURCH_B,
          title: 'Spoofed Cross-Tenant Announcement',
          body: 'Should be rejected due to churchId mismatch.',
          authorId: 'ldr_a_overseer',
          authorUid: UID_OVERSEER_A,
          audience: 'Selected Groups',
          targetGroupIds: ['grp_a_1'],
          status: 'Published',
          publishDate: '2026-12-01',
          isPinned: false,
          createdAt: serverTs(),
          updatedAt: serverTs(),
          createdByUid: UID_OVERSEER_A,
        })
      );
    });
  });

  describe('C. Leadership Authority & Church Overseer Protections', () => {
    it('enforces role boundaries across reports, auditLogs, invitations, settings, and Overseer immutability', async () => {
      await seedStandardTenants();

      const overseerDb = verifiedCtx(UID_OVERSEER_A).firestore();
      const asstDb = verifiedCtx(UID_ASST_PASTOR_A).firestore();
      const ministerDb = verifiedCtx(UID_MINISTER_A).firestore();
      const groupLeadDb = verifiedCtx(UID_GROUP_LEAD_A).firestore();

      // Reports readable by Senior Leadership, denied to Group Leader
      await assertSucceeds(ministerDb.doc(`churches/${CHURCH_A}/reports/rpt_1`).get());
      await assertFails(groupLeadDb.doc(`churches/${CHURCH_A}/reports/rpt_1`).get());

      // AuditLogs & Invitations readable exclusively by Church Overseer
      await assertSucceeds(overseerDb.doc(`churches/${CHURCH_A}/auditLogs/log_1`).get());
      await assertSucceeds(overseerDb.doc(`churches/${CHURCH_A}/invitations/inv_pending`).get());
      await assertFails(asstDb.doc(`churches/${CHURCH_A}/auditLogs/log_1`).get());
      await assertFails(asstDb.doc(`churches/${CHURCH_A}/invitations/inv_pending`).get());

      // Church Overseer can update workspace profile & settings; Assistant Pastor cannot
      await assertSucceeds(
        overseerDb.doc(`churches/${CHURCH_A}`).update({
          motto: 'Growing in Faith',
          updatedAt: serverTs(),
        })
      );
      await assertSucceeds(
        overseerDb.doc(`churches/${CHURCH_A}/settings/default`).update({
          defaultServiceDurationMins: 90,
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        asstDb.doc(`churches/${CHURCH_A}`).update({
          motto: 'Unauthorized Change',
          updatedAt: serverTs(),
        })
      );

      // Church Overseer cannot invite or create another Church Overseer, nor delete Church Overseer membership
      await assertFails(
        overseerDb.doc(`churches/${CHURCH_A}/members/new_overseer_uid`).set(
          buildChurchMemberDoc(CHURCH_A, 'new_overseer_uid', 'Church Overseer', UID_OVERSEER_A)
        )
      );
      await assertFails(
        asstDb.doc(`churches/${CHURCH_A}/members/${UID_ASST_PASTOR_A}`).update({
          permanentPosition: 'Church Overseer',
          updatedAt: serverTs(),
        })
      );
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/members/${UID_OVERSEER_A}`).delete());
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}`).delete());

      // Overseer can update a member displayName while permanentPosition remains locked
      await assertSucceeds(
        overseerDb.doc(`churches/${CHURCH_A}/members/${UID_MINISTER_A}`).update({
          displayName: 'Minister Updated Name',
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        overseerDb.doc(`churches/${CHURCH_A}/members/${UID_MINISTER_A}`).update({
          permanentPosition: 'Assistant Pastor',
          updatedAt: serverTs(),
        })
      );
    });
  });

  describe('D. Guest Leader Isolation', () => {
    it('allows Guest access only to assigned service, appointment, task, and own leader record while blocking directory/operations', async () => {
      await seedStandardTenants();

      const guestDb = verifiedCtx(UID_GUEST_A).firestore();

      // Permitted Guest reads
      await assertSucceeds(guestDb.doc(`churches/${CHURCH_A}/services/svc_guest_assigned`).get());
      await assertSucceeds(
        guestDb.collection(`churches/${CHURCH_A}/services`).where('guestLeaderUids', 'array-contains', UID_GUEST_A).get()
      );
      await assertSucceeds(guestDb.doc(`churches/${CHURCH_A}/appointments/appt_guest`).get());
      await assertSucceeds(
        guestDb
          .collection(`churches/${CHURCH_A}/appointments`)
          .where('appointmentType', '==', 'Guest Leader')
          .where('targetUid', '==', UID_GUEST_A)
          .get()
      );
      await assertSucceeds(guestDb.doc(`churches/${CHURCH_A}/tasks/task_guest`).get());
      await assertSucceeds(guestDb.doc(`churches/${CHURCH_A}/leaders/ldr_a_guest`).get());

      // Prohibited Guest reads
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/leaders/ldr_a_overseer`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/groups/grp_a_1`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/groups/grp_a_1/members/gm_1`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/monthlyPlans/plan_2026_12`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/meetings/mtg_1`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/delegations/del_1`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/reports/rpt_1`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/activityFeed/act_1`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/auditLogs/log_1`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/services/svc_internal_only`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/tasks/task_internal`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/calendarEvents/evt_internal`).get());

      // Prohibited Guest direct writes
      await assertFails(
        guestDb.doc(`churches/${CHURCH_A}/tasks/task_guest`).update({
          status: 'Completed',
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        guestDb.doc(`churches/${CHURCH_A}/services/svc_guest_assigned`).update({
          title: 'Guest Renamed Service',
          updatedAt: serverTs(),
        })
      );
    });
  });

  describe('E. Server-Only Operational Writes Lockdown', () => {
    it('allows Overseer reads on operational collections while rejecting direct client writes across all 13 locked collections', async () => {
      await seedStandardTenants();

      const overseerDb = verifiedCtx(UID_OVERSEER_A).firestore();

      // Confirm Church Overseer CAN read operational collections
      await assertSucceeds(overseerDb.doc(`churches/${CHURCH_A}/groups/grp_a_1`).get());
      await assertSucceeds(overseerDb.doc(`churches/${CHURCH_A}/monthlyPlans/plan_2026_12`).get());
      await assertSucceeds(overseerDb.doc(`churches/${CHURCH_A}/services/svc_guest_assigned`).get());

      // Confirm Church Overseer CANNOT write directly to any server-governed collection
      await assertFails(
        overseerDb.doc(`churches/${CHURCH_A}/appointments/appt_client`).set({
          id: 'appt_client',
          churchId: CHURCH_A,
          status: 'Active',
        })
      );
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/appointments/appt_guest`).update({ status: 'Revoked' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/delegations/del_client`).set({ id: 'del_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/delegations/del_1`).delete());
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/leaders/ldr_client`).set({ id: 'ldr_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/groups/grp_client`).set({ id: 'grp_client' }));
      await assertFails(
        overseerDb.doc(`churches/${CHURCH_A}/groups/grp_a_1/members/gm_client`).set({ id: 'gm_client' })
      );
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/monthlyPlans/plan_client`).set({ id: 'plan_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/services/svc_client`).set({ id: 'svc_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/calendarEvents/evt_client`).set({ id: 'evt_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/tasks/task_client`).set({ id: 'task_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/meetings/mtg_client`).set({ id: 'mtg_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/reports/rpt_client`).set({ id: 'rpt_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/activityFeed/act_client`).set({ id: 'act_client' }));
      await assertFails(overseerDb.doc(`churches/${CHURCH_A}/auditLogs/log_client`).set({ id: 'log_client' }));
    });
  });

  describe('F. Notifications & Announcements Restrictions', () => {
    it('enforces notification privacy, owner-only read-status updates, and announcement audience/Guest targeting', async () => {
      await seedStandardTenants();

      const guestDb = verifiedCtx(UID_GUEST_A).firestore();
      const memberDb = verifiedCtx(UID_TEAM_MEMBER_A).firestore();
      const groupLeadDb = verifiedCtx(UID_GROUP_LEAD_A).firestore();
      const ministerDb = verifiedCtx(UID_MINISTER_A).firestore();

      // Notifications: own reads & narrow acknowledgement succeed; foreign/broadcast/create/extra-field update fail
      await assertSucceeds(guestDb.doc(`churches/${CHURCH_A}/notifications/ntf_guest`).get());
      await assertSucceeds(
        guestDb.doc(`churches/${CHURCH_A}/notifications/ntf_guest`).update({
          isRead: true,
          status: 'Read',
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        guestDb.doc(`churches/${CHURCH_A}/notifications/ntf_guest`).update({
          title: 'Forged Notification Title',
          updatedAt: serverTs(),
        })
      );
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/notifications/ntf_member`).get());
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/notifications/ntf_broadcast`).get());
      await assertFails(
        memberDb.doc(`churches/${CHURCH_A}/notifications/ntf_guest`).update({
          isRead: true,
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        ministerDb.doc(`churches/${CHURCH_A}/notifications/ntf_client`).set({
          id: 'ntf_client',
          churchId: CHURCH_A,
          recipientUid: UID_GUEST_A,
          category: 'Announcements',
          title: 'Spoofed',
          message: 'Direct create must fail.',
          timestamp: 'Just now',
          isRead: false,
          status: 'Unread',
          targetRoute: 'announcements',
          createdAt: serverTs(),
          updatedAt: serverTs(),
          createdByUid: UID_MINISTER_A,
        })
      );

      // Announcements: Guest sees only targeted Selected Leaders; Senior Leadership can publish executive announcements; Group Leader scoped to non-executive
      await assertSucceeds(
        guestDb
          .collection(`churches/${CHURCH_A}/announcements`)
          .where('audience', '==', 'Selected Leaders')
          .where('targetLeaderUids', 'array-contains', UID_GUEST_A)
          .get()
      );
      await assertFails(guestDb.doc(`churches/${CHURCH_A}/announcements/ann_all_leaders`).get());

      await assertSucceeds(
        ministerDb.doc(`churches/${CHURCH_A}/announcements/ann_exec`).set({
          id: 'ann_exec',
          churchId: CHURCH_A,
          title: 'Senior Pastoral Update',
          body: 'Confirmed leadership calendar.',
          authorId: 'ldr_a_minister',
          authorUid: UID_MINISTER_A,
          audience: 'All Church Leadership',
          status: 'Published',
          publishDate: '2026-12-01',
          isPinned: false,
          createdAt: serverTs(),
          updatedAt: serverTs(),
          createdByUid: UID_MINISTER_A,
        })
      );
      await assertFails(
        groupLeadDb.doc(`churches/${CHURCH_A}/announcements/ann_group_exec`).set({
          id: 'ann_group_exec',
          churchId: CHURCH_A,
          title: 'Unauthorized All-Leadership Memo',
          body: 'Should fail for Group Leader.',
          authorId: 'ldr_a_group',
          authorUid: UID_GROUP_LEAD_A,
          audience: 'All Church Leadership',
          status: 'Published',
          publishDate: '2026-12-01',
          isPinned: false,
          createdAt: serverTs(),
          updatedAt: serverTs(),
          createdByUid: UID_GROUP_LEAD_A,
        })
      );
      await assertSucceeds(
        groupLeadDb.doc(`churches/${CHURCH_A}/announcements/ann_group_scoped`).set({
          id: 'ann_group_scoped',
          churchId: CHURCH_A,
          title: 'Choir Rehearsal Time',
          body: 'Thursday rehearsal starts at 18:00.',
          authorId: 'ldr_a_group',
          authorUid: UID_GROUP_LEAD_A,
          audience: 'Selected Groups',
          targetGroupIds: ['grp_a_1'],
          status: 'Published',
          publishDate: '2026-12-01',
          isPinned: false,
          createdAt: serverTs(),
          updatedAt: serverTs(),
          createdByUid: UID_GROUP_LEAD_A,
        })
      );
    });
  });

  describe('G. Data Integrity & Atomic Overseer Bootstrap', () => {
    it('allows valid atomic Overseer bootstrap while rejecting existing-church hijack, extra fields, forged timestamps, invalid positions, and bad date order', async () => {
      const founderDb = verifiedCtx(UID_OUTSIDER).firestore();

      // Valid atomic Church Overseer workspace bootstrap
      const bootBatch = founderDb.batch();
      bootBatch.set(
        founderDb.doc(`churches/${CHURCH_BOOT}`),
        buildChurchWorkspaceDoc(CHURCH_BOOT, UID_OUTSIDER)
      );
      bootBatch.set(
        founderDb.doc(`churches/${CHURCH_BOOT}/members/${UID_OUTSIDER}`),
        buildChurchMemberDoc(CHURCH_BOOT, UID_OUTSIDER, 'Church Overseer', UID_OUTSIDER)
      );
      bootBatch.set(
        founderDb.doc(`churches/${CHURCH_BOOT}/settings/default`),
        buildChurchSettingsDoc(CHURCH_BOOT)
      );
      bootBatch.set(
        founderDb.doc(`users/${UID_OUTSIDER}/memberships/${CHURCH_BOOT}`),
        buildUserMembershipIndexDoc(UID_OUTSIDER, CHURCH_BOOT, 'Church Overseer')
      );
      bootBatch.set(founderDb.doc(`onboardingIdempotency/${UID_OUTSIDER}_boot_key_1`), {
        uid: UID_OUTSIDER,
        submissionKey: 'boot_key_1',
        churchId: CHURCH_BOOT,
        createdAt: serverTs(),
      });
      await assertSucceeds(bootBatch.commit());

      // Seed existing Church A and test invalid payloads & hijacks
      await seedStandardTenants();
      const overseerADb = verifiedCtx(UID_OVERSEER_A).firestore();
      const outsiderDb = verifiedCtx(UID_OUTSIDER).firestore();

      // Reject claiming Church Overseer on an already-existing church
      const hijackBatch = outsiderDb.batch();
      hijackBatch.set(
        outsiderDb.doc(`churches/${CHURCH_A}/members/${UID_OUTSIDER}`),
        buildChurchMemberDoc(CHURCH_A, UID_OUTSIDER, 'Church Overseer', UID_OUTSIDER)
      );
      await assertFails(hijackBatch.commit());

      // Reject extra unknown field on Church settings
      await assertFails(
        overseerADb.doc(`churches/${CHURCH_A}/settings/default`).update({
          hierarchyTiers: [{ title: 'Super Overseer', level: 0 }],
          updatedAt: serverTs(),
        })
      );

      // Reject forged fixed timestamp instead of request.time
      await assertFails(
        overseerADb.doc(`churches/${CHURCH_A}`).update({
          motto: 'Backdated change',
          updatedAt: fixedTs('2025-01-01T00:00:00Z'),
        })
      );

      // Reject invalid permanentPosition on invitation & invalid requestedPosition on joinRequest
      await assertFails(
        overseerADb.doc(`churches/${CHURCH_A}/invitations/inv_bad_pos`).set({
          id: 'inv_bad_pos',
          churchId: CHURCH_A,
          invitedEmail: 'bad@church.test',
          targetPosition: 'Church Overseer',
          invitedByUid: UID_OVERSEER_A,
          status: 'Pending',
          createdAt: serverTs(),
          updatedAt: serverTs(),
        })
      );
      await assertFails(
        outsiderDb.doc(`churches/${CHURCH_A}/joinRequests/${UID_OUTSIDER}`).set({
          uid: UID_OUTSIDER,
          churchId: CHURCH_A,
          fullName: 'Privilege Seeker',
          requestedPosition: 'Assistant Pastor',
          note: '',
          status: 'Pending',
          createdAt: serverTs(),
          updatedAt: serverTs(),
        })
      );
      await assertSucceeds(
        outsiderDb.doc(`churches/${CHURCH_A}/joinRequests/${UID_OUTSIDER}`).set({
          uid: UID_OUTSIDER,
          churchId: CHURCH_A,
          fullName: 'Legitimate Member',
          requestedPosition: 'Team Member',
          note: 'Joining church team',
          status: 'Pending',
          createdAt: serverTs(),
          updatedAt: serverTs(),
        })
      );

      // Reject invalid ISO date format & inverted expirationDate < publishDate on announcements
      await assertFails(
        overseerADb.doc(`churches/${CHURCH_A}/announcements/ann_bad_date`).set({
          id: 'ann_bad_date',
          churchId: CHURCH_A,
          title: 'Bad Date Announcement',
          body: 'Non-ISO publish date should fail.',
          authorId: 'ldr_a_overseer',
          authorUid: UID_OVERSEER_A,
          audience: 'Selected Groups',
          targetGroupIds: ['grp_a_1'],
          status: 'Published',
          publishDate: '12/01/2026',
          isPinned: false,
          createdAt: serverTs(),
          updatedAt: serverTs(),
          createdByUid: UID_OVERSEER_A,
        })
      );
      await assertFails(
        overseerADb.doc(`churches/${CHURCH_A}/announcements/ann_inverted_date`).set({
          id: 'ann_inverted_date',
          churchId: CHURCH_A,
          title: 'Inverted Date Range',
          body: 'Expiration precedes publishDate.',
          authorId: 'ldr_a_overseer',
          authorUid: UID_OVERSEER_A,
          audience: 'Selected Groups',
          targetGroupIds: ['grp_a_1'],
          status: 'Published',
          publishDate: '2026-12-10',
          expirationDate: '2026-12-01',
          isPinned: false,
          createdAt: serverTs(),
          updatedAt: serverTs(),
          createdByUid: UID_OVERSEER_A,
        })
      );
    });
  });
});
