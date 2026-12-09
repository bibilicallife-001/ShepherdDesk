import {
  ActivityFeedItem,
  Announcement,
  AppNotification,
  CalendarEvent,
  ChurchGroup,
  ChurchWorkspace,
  LeaderProfile,
  Meeting,
  MinistryTask,
  MonthlyServicePlan,
  WeeklyService,
} from '../types/domain';

/**
 * Phase 1 Clean Workspace Defaults.
 * Contains NO fictional people, NO invented church profiles, and NO fabricated records.
 * Users create genuine demonstration records directly through the ShepherdDesk interface.
 */

export function createBlankWorkspace(params?: {
  id?: string;
  name?: string;
  shortName?: string;
  city?: string;
  country?: string;
  primaryVenue?: string;
  denominationOrNetwork?: string;
  motto?: string;
}): ChurchWorkspace {
  const id = params?.id || `workspace-${Date.now().toString(36)}`;
  const name = params?.name?.trim() || 'Church Workspace';
  const shortName = params?.shortName?.trim() || (name.length > 18 ? name.slice(0, 18) : name);

  return {
    id,
    name,
    shortName,
    city: params?.city?.trim() || '',
    country: params?.country?.trim() || '',
    denominationOrNetwork: params?.denominationOrNetwork?.trim() || '',
    primaryVenue: params?.primaryVenue?.trim() || '',
    establishedYear: new Date().getFullYear(),
    overseerId: '',
    motto: params?.motto?.trim() || '',
    settings: {
      churchId: id,
      tagline: 'Leadership. Coordination. Ministry.',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      weekStartsOn: 'Sunday',
      defaultServiceDurationMins: 120,
      allowMonthlyLeaderGuestAppointment: true,
      requireTaskAcknowledgement: true,
      serviceCategories: [
        'Sunday Service',
        'Communion Service',
        'Midweek Service',
        'Prayer Gathering',
        'Special Service',
      ],
      groupCategories: [
        'Worship & Music',
        'Technical & Media',
        'Hospitality & Ushering',
        'Pastoral & Care',
        'Generational Ministry',
      ],
      hierarchyTiers: [
        {
          id: `${id}-tier-1`,
          title: 'Church Overseer',
          level: 1,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${id}-tier-2`,
          title: 'Assistant Pastor',
          level: 2,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${id}-tier-3`,
          title: 'Minister',
          level: 3,
          canLeadMonthlyService: true,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${id}-tier-4`,
          title: 'Group Leader',
          level: 4,
          canLeadMonthlyService: false,
          canLeadWeeklyService: true,
          canDelegateTasks: true,
        },
        {
          id: `${id}-tier-5`,
          title: 'Team Leader',
          level: 5,
          canLeadMonthlyService: false,
          canLeadWeeklyService: false,
          canDelegateTasks: true,
        },
        {
          id: `${id}-tier-6`,
          title: 'Team Member',
          level: 6,
          canLeadMonthlyService: false,
          canLeadWeeklyService: false,
          canDelegateTasks: false,
        },
      ],
      notificationPreferences: {
        appointments: true,
        taskAssignments: true,
        taskAcknowledgements: true,
        deadlines: true,
        announcements: true,
        scheduleChanges: true,
      },
    },
  };
}

export const INITIAL_WORKSPACES: ChurchWorkspace[] = [
  createBlankWorkspace({
    id: 'workspace-primary',
    name: 'Church Workspace',
    shortName: 'Workspace',
  }),
];

export const INITIAL_LEADERS: LeaderProfile[] = [];
export const INITIAL_GROUPS: ChurchGroup[] = [];
export const INITIAL_MONTHLY_PLANS: MonthlyServicePlan[] = [];
export const INITIAL_SERVICES: WeeklyService[] = [];
export const INITIAL_CALENDAR_EVENTS: CalendarEvent[] = [];
export const INITIAL_TASKS: MinistryTask[] = [];
export const INITIAL_NOTIFICATIONS: AppNotification[] = [];
export const INITIAL_ANNOUNCEMENTS: Announcement[] = [];
export const INITIAL_MEETINGS: Meeting[] = [];
export const INITIAL_ACTIVITY_FEED: ActivityFeedItem[] = [];
