/**
 * Core tenant-aware domain models for ShepherdDesk.
 * Structured for future Cloud Firestore mapping and shared Kotlin/Jetpack Compose Android models.
 */

export type AppRoute =
  | 'dashboard'
  | 'leadership'
  | 'monthly-planning'
  | 'monthly-workspace'
  | 'services'
  | 'groups'
  | 'calendar'
  | 'tasks'
  | 'notifications'
  | 'announcements'
  | 'meetings'
  | 'reports'
  | 'settings';

export enum DemoRole {
  ChurchOverseer = 'Church Overseer',
  AssistantPastor = 'Assistant Pastor',
  Minister = 'Minister',
  MonthlyLeader = 'Monthly Leader',
  WeeklyLeader = 'Weekly Leader',
  GroupLeader = 'Group Leader',
  TeamLeader = 'Team Leader',
  TeamMember = 'Team Member',
  GuestLeader = 'Guest Leader',
}

/**
 * Permanent organizational roles within a church hierarchy.
 * Kept strictly separate from temporary service appointments.
 */
export enum PermanentPosition {
  ChurchOverseer = 'Church Overseer',
  AssistantPastor = 'Assistant Pastor',
  Minister = 'Minister',
  GroupLeader = 'Group Leader',
  TeamLeader = 'Team Leader',
  TeamMember = 'Team Member',
  Guest = 'Guest',
}

export interface PermanentHierarchyTierMeta {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  position: PermanentPosition;
  pluralTitle: string;
  description: string;
}

export const PERMANENT_HIERARCHY_TIERS: PermanentHierarchyTierMeta[] = [
  {
    level: 1,
    position: PermanentPosition.ChurchOverseer,
    pluralTitle: 'Church Overseer',
    description:
      'Highest operational authority within the church. Governs permanent leadership structure, appointments, delegations, plan publication, and workspace settings.',
  },
  {
    level: 2,
    position: PermanentPosition.AssistantPastor,
    pluralTitle: 'Assistant Pastors',
    description:
      'Senior pastoral leadership assisting the Church Overseer across ministry coordination, personnel onboarding, groups, and operational reporting.',
  },
  {
    level: 3,
    position: PermanentPosition.Minister,
    pluralTitle: 'Ministers',
    description:
      'Ordained ministry leaders overseeing departments, services, events, announcements, and assigned service planning.',
  },
  {
    level: 4,
    position: PermanentPosition.GroupLeader,
    pluralTitle: 'Group Leaders',
    description:
      'Leaders coordinating specific ministry groups, rehearsals, group activities, and team rosters.',
  },
  {
    level: 5,
    position: PermanentPosition.TeamLeader,
    pluralTitle: 'Team Leaders',
    description:
      'Unit coordinators guiding service teams, task execution, and shift readiness.',
  },
  {
    level: 6,
    position: PermanentPosition.TeamMember,
    pluralTitle: 'Team Members',
    description:
      'Active serving members fulfilling assigned ministry duties, schedules, and service checklists.',
  },
];

export function getPermanentPositionTierLevel(position: PermanentPosition): number {
  const found = PERMANENT_HIERARCHY_TIERS.find((t) => t.position === position);
  return found ? found.level : 99;
}

/**
 * Temporary operational appointments for a given month, week, or special engagement.
 * Strictly separate from permanent church hierarchy positions.
 */
export enum TemporaryAppointmentType {
  MonthlyServiceLeader = 'Monthly Service Leader',
  WeeklyServiceLeader = 'Weekly Service Leader',
  GuestLeader = 'Guest Leader',
}

export const SERVICE_TYPE_PRESETS: string[] = [
  'Sunday Service',
  'Wednesday Intercessory Prayer',
  'Friday Bible Study',
  'Communion Service',
  'Midweek Service',
  'Prayer Gathering',
  'Special Service',
];

export interface HierarchyTierConfig {
  id: string;
  title: string;
  level: number;
  canLeadMonthlyService: boolean;
  canLeadWeeklyService: boolean;
  canDelegateTasks: boolean;
}

export interface ChurchSettings {
  churchId: string;
  tagline: string;
  timezone: string;
  weekStartsOn: 'Sunday' | 'Monday';
  defaultServiceDurationMins: number;
  allowMonthlyLeaderGuestAppointment: boolean;
  requireTaskAcknowledgement: boolean;
  serviceCategories: string[];
  groupCategories: string[];
  hierarchyTiers: HierarchyTierConfig[];
  notificationPreferences: {
    appointments: boolean;
    taskAssignments: boolean;
    taskAcknowledgements: boolean;
    deadlines: boolean;
    announcements: boolean;
    scheduleChanges: boolean;
  };
}

export interface ChurchWorkspace {
  id: string;
  name: string;
  shortName: string;
  city: string;
  country: string;
  countryCode?: string;
  subdivisionLabel?: string;
  subdivisionCode?: string;
  subdivisionName?: string;
  addressLine?: string;
  locationNotes?: string;
  contactDialCode?: string;
  contactPhone?: string;
  fullContactPhone?: string;
  contactEmail?: string;
  website?: string;
  logoUrl?: string;
  denominationOrNetwork: string;
  primaryVenue: string;
  establishedYear: number;
  overseerId: string;
  motto: string;
  settings: ChurchSettings;
}

export interface ShepherdDeskUserProfile {
  uid: string;
  firstName: string;
  lastName: string;
  displayName: string;
  email: string;
  phoneDialCode: string;
  phoneNumber: string;
  fullPhone: string;
  countryCode: string;
  countryName: string;
  subdivisionLabel: string;
  subdivisionCode: string;
  subdivisionName: string;
  city: string;
  addressLine: string;
  avatarUrl?: string;
  preferredLanguage: string;
  timezone: string;
  onboardingStatus: 'incomplete' | 'completed';
  activeChurchId?: string;
  termsAcceptedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserChurchMembership {
  uid: string;
  churchId: string;
  churchName: string;
  churchShortName: string;
  churchCity: string;
  churchCountry: string;
  permanentPosition: PermanentPosition;
  status: 'Active' | 'Suspended' | 'Revoked';
  joinedAt: string;
  updatedAt: string;
}

export interface SessionRecoveryDiagnostics {
  code: string;
  httpStatus: number;
  denialCategory:
    | 'firestore-security-rules'
    | 'admin-iam-unavailable'
    | 'auth-token'
    | 'membership'
    | 'tenant'
    | 'config'
    | 'service-unavailable'
    | 'proxy-or-non-json';
  authSource: 'admin-sdk' | 'caller-rest-fallback' | 'token-verification' | 'upstream';
  adminIamDenied: boolean;
  firestoreOperation?: 'get' | 'list' | 'runQuery';
  firestorePathPattern?: string;
  runQueryAttempted?: boolean;
  runQueryStatus?: number;
  directMembershipFallbackAttempted?: boolean;
  directMembershipFallbackStatus?: number;
  hasActiveChurchHint?: boolean;
  projectId?: string;
  databaseId?: string;
}

export interface OnboardingSessionSnapshot {
  sessionState?: 'authenticated' | 'onboarding-required' | 'onboarding-incomplete';
  profile: ShepherdDeskUserProfile | null;
  memberships: UserChurchMembership[];
  workspaces: ChurchWorkspace[];
}

export interface AssignmentHistoryEntry {
  id: string;
  type: TemporaryAppointmentType | 'Permanent Role' | 'Group Leadership' | 'Delegation';
  title: string;
  periodLabel: string;
  appointedByName: string;
  status: 'Active' | 'Completed' | 'Cancelled' | 'Replaced' | 'Revoked';
  date: string;
}

export interface LeaderProfile {
  id: string;
  churchId: string;
  linkedUid?: string;
  fullName: string;
  email: string;
  phone: string;
  avatarUrl?: string;
  permanentPosition: PermanentPosition;
  customPositionTitle?: string;
  reportsToId?: string;
  isGuest: boolean;
  guestOrganization?: string;
  groupIds: string[];
  responsibilities: string[];
  bio: string;
  joinedDate: string;
  activeStatus: 'Active' | 'On Leave' | 'Visiting';
  assignmentHistory: AssignmentHistoryEntry[];
  createdAt?: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
}

export interface GroupActivity {
  id: string;
  churchId: string;
  groupId: string;
  title: string;
  date: string;
  time: string;
  venue: string;
  coordinatorId: string;
  notes: string;
  status: 'Scheduled' | 'Completed';
}

export interface GroupMembershipRecord {
  id: string;
  churchId: string;
  groupId: string;
  leaderId: string;
  memberUid?: string;
  role: 'Group Leader' | 'Assistant Leader' | 'Member';
  status: 'Active' | 'Removed';
  joinedAt: string;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
  updatedByUid?: string;
}

export interface ChurchGroup {
  id: string;
  churchId: string;
  name: string;
  category: string;
  description: string;
  leaderId: string;
  leaderUid?: string;
  assistantLeaderId?: string;
  memberIds: string[];
  meetingSchedule: string;
  activities: GroupActivity[];
  status?: 'Active' | 'Archived';
  createdAt: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
}

export interface ServiceChecklistItem {
  id: string;
  label: string;
  assignedGroupId?: string;
  completed: boolean;
}

export interface WeeklyService {
  id: string;
  churchId: string;
  monthlyPlanId: string;
  weekNumber: number;
  title: string;
  category: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  venue: string;
  monthlyLeaderId: string;
  monthlyLeaderUid?: string;
  weeklyLeaderId?: string;
  weeklyLeaderUid?: string;
  guestLeaderIds: string[];
  guestLeaderUids?: string[];
  assignedGroupIds: string[];
  description: string;
  checklist: ServiceChecklistItem[];
  status: 'Draft' | 'Scheduled' | 'Confirmed' | 'Completed';
  appointmentStatus: 'Unassigned' | 'Pending Confirmation' | 'Confirmed';
  createdAt?: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
}

export interface MonthlyAppointmentHistory {
  id: string;
  action: string;
  actorName: string;
  targetName: string;
  timestamp: string;
  note?: string;
}

export interface MonthlyServicePlan {
  id: string;
  churchId: string;
  month: number; // 1-12
  year: number;
  theme: string;
  monthlyLeaderId?: string;
  monthlyLeaderUid?: string;
  appointedById: string;
  delegatedWeeklyAuthority: boolean;
  allowGuestAppointmentByMonthlyLeader: boolean;
  publicationStatus: 'Draft' | 'Published';
  publishedAt?: string;
  notes: string;
  history: MonthlyAppointmentHistory[];
  createdAt?: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
}

export type AppointmentScopeStatus = 'Active' | 'Completed' | 'Cancelled' | 'Revoked' | 'Replaced';

export interface LeadershipAppointment {
  id: string;
  churchId: string;
  appointmentType: TemporaryAppointmentType;
  targetLeaderId: string;
  targetLeaderName: string;
  targetUid?: string;
  planId?: string;
  serviceId?: string;
  month?: number;
  year?: number;
  delegatedWeeklyAuthority: boolean;
  allowGuestAppointment: boolean;
  appointedByUid: string;
  appointedByName: string;
  validFrom: string;
  validUntil?: string;
  responsibilities?: string[];
  permissions?: string[];
  scopeLabel?: string;
  status: AppointmentScopeStatus;
  cancelledAt?: string;
  cancelledByUid?: string;
  cancellationReason?: string;
  revokedAt?: string;
  revokedByUid?: string;
  revocationReason?: string;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
  updatedByUid?: string;
}

export type DelegatedAuthority =
  | 'APPOINT_WEEKLY_LEADERS'
  | 'APPOINT_GUEST_LEADERS'
  | 'MANAGE_SERVICE_SCHEDULE'
  | 'MANAGE_GROUP_ACTIVITIES'
  | 'ASSIGN_TASKS'
  | 'CREATE_EVENTS'
  | 'SCHEDULE_MEETINGS'
  | 'PUBLISH_ANNOUNCEMENTS'
  | 'VIEW_REPORTS';

export const DELEGATED_AUTHORITY_METADATA: Array<{
  authority: DelegatedAuthority;
  label: string;
  description: string;
}> = [
  {
    authority: 'APPOINT_WEEKLY_LEADERS',
    label: 'Appoint Weekly Service Leaders',
    description: 'Appoint Weekly Service Leaders for scheduled services within the delegated month.',
  },
  {
    authority: 'APPOINT_GUEST_LEADERS',
    label: 'Appoint Guest Leaders',
    description: 'Invite and scope visiting Guest Leaders strictly to assigned services.',
  },
  {
    authority: 'MANAGE_SERVICE_SCHEDULE',
    label: 'Manage Service Schedule',
    description: 'Create and coordinate weekly services and readiness checklists within scope.',
  },
  {
    authority: 'MANAGE_GROUP_ACTIVITIES',
    label: 'Manage Ministry Groups',
    description: 'Coordinate assigned ministry group schedules, activities, and rosters.',
  },
  {
    authority: 'ASSIGN_TASKS',
    label: 'Assign & Supervise Tasks',
    description: 'Create, assign, and track ministry duties across authorized teams.',
  },
  {
    authority: 'CREATE_EVENTS',
    label: 'Schedule Church Events',
    description: 'Create and update calendar events within delegated ministry scope.',
  },
  {
    authority: 'SCHEDULE_MEETINGS',
    label: 'Schedule Meetings',
    description: 'Organize leadership and ministry coordination meetings and agendas.',
  },
  {
    authority: 'PUBLISH_ANNOUNCEMENTS',
    label: 'Publish Announcements',
    description: 'Send official announcements to targeted leadership teams or ministry groups.',
  },
  {
    authority: 'VIEW_REPORTS',
    label: 'View Operational Reports',
    description: 'Access church readiness, task, and ministry coordination reports.',
  },
];

export type DelegationScopeType =
  | 'Church-wide'
  | 'Monthly Cycle'
  | 'Service'
  | 'Ministry Group';

export type DelegationStatus = 'Active' | 'Revoked' | 'Expired';

export interface DelegationRecord {
  id: string;
  churchId: string;
  delegatorLeaderId: string;
  delegatorUid: string;
  delegatorName: string;
  delegateeLeaderId: string;
  delegateeUid?: string;
  delegateeName: string;
  authority: DelegatedAuthority;
  authorities: DelegatedAuthority[];
  scopeType: DelegationScopeType;
  scopeId?: string;
  scopeLabel: string;
  startDate: string; // YYYY-MM-DD
  expiryDate: string; // YYYY-MM-DD
  status: DelegationStatus;
  canSubdelegate: boolean;
  overseerApprovedSubdelegation: boolean;
  notes: string;
  revokedAt?: string;
  revokedByUid?: string;
  revocationReason?: string;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
  updatedByUid?: string;
}

export type CalendarEntryType =
  | 'Regular Service'
  | 'Midweek Service'
  | 'Special Service'
  | 'Conference'
  | 'Meeting'
  | 'Rehearsal'
  | 'Group Activity'
  | 'Leadership Appointment'
  | 'Task Deadline'
  | 'Guest Engagement';

export interface CalendarEvent {
  id: string;
  churchId: string;
  title: string;
  type: CalendarEntryType;
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  venue: string;
  organizerId: string;
  organizerUid?: string;
  relatedGroupId?: string;
  relatedServiceId?: string;
  relatedMeetingId?: string;
  description: string;
  attendeeCount?: number;
  status?: 'Scheduled' | 'Completed' | 'Cancelled';
  createdAt?: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
}

export enum TaskStatus {
  NotStarted = 'Not Started',
  AcknowledgementPending = 'Acknowledgement Pending',
  InProgress = 'In Progress',
  Completed = 'Completed',
  Overdue = 'Overdue',
  Cancelled = 'Cancelled',
}

export enum TaskPriority {
  Low = 'Low',
  Medium = 'Medium',
  High = 'High',
  Urgent = 'Urgent',
}

export interface TaskHistoryEntry {
  id: string;
  timestamp: string;
  actorName: string;
  action: string;
}

export interface MinistryTask {
  id: string;
  churchId: string;
  title: string;
  description: string;
  assigneeId: string;
  assigneeUid?: string;
  assigningLeaderId: string;
  assigningLeaderUid?: string;
  groupId?: string;
  serviceId?: string;
  eventId?: string;
  createdAt: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
  deadline: string; // YYYY-MM-DD
  priority: TaskPriority;
  status: TaskStatus;
  acknowledgedAt?: string;
  notes: string;
  history: TaskHistoryEntry[];
}

export type NotificationCategory =
  | 'Appointments'
  | 'Task Assignments'
  | 'Acknowledgements'
  | 'Deadlines'
  | 'Schedule Changes'
  | 'Events'
  | 'Announcements'
  | 'Completed Duties';

export interface AppNotification {
  id: string;
  churchId: string;
  recipientUid?: string;
  category: NotificationCategory;
  title: string;
  message: string;
  timestamp: string;
  isRead: boolean;
  targetRoute: AppRoute;
  targetRecordId?: string;
  status?: 'Unread' | 'Read';
  createdAt?: string;
  updatedAt?: string;
  createdByUid?: string;
}

export type AnnouncementAudience =
  | 'All Church Leadership'
  | 'Assistant Pastors'
  | 'Ministers'
  | 'Selected Groups'
  | 'Selected Leaders'
  | 'Specific Service Teams';

export interface Announcement {
  id: string;
  churchId: string;
  title: string;
  body: string;
  authorId: string;
  authorUid?: string;
  audience: AnnouncementAudience;
  targetGroupIds?: string[];
  targetLeaderIds?: string[];
  targetLeaderUids?: string[];
  status: 'Published' | 'Scheduled';
  publishDate: string;
  expirationDate?: string;
  isPinned: boolean;
  createdAt: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
}

export interface MeetingActionItem {
  id: string;
  title: string;
  ownerId: string;
  dueDate: string;
  completed: boolean;
  linkedTaskId?: string;
}

export interface Meeting {
  id: string;
  churchId: string;
  title: string;
  description: string;
  date: string;
  startTime: string;
  endTime: string;
  venue: string;
  organizerId: string;
  organizerUid?: string;
  participantIds: string[];
  agenda: string[];
  minutes: string;
  actionItems: MeetingActionItem[];
  status: 'Scheduled' | 'In Progress' | 'Completed' | 'Cancelled';
  createdAt?: string;
  updatedAt?: string;
  createdByUid?: string;
  updatedByUid?: string;
}

export interface ActivityFeedItem {
  id: string;
  churchId: string;
  type: 'appointment' | 'task' | 'completion' | 'schedule' | 'announcement' | 'meeting';
  title: string;
  detail: string;
  actorName: string;
  timestamp: string;
  route: AppRoute;
  createdAt?: string;
  createdByUid?: string;
}

export interface OperationalReportRecord {
  id: string;
  churchId: string;
  title: string;
  periodLabel: string;
  status: 'Generated' | 'Archived';
  summaryMetrics: {
    totalLeaders: number;
    activeGroups: number;
    totalServices: number;
    servicesWithWeeklyLead: number;
    serviceReadinessPct: number;
    totalTasks: number;
    completedTasks: number;
    overdueTasks: number;
    ackPendingTasks: number;
    upcomingEvents: number;
    meetingsCount: number;
  };
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
  updatedByUid?: string;
}

export interface AuditLogEntry {
  id: string;
  churchId: string;
  action: string;
  actorUid: string;
  targetCollection: string;
  targetRecordId: string;
  targetUid: string;
  summary: string;
  createdAt: string;
}

export type JoinRequestStatus = 'Pending' | 'Approved' | 'Declined';

export interface JoinRequestRecord {
  uid: string;
  churchId: string;
  fullName: string;
  requestedPosition: PermanentPosition;
  note: string;
  status: JoinRequestStatus;
  createdAt: string;
  updatedAt: string;
}
