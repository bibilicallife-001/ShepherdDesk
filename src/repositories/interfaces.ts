import {
  ActivityFeedItem,
  Announcement,
  AppNotification,
  AuditLogEntry,
  CalendarEvent,
  ChurchGroup,
  ChurchSettings,
  ChurchWorkspace,
  DelegationRecord,
  GroupMembershipRecord,
  LeaderProfile,
  LeadershipAppointment,
  Meeting,
  MinistryTask,
  MonthlyServicePlan,
  OperationalReportRecord,
  WeeklyService,
} from '../types/domain';

export type UnsubscribeFn = () => void;

export interface ListOptions {
  pageSize?: number;
  cursor?: unknown;
}

export interface PagedResult<T> {
  items: T[];
  hasMore: boolean;
  nextCursor: unknown;
}

export interface AuditContext {
  actorUid: string;
  summary: string;
  action: string;
  targetUid?: string;
}

export interface IChurchRepository {
  listWorkspaces(uid: string): Promise<ChurchWorkspace[]>;
  getWorkspace(churchId: string): Promise<ChurchWorkspace | undefined>;
  updateWorkspace(churchId: string, updates: Partial<ChurchWorkspace>, actorUid: string): Promise<void>;
  updateSettings(churchId: string, updates: Partial<ChurchSettings>, actorUid: string): Promise<void>;
}

export interface ILeaderRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<LeaderProfile>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: LeaderProfile[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  create(churchId: string, leader: LeaderProfile, actorUid: string): Promise<LeaderProfile>;
  update(churchId: string, leaderId: string, updates: Partial<LeaderProfile>, actorUid: string): Promise<void>;
}

export interface IServicePlanRepository {
  listPlansByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<MonthlyServicePlan>>;
  subscribePlansByChurch(
    churchId: string,
    onData: (items: MonthlyServicePlan[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsertPlan(churchId: string, plan: MonthlyServicePlan, audit: AuditContext): Promise<MonthlyServicePlan>;
  listServicesByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<WeeklyService>>;
  subscribeServicesByChurch(
    churchId: string,
    onData: (items: WeeklyService[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsertService(churchId: string, service: WeeklyService, audit: AuditContext): Promise<WeeklyService>;
  deleteService(churchId: string, serviceId: string, actorUid: string): Promise<void>;
}

export interface IAppointmentRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<LeadershipAppointment>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: LeadershipAppointment[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsert(churchId: string, appointment: LeadershipAppointment, audit: AuditContext): Promise<LeadershipAppointment>;
  revoke(
    churchId: string,
    appointmentId: string,
    actorUid: string,
    reason: string
  ): Promise<void>;
  cancel(
    churchId: string,
    appointmentId: string,
    actorUid: string,
    reason: string
  ): Promise<void>;
}

export interface IDelegationRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<DelegationRecord>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: DelegationRecord[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsert(churchId: string, delegation: DelegationRecord, audit: AuditContext): Promise<DelegationRecord>;
  revoke(
    churchId: string,
    delegationId: string,
    actorUid: string,
    reason: string
  ): Promise<void>;
}

export interface IGroupRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<ChurchGroup>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: ChurchGroup[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsert(churchId: string, group: ChurchGroup, audit: AuditContext): Promise<ChurchGroup>;
  syncMembershipRecord(
    churchId: string,
    groupId: string,
    record: GroupMembershipRecord,
    actorUid: string
  ): Promise<void>;
  delete(churchId: string, groupId: string, actorUid: string): Promise<void>;
}

export interface ICalendarRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<CalendarEvent>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: CalendarEvent[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsert(churchId: string, event: CalendarEvent, audit: AuditContext): Promise<CalendarEvent>;
  delete(churchId: string, eventId: string, actorUid: string): Promise<void>;
}

export interface ITaskRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<MinistryTask>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: MinistryTask[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsert(churchId: string, task: MinistryTask, audit: AuditContext): Promise<MinistryTask>;
  delete(churchId: string, taskId: string, actorUid: string): Promise<void>;
}

export interface INotificationRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<AppNotification>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: AppNotification[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  create(churchId: string, notification: AppNotification, actorUid: string): Promise<AppNotification>;
  markRead(churchId: string, notificationId: string, actorUid: string): Promise<void>;
  markAllRead(churchId: string, notificationIds: string[], actorUid: string): Promise<void>;
}

export interface IAnnouncementRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<Announcement>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: Announcement[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsert(churchId: string, announcement: Announcement, audit: AuditContext): Promise<Announcement>;
  delete(churchId: string, announcementId: string, actorUid: string): Promise<void>;
}

export interface IMeetingRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<Meeting>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: Meeting[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  upsert(churchId: string, meeting: Meeting, audit: AuditContext): Promise<Meeting>;
}

export interface IActivityFeedRepository {
  subscribeByChurch(
    churchId: string,
    onData: (items: ActivityFeedItem[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  append(churchId: string, item: ActivityFeedItem, actorUid: string): Promise<ActivityFeedItem>;
}

export interface IOperationalReportRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<OperationalReportRecord>>;
  subscribeByChurch(
    churchId: string,
    onData: (items: OperationalReportRecord[]) => void,
    onError: (error: Error) => void,
    pageSize?: number
  ): UnsubscribeFn;
  saveReport(
    churchId: string,
    report: OperationalReportRecord,
    actorUid: string
  ): Promise<OperationalReportRecord>;
}

export interface IAuditLogRepository {
  listByChurch(churchId: string, options?: ListOptions): Promise<PagedResult<AuditLogEntry>>;
  record(churchId: string, entry: AuditLogEntry): Promise<AuditLogEntry>;
}
