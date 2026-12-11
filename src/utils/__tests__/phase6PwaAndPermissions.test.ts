import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Announcement,
  CalendarEvent,
  DelegationRecord,
  DemoRole,
  Meeting,
  MinistryTask,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';
import {
  canEditAnnouncementInScope,
  canEditCalendarEventInScope,
  canEditMeetingInScope,
  canUpdateTaskInScope,
  getRoleCapabilities,
} from '../permissions';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  getSavedPushOptIn,
  isNotificationCategoryEnabled,
  loadUserNotificationPreferences,
  savePushOptIn,
  saveUserNotificationPreferences,
} from '../notificationPreferences';

const CHURCH_ID = 'church-alpha-01';

const sampleTask: MinistryTask = {
  id: 'task-1',
  churchId: CHURCH_ID,
  title: 'Prepare Communion Elements',
  description: 'Coordinate bread and cup trays before first service.',
  assigneeId: 'leader-team-1',
  assigneeUid: 'uid-team-1',
  assigningLeaderId: 'leader-grp-1',
  assigningLeaderUid: 'uid-grp-1',
  createdByUid: 'uid-grp-1',
  deadline: '2026-12-20',
  priority: TaskPriority.High,
  status: TaskStatus.AcknowledgementPending,
  notes: '',
  history: [],
  createdAt: '2026-12-10',
};

const sampleMeeting: Meeting = {
  id: 'mtg-1',
  churchId: CHURCH_ID,
  title: 'Choir Coordination Briefing',
  description: 'Review Sunday service transitions.',
  date: '2026-12-18',
  startTime: '18:00',
  endTime: '19:00',
  venue: 'Rehearsal Room',
  organizerId: 'leader-grp-1',
  organizerUid: 'uid-grp-1',
  createdByUid: 'uid-grp-1',
  participantIds: ['leader-grp-1', 'leader-team-1'],
  agenda: ['Opening prayer', 'Song list review'],
  minutes: '',
  actionItems: [],
  status: 'Scheduled',
};

const sampleEvent: CalendarEvent = {
  id: 'evt-1',
  churchId: CHURCH_ID,
  title: 'Worship Rehearsal',
  type: 'Rehearsal',
  date: '2026-12-19',
  startTime: '17:00',
  endTime: '19:00',
  venue: 'Main Sanctuary',
  organizerId: 'leader-grp-1',
  organizerUid: 'uid-grp-1',
  createdByUid: 'uid-grp-1',
  description: 'Weekly worship team preparation.',
};

const sampleAnnouncement: Announcement = {
  id: 'ann-1',
  churchId: CHURCH_ID,
  title: 'Rehearsal Call Time Update',
  body: 'All choir members arrive 30 minutes early.',
  authorId: 'leader-grp-1',
  authorUid: 'uid-grp-1',
  createdByUid: 'uid-grp-1',
  audience: 'Selected Groups',
  status: 'Published',
  publishDate: '2026-12-12',
  isPinned: false,
  createdAt: '2026-12-12',
};

function makeLocalStorageMock(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('Phase 5 & 6 Scoped Operational Permissions', () => {
  it('revokes default meeting management capability from WeeklyLeader unless delegated', () => {
    const weeklyCaps = getRoleCapabilities(DemoRole.WeeklyLeader);
    expect(weeklyCaps.canManageMeetings).toBe(false);
  });

  it('enforces canUpdateTaskInScope for assignees, creators, senior leaders, and guests', () => {
    expect(
      canUpdateTaskInScope({
        permanentPosition: PermanentPosition.Minister,
        uid: 'uid-other-minister',
        task: sampleTask,
      })
    ).toBe(true);

    expect(
      canUpdateTaskInScope({
        permanentPosition: PermanentPosition.TeamMember,
        uid: 'uid-team-1',
        leaderId: 'leader-team-1',
        task: sampleTask,
      })
    ).toBe(true);

    expect(
      canUpdateTaskInScope({
        permanentPosition: PermanentPosition.TeamMember,
        uid: 'uid-unrelated',
        leaderId: 'leader-unrelated',
        task: sampleTask,
      })
    ).toBe(false);

    expect(
      canUpdateTaskInScope({
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-guest-other',
        leaderId: 'leader-guest-other',
        task: sampleTask,
      })
    ).toBe(false);

    expect(
      canUpdateTaskInScope({
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-guest-assignee',
        leaderId: 'leader-guest-assignee',
        task: {
          ...sampleTask,
          assigneeId: 'leader-guest-assignee',
          assigneeUid: 'uid-guest-assignee',
        },
      })
    ).toBe(true);
  });

  it('enforces scoped meeting, event, and announcement edit rules and active delegation grants', () => {
    expect(
      canEditMeetingInScope({
        permanentPosition: PermanentPosition.GroupLeader,
        uid: 'uid-grp-1',
        leaderId: 'leader-grp-1',
        meeting: sampleMeeting,
      })
    ).toBe(true);

    expect(
      canEditMeetingInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-team-1',
        leaderId: 'leader-team-1',
        meeting: sampleMeeting,
      })
    ).toBe(false);

    expect(
      canEditMeetingInScope({
        permanentPosition: PermanentPosition.Guest,
        uid: 'uid-grp-1',
        leaderId: 'leader-grp-1',
        meeting: sampleMeeting,
      })
    ).toBe(false);

    const activeDelegation: DelegationRecord = {
      id: 'del-mtg-1',
      churchId: CHURCH_ID,
      delegatorLeaderId: 'leader-overseer',
      delegatorUid: 'uid-overseer',
      delegatorName: 'Overseer',
      delegateeLeaderId: 'leader-team-1',
      delegateeUid: 'uid-team-1',
      delegateeName: 'Team Lead',
      authority: 'SCHEDULE_MEETINGS',
      authorities: ['SCHEDULE_MEETINGS', 'CREATE_EVENTS', 'PUBLISH_ANNOUNCEMENTS'],
      scopeType: 'Church-wide',
      scopeLabel: 'Church-wide',
      startDate: '2026-12-01',
      expiryDate: '2026-12-31',
      canSubdelegate: false,
      overseerApprovedSubdelegation: false,
      status: 'Active',
      notes: 'Operational backup',
      createdAt: '2026-12-01',
      updatedAt: '2026-12-01',
      createdByUid: 'uid-overseer',
    };

    expect(
      canEditMeetingInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-team-1',
        meeting: sampleMeeting,
        delegations: [activeDelegation],
        todayIso: '2026-12-15',
      })
    ).toBe(true);

    // Expired delegation immediately ceases authorizing scoped edits
    expect(
      canEditMeetingInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-team-1',
        meeting: sampleMeeting,
        delegations: [activeDelegation],
        todayIso: '2027-01-01',
      })
    ).toBe(false);

    expect(
      canEditCalendarEventInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-other',
        event: sampleEvent,
      })
    ).toBe(false);

    expect(
      canEditCalendarEventInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-team-1',
        event: sampleEvent,
        delegations: [activeDelegation],
        todayIso: '2026-12-15',
      })
    ).toBe(true);

    expect(
      canEditAnnouncementInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-other',
        announcement: sampleAnnouncement,
      })
    ).toBe(false);

    expect(
      canEditAnnouncementInScope({
        permanentPosition: PermanentPosition.TeamLeader,
        uid: 'uid-team-1',
        announcement: sampleAnnouncement,
        delegations: [activeDelegation],
        todayIso: '2026-12-15',
      })
    ).toBe(true);
  });
});

describe('Phase 6 Notification Preferences & Device Push Opt-In', () => {
  beforeEach(() => {
    const storage = makeLocalStorageMock();
    vi.stubGlobal('window', { localStorage: storage });
    vi.stubGlobal('localStorage', storage);
  });

  it('persists per-user and per-church notification preferences cleanly', () => {
    const uidA = 'uid-alpha';
    const uidB = 'uid-beta';
    const churchA = 'church-1';
    const churchB = 'church-2';

    expect(loadUserNotificationPreferences(uidA, churchA)).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );

    saveUserNotificationPreferences(uidA, churchA, {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      deadlines: false,
      announcements: false,
    });

    const loadedA = loadUserNotificationPreferences(uidA, churchA);
    expect(loadedA.deadlines).toBe(false);
    expect(loadedA.announcements).toBe(false);
    expect(loadedA.appointments).toBe(true);

    // Other church and other user stay isolated
    expect(loadUserNotificationPreferences(uidA, churchB)).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );
    expect(loadUserNotificationPreferences(uidB, churchA)).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES
    );
  });

  it('maps every NotificationCategory accurately to preference flags', () => {
    const prefs = {
      appointments: false,
      taskAssignments: true,
      taskAcknowledgements: false,
      deadlines: false,
      announcements: true,
      scheduleChanges: false,
    };

    expect(isNotificationCategoryEnabled('Appointments', prefs)).toBe(false);
    expect(isNotificationCategoryEnabled('Task Assignments', prefs)).toBe(true);
    expect(isNotificationCategoryEnabled('Completed Duties', prefs)).toBe(true);
    expect(isNotificationCategoryEnabled('Acknowledgements', prefs)).toBe(false);
    expect(isNotificationCategoryEnabled('Deadlines', prefs)).toBe(false);
    expect(isNotificationCategoryEnabled('Announcements', prefs)).toBe(true);
    expect(isNotificationCategoryEnabled('Schedule Changes', prefs)).toBe(false);
    expect(isNotificationCategoryEnabled('Events', prefs)).toBe(false);
  });

  it('tracks push notification opt-in per user', () => {
    expect(getSavedPushOptIn('uid-1')).toBe(false);
    savePushOptIn('uid-1', true);
    expect(getSavedPushOptIn('uid-1')).toBe(true);
    expect(getSavedPushOptIn('uid-2')).toBe(false);
    savePushOptIn('uid-1', false);
    expect(getSavedPushOptIn('uid-1')).toBe(false);
  });
});
