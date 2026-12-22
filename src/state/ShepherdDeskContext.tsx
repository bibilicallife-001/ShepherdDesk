import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { limit, onSnapshot, query, where } from 'firebase/firestore';
import { getFirebaseAuthInstance, getFirestoreInstance } from '../lib/firebase';
import {
  churchCollection,
  firestoreActivityFeedRepository,
  firestoreAnnouncementRepository,
  firestoreAppointmentRepository,
  firestoreAuditLogRepository,
  firestoreCalendarRepository,
  firestoreChurchRepository,
  firestoreDelegationRepository,
  firestoreGroupRepository,
  firestoreLeaderRepository,
  firestoreMeetingRepository,
  firestoreNotificationRepository,
  firestoreReportRepository,
  firestoreServicePlanRepository,
  firestoreTaskRepository,
  mapSnapshotDoc,
} from '../repositories/firestore';
import { DEFAULT_PAGE_SIZE } from '../repositories/firestore/firestoreHelpers';
import { appendUniquePage, mergeUniqueById } from '../utils/pagination';
import {
  chunkItems,
  removeCreatedItem,
  restoreDeletedItem,
  restoreUpdatedItem,
  restoreUpdatedItems,
  rollbackIdsBySnapshot,
} from '../utils/optimisticRollback';
import {
  INITIAL_ACTIVITY_FEED,
  INITIAL_ANNOUNCEMENTS,
  INITIAL_CALENDAR_EVENTS,
  INITIAL_GROUPS,
  INITIAL_LEADERS,
  INITIAL_MEETINGS,
  INITIAL_MONTHLY_PLANS,
  INITIAL_NOTIFICATIONS,
  INITIAL_SERVICES,
  INITIAL_TASKS,
  INITIAL_WORKSPACES,
} from '../repositories/mockData';
import {
  ActivityFeedItem,
  Announcement,
  AppNotification,
  AppointmentScopeStatus,
  AppRoute,
  AuditLogEntry,
  CalendarEvent,
  ChurchGroup,
  ChurchSettings,
  ChurchWorkspace,
  DelegatedAuthority,
  DelegationRecord,
  DelegationScopeType,
  DemoRole,
  GroupActivity,
  LeaderProfile,
  LeadershipAppointment,
  Meeting,
  MinistryTask,
  MonthlyServicePlan,
  OperationalReportRecord,
  PermanentPosition,
  ShepherdDeskUserProfile,
  TaskStatus,
  TemporaryAppointmentType,
  UserChurchMembership,
  WeeklyService,
} from '../types/domain';
import {
  canAppointGuestLeaderInScope,
  canAppointWeeklyLeaderInScope,
  canAssignPermanentPosition,
  canDelegateAuthority,
  canEditAnnouncementInScope,
  canPublishAnnouncementAudience,
  computeEffectiveWorkspaceCapabilities,
  filterAnnouncementsForViewer,
  filterCalendarEventsForViewer,
  filterServicesForViewer,
  filterTasksForViewer,
  getRoleCapabilities,
  isGuestRoutePermitted,
  RoleCapabilities,
} from '../utils/permissions';
import {
  delegationCreateSchema,
  findWeeklyServiceLeaderConflict,
  isDateInMonthYear,
} from '../utils/validation';
import {
  getSavedPushOptIn,
  isNotificationCategoryEnabled,
  loadUserNotificationPreferences,
  saveUserNotificationPreferences,
  showServiceWorkerDeviceNotification,
} from '../utils/notificationPreferences';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: 'success' | 'info' | 'warning';
}

interface ShepherdDeskContextValue {
  // Navigation & Theme & Role Controls
  activeRoute: AppRoute;
  navigate: (route: AppRoute, recordId?: string) => void;
  selectedRecordId: string | null;
  clearSelectedRecord: () => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  demoRole: DemoRole;
  setDemoRole: (role: DemoRole) => void;
  capabilities: RoleCapabilities;
  currentDemoLeader: LeaderProfile | undefined;
  effectivePermanentPosition: PermanentPosition;
  isGuestUser: boolean;
  actorUid: string;
  userEmail: string;

  // Live Sync Status
  isLoadingWorkspaceData: boolean;
  workspaceDataError: string | null;
  isOffline: boolean;
  clearWorkspaceDataError: () => void;

  // Multi-Church Tenant Context
  workspaces: ChurchWorkspace[];
  activeChurch: ChurchWorkspace;
  switchChurch: (churchId: string) => void;
  updateChurchProfile: (updates: Partial<ChurchWorkspace>) => void;
  updateChurchSettings: (updates: Partial<ChurchSettings>) => void;

  // Tenant-filtered Data Collections
  leaders: LeaderProfile[];
  groups: ChurchGroup[];
  monthlyPlans: MonthlyServicePlan[];
  appointments: LeadershipAppointment[];
  delegations: DelegationRecord[];
  services: WeeklyService[];
  calendarEvents: CalendarEvent[];
  tasks: MinistryTask[];
  notifications: AppNotification[];
  announcements: Announcement[];
  meetings: Meeting[];
  activityFeed: ActivityFeedItem[];
  reports: OperationalReportRecord[];
  auditLogs: AuditLogEntry[];
  hasMoreReports: boolean;
  isLoadingMoreReports: boolean;
  loadMoreReports: () => Promise<void>;
  hasMoreAuditLogs: boolean;
  isLoadingMoreAuditLogs: boolean;
  loadMoreAuditLogs: () => Promise<void>;

  // Lookup Helpers
  getLeaderById: (id?: string) => LeaderProfile | undefined;
  getGroupById: (id?: string) => ChurchGroup | undefined;

  // Operational Actions
  addLeader: (leader: Omit<LeaderProfile, 'id' | 'churchId' | 'assignmentHistory'>) => LeaderProfile;
  updateLeader: (leaderId: string, updates: Partial<LeaderProfile>) => void;
  updateLeaderPermanentPosition: (
    leaderId: string,
    nextPosition: PermanentPosition,
    options?: {
      customPositionTitle?: string;
      reportsToId?: string;
      responsibilities?: string[];
      activeStatus?: LeaderProfile['activeStatus'];
    }
  ) => { ok: boolean; error?: string };

  createGroup: (group: Omit<ChurchGroup, 'id' | 'churchId' | 'activities' | 'createdAt'>) => ChurchGroup;
  updateGroup: (groupId: string, updates: Partial<ChurchGroup>) => void;
  addGroupActivity: (groupId: string, activity: Omit<GroupActivity, 'id' | 'churchId' | 'groupId'>) => void;

  ensureMonthlyPlan: (
    month: number,
    year: number,
    theme?: string,
    options?: { deferPersist?: boolean }
  ) => MonthlyServicePlan;
  appointMonthlyLeader: (
    planId: string,
    leaderId: string,
    delegatedWeeklyAuthority: boolean,
    allowGuestAppointment: boolean,
    options?: {
      month?: number;
      year?: number;
      theme?: string;
      validFrom?: string;
      validUntil?: string;
      responsibilities?: string[];
      permissions?: string[];
    }
  ) => { ok: boolean; error?: string };
  revokeMonthlyPlanDelegation: (
    planId: string,
    options: {
      revokeWeeklyAuthority?: boolean;
      revokeGuestAuthority?: boolean;
      clearMonthlyLeader?: boolean;
      reason: string;
    }
  ) => void;
  publishMonthlyPlan: (planId: string) => void;

  createWeeklyService: (service: Omit<WeeklyService, 'id' | 'churchId'>) => WeeklyService | null;
  appointWeeklyLeader: (
    serviceId: string,
    leaderId: string,
    options?: {
      responsibilities?: string[];
      permissions?: string[];
    }
  ) => { ok: boolean; error?: string };
  appointGuestLeader: (
    serviceId: string,
    guestLeaderId: string,
    options?: {
      validFrom?: string;
      validUntil?: string;
      responsibilities?: string[];
      permissions?: string[];
    }
  ) => { ok: boolean; error?: string };
  revokeServiceAppointment: (
    serviceId: string,
    targetType: 'weekly' | 'guest',
    guestLeaderId?: string,
    reason?: string
  ) => void;
  cancelOrRevokeAppointment: (
    appointmentId: string,
    status: Extract<AppointmentScopeStatus, 'Cancelled' | 'Revoked' | 'Completed'>,
    reason?: string
  ) => void;
  updateService: (serviceId: string, updates: Partial<WeeklyService>) => void;
  toggleServiceChecklistItem: (serviceId: string, itemId: string) => void;
  addServiceChecklistItem: (serviceId: string, label: string, assignedGroupId?: string) => void;

  createDelegation: (input: {
    delegateeLeaderId: string;
    authorities: DelegatedAuthority[];
    scopeType: DelegationScopeType;
    scopeId?: string;
    scopeLabel: string;
    startDate: string;
    expiryDate: string;
    canSubdelegate?: boolean;
    overseerApprovedSubdelegation?: boolean;
    notes?: string;
  }) => { ok: boolean; error?: string; delegation?: DelegationRecord };
  revokeDelegation: (delegationId: string, reason?: string) => void;
  recordDeniedAuthorityAction: (
    targetCollection: string,
    targetRecordId: string,
    summary: string
  ) => void;

  createCalendarEvent: (event: Omit<CalendarEvent, 'id' | 'churchId'>) => CalendarEvent;
  updateCalendarEvent: (eventId: string, updates: Partial<CalendarEvent>) => void;

  createTask: (task: Omit<MinistryTask, 'id' | 'churchId' | 'createdAt' | 'history'>) => MinistryTask;
  updateTaskStatus: (taskId: string, status: TaskStatus, note?: string) => void;
  acknowledgeTask: (taskId: string) => void;
  updateTask: (taskId: string, updates: Partial<MinistryTask>) => void;
  deleteTask: (taskId: string, reason?: string) => Promise<boolean>;

  markNotificationRead: (notificationId: string) => void;
  markAllNotificationsRead: () => void;

  createAnnouncement: (announcement: Omit<Announcement, 'id' | 'churchId' | 'createdAt'>) => Announcement | null;
  toggleAnnouncementPin: (announcementId: string) => void;

  createMeeting: (meeting: Omit<Meeting, 'id' | 'churchId'>) => Meeting;
  updateMeeting: (meetingId: string, updates: Partial<Meeting>) => void;

  saveOperationalReportSnapshot: (title: string, periodLabel: string) => OperationalReportRecord | null;

  // Feedback Toasts
  toasts: ToastMessage[];
  pushToast: (title: string, description?: string, variant?: ToastMessage['variant']) => void;
  dismissToast: (id: string) => void;
}

const ShepherdDeskContext = createContext<ShepherdDeskContextValue | null>(null);

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

interface ShepherdDeskProviderProps {
  children: React.ReactNode;
  authorizedWorkspaces?: ChurchWorkspace[];
  memberships?: UserChurchMembership[];
  userProfile?: ShepherdDeskUserProfile | null;
  actorUid?: string;
}

function mapPositionToDemoRole(pos?: PermanentPosition): DemoRole {
  switch (pos) {
    case PermanentPosition.ChurchOverseer:
      return DemoRole.ChurchOverseer;
    case PermanentPosition.AssistantPastor:
      return DemoRole.AssistantPastor;
    case PermanentPosition.Minister:
      return DemoRole.Minister;
    case PermanentPosition.GroupLeader:
      return DemoRole.GroupLeader;
    case PermanentPosition.TeamLeader:
      return DemoRole.TeamLeader;
    case PermanentPosition.TeamMember:
      return DemoRole.TeamMember;
    case PermanentPosition.Guest:
      return DemoRole.GuestLeader;
    default:
      return DemoRole.TeamMember;
  }
}

function mapDemoRoleToPermanentPosition(role: DemoRole): PermanentPosition {
  switch (role) {
    case DemoRole.ChurchOverseer:
      return PermanentPosition.ChurchOverseer;
    case DemoRole.AssistantPastor:
      return PermanentPosition.AssistantPastor;
    case DemoRole.Minister:
    case DemoRole.MonthlyLeader:
    case DemoRole.WeeklyLeader:
      return PermanentPosition.Minister;
    case DemoRole.GroupLeader:
      return PermanentPosition.GroupLeader;
    case DemoRole.TeamLeader:
      return PermanentPosition.TeamLeader;
    case DemoRole.GuestLeader:
      return PermanentPosition.Guest;
    default:
      return PermanentPosition.TeamMember;
  }
}

function formatSyncError(err: unknown): { message: string; isOfflineError: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return {
      message: 'You do not have permission for that workspace operation.',
      isOfflineError: false,
    };
  }
  if (
    lower.includes('offline') ||
    lower.includes('unavailable') ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
  ) {
    return {
      message: 'Saved offline — changes will synchronize automatically when connection returns.',
      isOfflineError: true,
    };
  }
  return {
    message: 'Unable to complete the requested operation. Please try again.',
    isOfflineError: false,
  };
}

const VALID_APP_ROUTES: ReadonlySet<AppRoute> = new Set<AppRoute>([
  'dashboard',
  'leadership',
  'monthly-planning',
  'monthly-workspace',
  'services',
  'groups',
  'calendar',
  'tasks',
  'notifications',
  'announcements',
  'meetings',
  'reports',
  'settings',
]);

export const ShepherdDeskProvider: React.FC<ShepherdDeskProviderProps> = ({
  children,
  authorizedWorkspaces,
  memberships,
  userProfile,
  actorUid: propActorUid,
}) => {
  const actorUid = propActorUid || userProfile?.uid || '';
  const persistenceEnabled = Boolean(
    authorizedWorkspaces && authorizedWorkspaces.length > 0 && actorUid
  );

  const [activeRoute, setActiveRoute] = useState<AppRoute>(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('route') as AppRoute | null;
      if (param && VALID_APP_ROUTES.has(param)) return param;
    }
    return 'dashboard';
  });
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const rec = new URLSearchParams(window.location.search).get('recordId');
      return rec && rec.trim() ? rec.trim() : null;
    }
    return null;
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('shepherddesk-theme');
      if (saved === 'dark') return 'dark';
    } catch {
      // ignore storage access issues
    }
    return 'light';
  });

  const [demoRole, setDemoRoleState] = useState<DemoRole>(DemoRole.TeamMember);
  const [workspaces, setWorkspaces] = useState<ChurchWorkspace[]>(
    authorizedWorkspaces && authorizedWorkspaces.length > 0 ? authorizedWorkspaces : INITIAL_WORKSPACES
  );
  const [activeChurchId, setActiveChurchId] = useState<string>(
    (authorizedWorkspaces && authorizedWorkspaces[0]?.id) || INITIAL_WORKSPACES[0].id
  );

  const [isLoadingWorkspaceData, setIsLoadingWorkspaceData] = useState<boolean>(persistenceEnabled);
  const [workspaceDataError, setWorkspaceDataError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const wasOfflineRef = React.useRef<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const seenNotificationIdsRef = React.useRef<Set<string> | null>(null);
  const pendingPlanEnsureRef = React.useRef<Map<string, Promise<unknown>>>(new Map());

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.search.includes('route=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('route');
      url.searchParams.delete('recordId');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  useEffect(() => {
    if (authorizedWorkspaces && authorizedWorkspaces.length > 0) {
      setWorkspaces(authorizedWorkspaces);
      setActiveChurchId((prev) =>
        authorizedWorkspaces.some((w) => w.id === prev)
          ? prev
          : userProfile?.activeChurchId &&
              authorizedWorkspaces.some((w) => w.id === userProfile.activeChurchId)
            ? userProfile.activeChurchId
            : authorizedWorkspaces[0].id
      );
    }
  }, [authorizedWorkspaces, userProfile?.activeChurchId]);

  const currentMembership = useMemo(
    () => memberships?.find((m) => m.churchId === activeChurchId),
    [memberships, activeChurchId]
  );

  const currentPermanentPosition = useMemo(
    () => currentMembership?.permanentPosition || PermanentPosition.TeamMember,
    [currentMembership]
  );

  useEffect(() => {
    if (memberships && memberships.length > 0) {
      setDemoRoleState(mapPositionToDemoRole(currentMembership?.permanentPosition));
    }
  }, [memberships, currentMembership]);

  const [allLeaders, setAllLeaders] = useState<LeaderProfile[]>(INITIAL_LEADERS);
  const [allGroups, setAllGroups] = useState<ChurchGroup[]>(INITIAL_GROUPS);
  const [allMonthlyPlans, setAllMonthlyPlans] = useState<MonthlyServicePlan[]>(INITIAL_MONTHLY_PLANS);
  const [allAppointments, setAllAppointments] = useState<LeadershipAppointment[]>([]);
  const [allDelegations, setAllDelegations] = useState<DelegationRecord[]>([]);
  const [allServices, setAllServices] = useState<WeeklyService[]>(INITIAL_SERVICES);
  const [allEvents, setAllEvents] = useState<CalendarEvent[]>(INITIAL_CALENDAR_EVENTS);
  const [allTasks, setAllTasks] = useState<MinistryTask[]>(INITIAL_TASKS);
  const [allNotifications, setAllNotifications] = useState<AppNotification[]>(INITIAL_NOTIFICATIONS);
  const [allAnnouncements, setAllAnnouncements] = useState<Announcement[]>(INITIAL_ANNOUNCEMENTS);
  const [allMeetings, setAllMeetings] = useState<Meeting[]>(INITIAL_MEETINGS);
  const [allActivity, setAllActivity] = useState<ActivityFeedItem[]>(INITIAL_ACTIVITY_FEED);
  const [allReports, setAllReports] = useState<OperationalReportRecord[]>([]);
  const [extraReports, setExtraReports] = useState<OperationalReportRecord[]>([]);
  const [hasMoreReports, setHasMoreReports] = useState(false);
  const [isLoadingMoreReports, setIsLoadingMoreReports] = useState(false);
  const reportCursorRef = React.useRef<unknown>(null);
  const activeChurchIdRef = React.useRef<string>(activeChurchId);
  const paginationEpochRef = React.useRef<number>(0);

  const [allAuditLogs, setAllAuditLogs] = useState<AuditLogEntry[]>([]);
  const [extraAuditLogs, setExtraAuditLogs] = useState<AuditLogEntry[]>([]);
  const [hasMoreAuditLogs, setHasMoreAuditLogs] = useState(false);
  const [isLoadingMoreAuditLogs, setIsLoadingMoreAuditLogs] = useState(false);
  const auditLogCursorRef = React.useRef<unknown>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    activeChurchIdRef.current = activeChurchId;
  }, [activeChurchId]);

  const pushToast = useCallback(
    (title: string, description?: string, variant: ToastMessage['variant'] = 'success') => {
      const id = makeId('toast');
      setToasts((prev) => [...prev, { id, title, description, variant }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearWorkspaceDataError = useCallback(() => setWorkspaceDataError(null), []);

  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setWorkspaceDataError(null);
        pushToast('Connection restored', 'Workspace data is synchronized.', 'info');
      }
    };
    const onOffline = () => {
      wasOfflineRef.current = true;
      setIsOffline(true);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [pushToast]);

  // Tenant-isolated live Firestore subscriptions with Guest isolation & clean teardown
  useEffect(() => {
    seenNotificationIdsRef.current = null;
    paginationEpochRef.current += 1;
    activeChurchIdRef.current = activeChurchId;
    if (!persistenceEnabled || !activeChurchId) {
      setIsLoadingWorkspaceData(false);
      return;
    }

    const isAuthorized = (authorizedWorkspaces || []).some((w) => w.id === activeChurchId);
    if (!isAuthorized) {
      setWorkspaceDataError('Selected church workspace is not authorized for your account.');
      setIsLoadingWorkspaceData(false);
      return;
    }

    // Immediately clear previous workspace state to guarantee zero cross-tenant leakage
    setAllLeaders([]);
    setAllGroups([]);
    setAllMonthlyPlans([]);
    setAllAppointments([]);
    setAllDelegations([]);
    setAllServices([]);
    setAllEvents([]);
    setAllTasks([]);
    setAllNotifications([]);
    setAllAnnouncements([]);
    setAllMeetings([]);
    setAllActivity([]);
    setAllReports([]);
    setExtraReports([]);
    setHasMoreReports(false);
    setIsLoadingMoreReports(false);
    reportCursorRef.current = null;
    setAllAuditLogs([]);
    setExtraAuditLogs([]);
    setHasMoreAuditLogs(false);
    setIsLoadingMoreAuditLogs(false);
    auditLogCursorRef.current = null;
    setWorkspaceDataError(null);
    setIsLoadingWorkspaceData(true);

    let settled = false;
    const markSettled = () => {
      if (!settled) {
        settled = true;
        setIsLoadingWorkspaceData(false);
      }
    };

    const handleSubError = (err: Error) => {
      markSettled();
      const friendly = formatSyncError(err);
      if (!friendly.isOfflineError) {
        setWorkspaceDataError(friendly.message);
      }
    };

    const unsubscribers: Array<() => void> = [];

    try {
      if (currentPermanentPosition === PermanentPosition.Guest) {
        const db = getFirestoreInstance();
        if (db) {
          // Guest-safe equality-scoped queries matching Firestore Security Rules exactly
          unsubscribers.push(
            onSnapshot(
              query(churchCollection(db, activeChurchId, 'leaders'), where('linkedUid', '==', actorUid), limit(10)),
              (snap) => {
                markSettled();
                setAllLeaders(snap.docs.map((d) => mapSnapshotDoc<LeaderProfile>(d, activeChurchId)));
              },
              (err) => handleSubError(err instanceof Error ? err : new Error(String(err)))
            )
          );
          unsubscribers.push(
            onSnapshot(
              query(
                churchCollection(db, activeChurchId, 'services'),
                where('guestLeaderUids', 'array-contains', actorUid),
                limit(50)
              ),
              (snap) => {
                markSettled();
                const items = snap.docs
                  .map((d) => mapSnapshotDoc<WeeklyService>(d, activeChurchId))
                  .sort((a, b) => a.date.localeCompare(b.date));
                setAllServices(items);
              },
              (err) => handleSubError(err instanceof Error ? err : new Error(String(err)))
            )
          );
          unsubscribers.push(
            onSnapshot(
              query(
                churchCollection(db, activeChurchId, 'appointments'),
                where('appointmentType', '==', TemporaryAppointmentType.GuestLeader),
                where('targetUid', '==', actorUid),
                limit(50)
              ),
              (snap) => {
                markSettled();
                setAllAppointments(snap.docs.map((d) => mapSnapshotDoc<LeadershipAppointment>(d, activeChurchId)));
              },
              (err) => handleSubError(err instanceof Error ? err : new Error(String(err)))
            )
          );
          unsubscribers.push(
            onSnapshot(
              query(churchCollection(db, activeChurchId, 'tasks'), where('assigneeUid', '==', actorUid), limit(50)),
              (snap) => {
                markSettled();
                setAllTasks(snap.docs.map((d) => mapSnapshotDoc<MinistryTask>(d, activeChurchId)));
              },
              (err) => handleSubError(err instanceof Error ? err : new Error(String(err)))
            )
          );
          unsubscribers.push(
            onSnapshot(
              query(
                churchCollection(db, activeChurchId, 'announcements'),
                where('audience', '==', 'Selected Leaders'),
                where('targetLeaderUids', 'array-contains', actorUid),
                limit(50)
              ),
              (snap) => {
                markSettled();
                setAllAnnouncements(snap.docs.map((d) => mapSnapshotDoc<Announcement>(d, activeChurchId)));
              },
              (err) => handleSubError(err instanceof Error ? err : new Error(String(err)))
            )
          );
          unsubscribers.push(
            onSnapshot(
              query(
                churchCollection(db, activeChurchId, 'notifications'),
                where('recipientUid', '==', actorUid),
                limit(50)
              ),
              (snap) => {
                markSettled();
                setAllNotifications(snap.docs.map((d) => mapSnapshotDoc<AppNotification>(d, activeChurchId)));
              },
              (err) => handleSubError(err instanceof Error ? err : new Error(String(err)))
            )
          );
        }
      } else {
        unsubscribers.push(
          firestoreLeaderRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllLeaders(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreGroupRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllGroups(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreServicePlanRepository.subscribePlansByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllMonthlyPlans(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreServicePlanRepository.subscribeServicesByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllServices(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreAppointmentRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllAppointments(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreDelegationRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllDelegations(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreCalendarRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllEvents(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreTaskRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllTasks(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreNotificationRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllNotifications(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreAnnouncementRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllAnnouncements(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreMeetingRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllMeetings(items);
            },
            handleSubError
          )
        );
        unsubscribers.push(
          firestoreActivityFeedRepository.subscribeByChurch(
            activeChurchId,
            (items) => {
              markSettled();
              setAllActivity(items);
            },
            handleSubError
          )
        );

        if (
          currentPermanentPosition === PermanentPosition.ChurchOverseer ||
          currentPermanentPosition === PermanentPosition.AssistantPastor ||
          currentPermanentPosition === PermanentPosition.Minister
        ) {
          unsubscribers.push(
            firestoreReportRepository.subscribeByChurch(
              activeChurchId,
              (items) => {
                markSettled();
                setAllReports(items);
                if (reportCursorRef.current === null) {
                  setHasMoreReports(items.length >= DEFAULT_PAGE_SIZE);
                }
              },
              handleSubError
            )
          );
        }

        if (currentPermanentPosition === PermanentPosition.ChurchOverseer) {
          unsubscribers.push(
            firestoreAuditLogRepository.subscribeByChurch(
              activeChurchId,
              (items) => {
                markSettled();
                setAllAuditLogs(items);
                if (auditLogCursorRef.current === null) {
                  setHasMoreAuditLogs(items.length >= DEFAULT_PAGE_SIZE);
                }
              },
              handleSubError
            )
          );
        }
      }
    } catch (err) {
      handleSubError(err instanceof Error ? err : new Error(String(err)));
    }

    const fallbackTimer = setTimeout(markSettled, 2500);

    return () => {
      clearTimeout(fallbackTimer);
      for (const unsub of unsubscribers) {
        try {
          unsub();
        } catch {
          // ignore cleanup failures
        }
      }
    };
  }, [persistenceEnabled, activeChurchId, authorizedWorkspaces, currentPermanentPosition, actorUid]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('shepherddesk-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const clearSelectedRecord = useCallback(() => {
    setSelectedRecordId(null);
  }, []);

  const baseActiveChurch = useMemo(
    () => workspaces.find((w) => w.id === activeChurchId) || workspaces[0],
    [workspaces, activeChurchId]
  );

  const activeChurch = useMemo(
    () => ({
      ...baseActiveChurch,
      settings: {
        ...baseActiveChurch.settings,
        notificationPreferences: loadUserNotificationPreferences(
          actorUid || 'guest',
          baseActiveChurch.id,
          baseActiveChurch.settings.notificationPreferences
        ),
      },
    }),
    [baseActiveChurch, actorUid]
  );

  const effectivePermanentPosition = useMemo(
    () =>
      memberships && memberships.length > 0
        ? currentPermanentPosition
        : mapDemoRoleToPermanentPosition(demoRole),
    [memberships, currentPermanentPosition, demoRole]
  );

  const isGuestUser = effectivePermanentPosition === PermanentPosition.Guest;

  const rawLeaders = useMemo(
    () => allLeaders.filter((l) => l.churchId === activeChurch.id),
    [allLeaders, activeChurch.id]
  );

  const currentDemoLeader = useMemo(() => {
    if (rawLeaders.length === 0) return undefined;
    if (actorUid) {
      const linked = rawLeaders.find((l) => l.linkedUid === actorUid || l.id === actorUid);
      if (linked) return linked;
    }
    if (userProfile?.email) {
      const byEmail = rawLeaders.find(
        (l) => l.email.trim().toLowerCase() === userProfile.email.trim().toLowerCase()
      );
      if (byEmail) return byEmail;
    }
    const matchByRole: Record<DemoRole, (l: LeaderProfile) => boolean> = {
      [DemoRole.ChurchOverseer]: (l) => l.permanentPosition === PermanentPosition.ChurchOverseer,
      [DemoRole.AssistantPastor]: (l) => l.permanentPosition === PermanentPosition.AssistantPastor,
      [DemoRole.Minister]: (l) => l.permanentPosition === PermanentPosition.Minister,
      [DemoRole.MonthlyLeader]: (l) =>
        l.permanentPosition === PermanentPosition.AssistantPastor ||
        l.permanentPosition === PermanentPosition.Minister,
      [DemoRole.WeeklyLeader]: (l) =>
        l.permanentPosition === PermanentPosition.Minister ||
        l.permanentPosition === PermanentPosition.AssistantPastor,
      [DemoRole.GroupLeader]: (l) => l.permanentPosition === PermanentPosition.GroupLeader,
      [DemoRole.TeamLeader]: (l) => l.permanentPosition === PermanentPosition.TeamLeader,
      [DemoRole.TeamMember]: (l) => l.permanentPosition === PermanentPosition.TeamMember,
      [DemoRole.GuestLeader]: (l) => l.isGuest || l.permanentPosition === PermanentPosition.Guest,
    };
    return rawLeaders.find(matchByRole[demoRole]) || rawLeaders[0];
  }, [rawLeaders, demoRole, actorUid, userProfile?.email]);

  const rawServices = useMemo(
    () =>
      allServices
        .filter((s) => s.churchId === activeChurch.id)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [allServices, activeChurch.id]
  );
  const rawMonthlyPlans = useMemo(
    () => allMonthlyPlans.filter((p) => p.churchId === activeChurch.id),
    [allMonthlyPlans, activeChurch.id]
  );
  const rawAppointments = useMemo(
    () => allAppointments.filter((a) => a.churchId === activeChurch.id),
    [allAppointments, activeChurch.id]
  );
  const rawDelegations = useMemo(
    () => allDelegations.filter((d) => d.churchId === activeChurch.id),
    [allDelegations, activeChurch.id]
  );

  // Strict Guest Isolation across exposed collections
  const leaders = useMemo(() => {
    if (!isGuestUser) return rawLeaders;
    return currentDemoLeader ? [currentDemoLeader] : [];
  }, [isGuestUser, rawLeaders, currentDemoLeader]);

  const groups = useMemo(
    () => (isGuestUser ? [] : allGroups.filter((g) => g.churchId === activeChurch.id)),
    [isGuestUser, allGroups, activeChurch.id]
  );
  const monthlyPlans = useMemo(
    () => (isGuestUser ? [] : rawMonthlyPlans),
    [isGuestUser, rawMonthlyPlans]
  );
  const delegations = useMemo(
    () => (isGuestUser ? [] : rawDelegations),
    [isGuestUser, rawDelegations]
  );
  const appointments = useMemo(() => {
    if (!isGuestUser) return rawAppointments;
    return rawAppointments.filter(
      (a) =>
        a.appointmentType === TemporaryAppointmentType.GuestLeader &&
        ((Boolean(actorUid) && a.targetUid === actorUid) ||
          (Boolean(currentDemoLeader?.id) && a.targetLeaderId === currentDemoLeader?.id))
    );
  }, [isGuestUser, rawAppointments, actorUid, currentDemoLeader?.id]);

  const services = useMemo(
    () =>
      filterServicesForViewer({
        services: rawServices,
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        appointments: rawAppointments,
      }),
    [rawServices, effectivePermanentPosition, actorUid, currentDemoLeader?.id, rawAppointments]
  );

  const assignedServiceIds = useMemo(
    () => new Set(services.map((s) => s.id)),
    [services]
  );

  const calendarEvents = useMemo(() => {
    const churchEvents = allEvents
      .filter((e) => e.churchId === activeChurch.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (!isGuestUser) return churchEvents;

    const filtered = filterCalendarEventsForViewer({
      events: churchEvents,
      permanentPosition: effectivePermanentPosition,
      uid: actorUid || undefined,
      leaderId: currentDemoLeader?.id,
      assignedServiceIds,
    });
    const coveredServiceIds = new Set(filtered.map((e) => e.relatedServiceId).filter(Boolean));
    const synthesizedFromAssignedServices: CalendarEvent[] = services
      .filter((s) => !coveredServiceIds.has(s.id))
      .map((s) => ({
        id: `guest-evt-${s.id}`,
        churchId: s.churchId,
        title: s.title,
        type: 'Guest Engagement',
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
        venue: s.venue,
        organizerId: s.monthlyLeaderId || '',
        organizerUid: s.monthlyLeaderUid || '',
        relatedServiceId: s.id,
        description: s.description,
        status: s.status === 'Completed' ? 'Completed' : 'Scheduled',
      }));
    return [...filtered, ...synthesizedFromAssignedServices].sort((a, b) => a.date.localeCompare(b.date));
  }, [
    allEvents,
    activeChurch.id,
    isGuestUser,
    effectivePermanentPosition,
    actorUid,
    currentDemoLeader?.id,
    assignedServiceIds,
    services,
  ]);

  const tasks = useMemo(
    () =>
      filterTasksForViewer({
        tasks: allTasks.filter((t) => t.churchId === activeChurch.id),
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        assignedServiceIds,
      }),
    [allTasks, activeChurch.id, effectivePermanentPosition, actorUid, currentDemoLeader?.id, assignedServiceIds]
  );

  const notifications = useMemo(() => {
    const churchNotifs = allNotifications.filter((n) => n.churchId === activeChurch.id);
    if (!isGuestUser) return churchNotifs;
    return churchNotifs.filter((n) => Boolean(actorUid) && n.recipientUid === actorUid);
  }, [allNotifications, activeChurch.id, isGuestUser, actorUid]);

  const announcements = useMemo(
    () =>
      filterAnnouncementsForViewer({
        announcements: allAnnouncements.filter((a) => a.churchId === activeChurch.id),
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
      }),
    [allAnnouncements, activeChurch.id, effectivePermanentPosition, actorUid, currentDemoLeader?.id]
  );

  const meetings = useMemo(
    () =>
      isGuestUser
        ? []
        : allMeetings
            .filter((m) => m.churchId === activeChurch.id)
            .sort((a, b) => a.date.localeCompare(b.date)),
    [isGuestUser, allMeetings, activeChurch.id]
  );
  const activityFeed = useMemo(
    () => (isGuestUser ? [] : allActivity.filter((a) => a.churchId === activeChurch.id)),
    [isGuestUser, allActivity, activeChurch.id]
  );
  const reports = useMemo(
    () =>
      isGuestUser
        ? []
        : mergeUniqueById(
            allReports.filter((r) => r.churchId === activeChurch.id),
            extraReports.filter((r) => r.churchId === activeChurch.id)
          ),
    [isGuestUser, allReports, extraReports, activeChurch.id]
  );
  const auditLogs = useMemo(
    () =>
      isGuestUser
        ? []
        : mergeUniqueById(
            allAuditLogs.filter((log) => log.churchId === activeChurch.id),
            extraAuditLogs.filter((log) => log.churchId === activeChurch.id)
          ),
    [isGuestUser, allAuditLogs, extraAuditLogs, activeChurch.id]
  );

  const capabilities = useMemo(
    () =>
      computeEffectiveWorkspaceCapabilities({
        role: demoRole,
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        monthlyPlans: rawMonthlyPlans,
        services: rawServices,
        appointments: rawAppointments,
        delegations: rawDelegations,
      }),
    [
      demoRole,
      effectivePermanentPosition,
      actorUid,
      currentDemoLeader?.id,
      rawMonthlyPlans,
      rawServices,
      rawAppointments,
      rawDelegations,
    ]
  );

  const navigate = useCallback(
    (route: AppRoute, recordId?: string) => {
      if (
        !isGuestRoutePermitted(effectivePermanentPosition, route) ||
        !capabilities.visibleNavRoutes.includes(route)
      ) {
        setActiveRoute('dashboard');
        setSelectedRecordId(null);
        pushToast(
          'Access restricted',
          'That workspace section is not available for your current leadership scope.',
          'warning'
        );
        return;
      }
      setActiveRoute(route);
      setSelectedRecordId(recordId ?? null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [effectivePermanentPosition, capabilities.visibleNavRoutes, pushToast]
  );

  useEffect(() => {
    if (
      !isGuestRoutePermitted(effectivePermanentPosition, activeRoute) ||
      !capabilities.visibleNavRoutes.includes(activeRoute)
    ) {
      setActiveRoute('dashboard');
      setSelectedRecordId(null);
    }
  }, [effectivePermanentPosition, capabilities.visibleNavRoutes, activeRoute]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const payload = event.data as { type?: string; route?: AppRoute; recordId?: string } | null;
      if (payload?.type === 'SHEPHERDDESK_NAVIGATE' && payload.route && VALID_APP_ROUTES.has(payload.route)) {
        navigate(payload.route, payload.recordId);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [navigate]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPwaUpdateAvailable = () => {
      pushToast(
        'New version available',
        'Refresh the app to load the latest ShepherdDesk release.',
        'info'
      );
    };
    window.addEventListener('shepherddesk:pwa-update-available', onPwaUpdateAvailable);
    return () => {
      window.removeEventListener('shepherddesk:pwa-update-available', onPwaUpdateAvailable);
    };
  }, [pushToast]);

  useEffect(() => {
    const ids = new Set(notifications.map((n) => n.id));
    if (seenNotificationIdsRef.current === null) {
      seenNotificationIdsRef.current = ids;
      return;
    }
    const newlyArrived = notifications.filter(
      (n) =>
        !seenNotificationIdsRef.current!.has(n.id) &&
        !n.isRead &&
        n.createdByUid !== actorUid &&
        (!n.recipientUid || n.recipientUid === actorUid) &&
        isNotificationCategoryEnabled(n.category, activeChurch.settings.notificationPreferences)
    );
    for (const id of ids) {
      seenNotificationIdsRef.current.add(id);
    }
    if (newlyArrived.length > 0 && getSavedPushOptIn(actorUid || 'guest')) {
      const latest = newlyArrived[0];
      void showServiceWorkerDeviceNotification({
        title: latest.title,
        body: latest.message,
        tag: latest.id,
        route: latest.targetRoute,
        recordId: latest.targetRecordId,
      });
    }
  }, [notifications, actorUid, activeChurch.settings.notificationPreferences]);

  const actorDisplayName =
    userProfile?.displayName || currentDemoLeader?.fullName || effectivePermanentPosition;

  const persistAsync = useCallback(
    (operation: () => Promise<unknown>, errorPrefix: string): Promise<boolean> => {
      if (!persistenceEnabled || !actorUid) return Promise.resolve(false);
      return operation()
        .then(() => true)
        .catch((err) => {
          const parsed = formatSyncError(err);
          if (parsed.isOfflineError) {
            pushToast('Offline changes queued', parsed.message, 'info');
            return false;
          }
          setWorkspaceDataError(parsed.message);
          pushToast(errorPrefix, parsed.message, 'warning');
          return false;
        });
    },
    [persistenceEnabled, actorUid, pushToast]
  );

  const callAuthorityEndpoint = useCallback(
    async <T = unknown>(
      path: string,
      body: Record<string, unknown>,
      errorPrefix: string
    ): Promise<{ ok: true; data?: T } | { ok: false }> => {
      if (!persistenceEnabled || !actorUid) {
        const msg = 'Authentication session is required before saving workspace changes.';
        setWorkspaceDataError(msg);
        pushToast(errorPrefix, msg, 'warning');
        return { ok: false };
      }
      try {
        const auth = getFirebaseAuthInstance();
        const token = await auth?.currentUser?.getIdToken();
        if (!token) {
          const msg = 'Authentication session expired. Please sign in again to continue.';
          setWorkspaceDataError(msg);
          pushToast(errorPrefix, msg, 'warning');
          return { ok: false };
        }
        const sendWithToken = (bearerToken: string) =>
          fetch(path, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${bearerToken}`,
            },
            body: JSON.stringify(body),
          });

        let res = await sendWithToken(token);
        if (res.status === 401 && auth?.currentUser) {
          const refreshedToken = await auth.currentUser.getIdToken(true);
          if (refreshedToken) {
            res = await sendWithToken(refreshedToken);
          }
        }
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          const msg = payload.error || 'Server authority verification blocked this change.';
          setWorkspaceDataError(msg);
          pushToast(errorPrefix, msg, 'warning');
          return { ok: false };
        }
        const data = (await res.json().catch(() => undefined)) as T | undefined;
        return { ok: true, data };
      } catch (err) {
        const parsed = formatSyncError(err);
        if (!parsed.isOfflineError) {
          setWorkspaceDataError(parsed.message);
        }
        pushToast(errorPrefix, parsed.message, parsed.isOfflineError ? 'info' : 'warning');
        return { ok: false };
      }
    },
    [persistenceEnabled, actorUid, pushToast]
  );

  const syncAuthorityEndpoint = useCallback(
    async (path: string, body: Record<string, unknown>, errorPrefix: string): Promise<boolean> => {
      const res = await callAuthorityEndpoint(path, body, errorPrefix);
      return res.ok;
    },
    [callAuthorityEndpoint]
  );

  const recordDeniedAuthorityAction = useCallback(
    (targetCollection: string, targetRecordId: string, summary: string) => {
      const entry: AuditLogEntry = {
        id: makeId('audit'),
        churchId: activeChurch.id,
        action: 'AUTHORITY_ACTION_DENIED',
        actorUid: actorUid || currentDemoLeader?.id || 'local-actor',
        targetCollection,
        targetRecordId: targetRecordId || activeChurch.id,
        targetUid: actorUid || '',
        summary: summary.slice(0, 280),
        createdAt: new Date().toISOString(),
      };
      setAllAuditLogs((prev) => [entry, ...prev]);
      if (persistenceEnabled && actorUid) {
        const auth = getFirebaseAuthInstance();
        void auth?.currentUser
          ?.getIdToken()
          .then((token) => {
            if (!token) return;
            return fetch('/api/audit/denied', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                churchId: activeChurch.id,
                targetCollection,
                targetRecordId: entry.targetRecordId,
                summary: entry.summary,
              }),
            });
          })
          .catch(() => {
            // do not interrupt UX on secondary denied audit log
          });
      }
    },
    [activeChurch.id, actorUid, currentDemoLeader?.id, persistenceEnabled]
  );

  const setDemoRole = useCallback(
    (role: DemoRole) => {
      if (memberships && memberships.length > 0) {
        return;
      }
      setDemoRoleState(role);
      const caps = getRoleCapabilities(role);
      if (!caps.visibleNavRoutes.includes(activeRoute)) {
        setActiveRoute('dashboard');
      }
      pushToast(`Switched preview role to ${role}`, caps.roleSummary, 'info');
    },
    [memberships, activeRoute, pushToast]
  );

  const switchChurch = useCallback(
    (churchId: string) => {
      const target = workspaces.find((w) => w.id === churchId);
      if (!target) {
        pushToast('Workspace switch blocked', 'You do not have access to that church workspace.', 'warning');
        return;
      }
      setActiveChurchId(churchId);
      setSelectedRecordId(null);
      setActiveRoute('dashboard');
      pushToast(
        `Workspace switched to ${target.name}`,
        target.city ? `${target.city}${target.country ? `, ${target.country}` : ''}` : undefined,
        'info'
      );
    },
    [workspaces, pushToast]
  );

  const getLeaderById = useCallback(
    (id?: string) => (id ? leaders.find((l) => l.id === id) : undefined),
    [leaders]
  );

  const getGroupById = useCallback(
    (id?: string) => (id ? groups.find((g) => g.id === id) : undefined),
    [groups]
  );

  const appendActivityAndNotification = useCallback(
    (
      activity: Omit<ActivityFeedItem, 'id' | 'churchId'>,
      notification?: Omit<AppNotification, 'id' | 'churchId' | 'isRead' | 'timestamp'>
    ) => {
      const actItem: ActivityFeedItem = {
        ...activity,
        id: makeId('af'),
        churchId: activeChurch.id,
        createdByUid: actorUid || 'system',
      };
      setAllActivity((prev) => [actItem, ...prev]);

      if (notification) {
        const ntfItem: AppNotification = {
          ...notification,
          id: makeId('ntf'),
          churchId: activeChurch.id,
          isRead: false,
          timestamp: 'Just now',
          createdByUid: actorUid || 'system',
        };
        seenNotificationIdsRef.current?.add(ntfItem.id);
        setAllNotifications((prev) => [ntfItem, ...prev]);

        const isRecipientOrGeneral = !ntfItem.recipientUid || ntfItem.recipientUid === actorUid;
        if (
          isRecipientOrGeneral &&
          getSavedPushOptIn(actorUid || 'guest') &&
          isNotificationCategoryEnabled(ntfItem.category, activeChurch.settings.notificationPreferences)
        ) {
          void showServiceWorkerDeviceNotification({
            title: ntfItem.title,
            body: ntfItem.message,
            tag: ntfItem.id,
            route: ntfItem.targetRoute,
            recordId: ntfItem.targetRecordId,
          });
        }
      }
    },
    [activeChurch.id, activeChurch.settings.notificationPreferences, actorUid]
  );

  const updateChurchProfile = useCallback(
    (updates: Partial<ChurchWorkspace>) => {
      if (!capabilities.canEditChurchSettings) {
        pushToast('Permission denied', 'Only the Church Overseer can update workspace profile settings.', 'warning');
        return;
      }
      const sanitized: Partial<ChurchWorkspace> = { ...updates };
      if (sanitized.name !== undefined) {
        const trimmedName = sanitized.name.trim();
        if (trimmedName.length < 2 || trimmedName.length > 120) {
          pushToast('Invalid church name', 'Church name must be between 2 and 120 characters.', 'warning');
          return;
        }
        sanitized.name = trimmedName;
      }
      if (sanitized.shortName !== undefined) {
        const trimmedShort = sanitized.shortName.trim();
        if (trimmedShort.length > 40) {
          pushToast('Invalid short name', 'Short name must be 40 characters or fewer.', 'warning');
          return;
        }
        sanitized.shortName = trimmedShort;
      }
      if (sanitized.city !== undefined) sanitized.city = sanitized.city.trim().slice(0, 120);
      if (sanitized.country !== undefined) sanitized.country = sanitized.country.trim().slice(0, 120);
      if (sanitized.primaryVenue !== undefined) sanitized.primaryVenue = sanitized.primaryVenue.trim().slice(0, 160);

      const targetChurchId = activeChurch.id;
      const prevWorkspace = workspaces.find((w) => w.id === targetChurchId);
      setWorkspaces((prev) =>
        prev.map((w) => (w.id === targetChurchId ? { ...w, ...sanitized } : w))
      );
      if (persistenceEnabled && actorUid) {
        void persistAsync(
          () => firestoreChurchRepository.updateWorkspace(targetChurchId, sanitized, actorUid),
          'Failed to update church profile'
        ).then((ok) => {
          if (!ok) {
            if (prevWorkspace) {
              setWorkspaces((prev) => restoreUpdatedItem(prev, prevWorkspace));
            }
            return;
          }
          pushToast('Church workspace profile updated');
        });
      } else {
        pushToast('Church workspace profile updated');
      }
    },
    [
      activeChurch.id,
      actorUid,
      capabilities.canEditChurchSettings,
      persistAsync,
      persistenceEnabled,
      pushToast,
      workspaces,
    ]
  );

  const updateChurchSettings = useCallback(
    (updates: Partial<ChurchSettings>) => {
      const { notificationPreferences, ...governanceUpdates } = updates;
      const hasGovernanceUpdates = Object.keys(governanceUpdates).length > 0;

      if (hasGovernanceUpdates && !capabilities.canEditChurchSettings) {
        pushToast('Permission denied', 'Only the Church Overseer can update governance preferences.', 'warning');
        return;
      }

      const sanitizedGovernance: Partial<Omit<ChurchSettings, 'notificationPreferences'>> = {
        ...governanceUpdates,
      };
      if (sanitizedGovernance.serviceCategories) {
        sanitizedGovernance.serviceCategories = Array.from(
          new Set(
            sanitizedGovernance.serviceCategories
              .map((c) => c.trim().slice(0, 60))
              .filter(Boolean)
          )
        );
      }
      if (sanitizedGovernance.groupCategories) {
        sanitizedGovernance.groupCategories = Array.from(
          new Set(
            sanitizedGovernance.groupCategories
              .map((c) => c.trim().slice(0, 60))
              .filter(Boolean)
          )
        );
      }

      const targetChurchId = activeChurch.id;
      if (notificationPreferences) {
        saveUserNotificationPreferences(actorUid || 'guest', targetChurchId, notificationPreferences);
      }

      const prevWorkspace = workspaces.find((w) => w.id === targetChurchId);
      const mergedUpdates: Partial<ChurchSettings> = {
        ...sanitizedGovernance,
        ...(notificationPreferences ? { notificationPreferences } : {}),
      };
      setWorkspaces((prev) =>
        prev.map((w) =>
          w.id === targetChurchId ? { ...w, settings: { ...w.settings, ...mergedUpdates } } : w
        )
      );

      if (hasGovernanceUpdates && persistenceEnabled && actorUid) {
        void persistAsync(
          () => firestoreChurchRepository.updateSettings(targetChurchId, sanitizedGovernance, actorUid),
          'Failed to save workspace preferences'
        ).then((ok) => {
          if (!ok) {
            if (prevWorkspace) {
              setWorkspaces((prev) =>
                prev.map((w) => {
                  if (w.id !== targetChurchId) return w;
                  return notificationPreferences
                    ? {
                        ...prevWorkspace,
                        settings: {
                          ...prevWorkspace.settings,
                          notificationPreferences,
                        },
                      }
                    : prevWorkspace;
                })
              );
            }
            return;
          }
          pushToast('Workspace preferences saved');
        });
      } else {
        pushToast(hasGovernanceUpdates ? 'Workspace preferences saved' : 'Notification preferences saved');
      }
    },
    [
      activeChurch.id,
      actorUid,
      capabilities.canEditChurchSettings,
      persistAsync,
      persistenceEnabled,
      pushToast,
      workspaces,
    ]
  );

  const addLeader = useCallback(
    (input: Omit<LeaderProfile, 'id' | 'churchId' | 'assignmentHistory'>): LeaderProfile => {
      const emailMatchesCurrent =
        Boolean(userProfile?.email) &&
        input.email.trim().toLowerCase() === userProfile?.email.trim().toLowerCase();

      const tempLeaderId = makeId('ldr');
      const created: LeaderProfile = {
        ...input,
        id: tempLeaderId,
        churchId: activeChurch.id,
        linkedUid: input.linkedUid || (emailMatchesCurrent ? actorUid : undefined),
        createdByUid: actorUid || undefined,
        assignmentHistory: [
          {
            id: makeId('ah'),
            type: input.isGuest ? TemporaryAppointmentType.GuestLeader : 'Permanent Role',
            title: input.customPositionTitle || input.permanentPosition,
            periodLabel: `${input.joinedDate} – Present`,
            appointedByName: actorDisplayName,
            status: 'Active',
            date: new Date().toISOString().slice(0, 10),
          },
        ],
      };

      setAllLeaders((prev) => [...prev, created]);

      const finalizeAddLeaderEffects = (savedLeader: LeaderProfile) => {
        appendActivityAndNotification(
          {
            type: 'appointment',
            title: `Leader Added: ${savedLeader.fullName}`,
            detail: `${savedLeader.permanentPosition} added to ${activeChurch.shortName} directory.`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'leadership',
          },
          {
            category: 'Appointments',
            title: `New Leader Profile: ${savedLeader.fullName}`,
            message: `Added as ${savedLeader.permanentPosition}.`,
            targetRoute: 'leadership',
            targetRecordId: savedLeader.id,
          }
        );
        pushToast('Leader added to directory', savedLeader.fullName);
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<LeaderProfile>(
          '/api/leaders',
          {
            id: tempLeaderId,
            churchId: activeChurch.id,
            fullName: created.fullName,
            email: created.email,
            phone: created.phone,
            avatarUrl: created.avatarUrl || '',
            permanentPosition: created.permanentPosition,
            customPositionTitle: created.customPositionTitle || '',
            reportsToId: created.reportsToId || '',
            isGuest: created.isGuest,
            guestOrganization: created.guestOrganization || '',
            groupIds: created.groupIds || [],
            responsibilities: created.responsibilities || [],
            bio: created.bio || '',
            joinedDate: created.joinedDate,
            activeStatus: created.activeStatus,
            ...(created.linkedUid ? { linkedUid: created.linkedUid } : {}),
          },
          'Failed to save leader profile'
        ).then((res) => {
          if (!res.ok) {
            setAllLeaders((prev) => removeCreatedItem(prev, tempLeaderId));
            return;
          }
          if (res.data) {
            setAllLeaders((prev) => prev.map((l) => (l.id === tempLeaderId ? res.data! : l)));
          }
          pushToast('Leader added to directory', (res.data || created).fullName);
        });
      } else {
        finalizeAddLeaderEffects(created);
      }
      return created;
    },
    [
      activeChurch.id,
      activeChurch.shortName,
      actorDisplayName,
      actorUid,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      persistenceEnabled,
      pushToast,
      userProfile?.email,
    ]
  );

  const updateLeaderPermanentPosition = useCallback(
    (
      leaderId: string,
      nextPosition: PermanentPosition,
      options?: {
        customPositionTitle?: string;
        reportsToId?: string;
        responsibilities?: string[];
        activeStatus?: LeaderProfile['activeStatus'];
      }
    ): { ok: boolean; error?: string } => {
      const target = rawLeaders.find((l) => l.id === leaderId);
      if (!target) {
        return { ok: false, error: 'Leader profile not found in this church workspace.' };
      }

      const check = canAssignPermanentPosition({
        actorPosition: effectivePermanentPosition,
        currentTargetPosition: target.permanentPosition,
        nextPosition,
        nextActiveStatus: options?.activeStatus,
      });

      if (!check.allowed) {
        recordDeniedAuthorityAction(
          'leaders',
          leaderId,
          `Denied changing permanent position for ${target.fullName} to ${nextPosition}: ${check.reason}`
        );
        pushToast('Permission denied', check.reason, 'warning');
        return { ok: false, error: check.reason };
      }

      const nowIso = new Date().toISOString().slice(0, 10);
      const isGuest = nextPosition === PermanentPosition.Guest;
      const newEntry = {
        id: makeId('ah'),
        type: 'Permanent Role' as const,
        title: `Permanent Position: ${nextPosition}`,
        periodLabel: `Effective ${nowIso}`,
        appointedByName: actorDisplayName,
        status: 'Active' as const,
        date: nowIso,
      };
      const updatedHistory = [newEntry, ...target.assignmentHistory];

      const patch: Partial<LeaderProfile> = {
        permanentPosition: nextPosition,
        isGuest,
        customPositionTitle: options?.customPositionTitle ?? target.customPositionTitle ?? '',
        reportsToId: options?.reportsToId ?? target.reportsToId ?? '',
        responsibilities: options?.responsibilities ?? target.responsibilities,
        activeStatus: options?.activeStatus ?? (isGuest ? 'Visiting' : target.activeStatus),
        assignmentHistory: updatedHistory,
      };

      setAllLeaders((prev) =>
        prev.map((l) => (l.id === leaderId ? { ...l, ...patch } : l))
      );

      if (persistenceEnabled && actorUid) {
        void syncAuthorityEndpoint(
          '/api/authority/positions',
          {
            churchId: activeChurch.id,
            leaderId,
            permanentPosition: nextPosition,
            customPositionTitle: patch.customPositionTitle || '',
            reportsToId: patch.reportsToId || '',
            responsibilities: patch.responsibilities || [],
            activeStatus: patch.activeStatus,
          },
          'Failed to sync permanent hierarchy position'
        ).then((synced) => {
          if (!synced) {
            setAllLeaders((prev) => prev.map((l) => (l.id === leaderId ? target : l)));
          }
        });
      }

      appendActivityAndNotification(
        {
          type: 'appointment',
          title: `Permanent Hierarchy Updated: ${target.fullName}`,
          detail: `Assigned to Tier ${nextPosition} by ${actorDisplayName}.`,
          actorName: actorDisplayName,
          timestamp: 'Just now',
          route: 'leadership',
        },
        target.linkedUid
          ? {
              category: 'Appointments',
              title: 'Leadership Position Updated',
              message: `Your permanent position is now ${nextPosition}.`,
              targetRoute: 'leadership',
              targetRecordId: leaderId,
              recipientUid: target.linkedUid,
            }
          : undefined
      );

      pushToast('Permanent position updated', `${target.fullName} → ${nextPosition}`);
      return { ok: true };
    },
    [
      rawLeaders,
      effectivePermanentPosition,
      recordDeniedAuthorityAction,
      pushToast,
      actorDisplayName,
      persistenceEnabled,
      actorUid,
      syncAuthorityEndpoint,
      activeChurch.id,
      appendActivityAndNotification,
    ]
  );

  const updateLeader = useCallback(
    (leaderId: string, updates: Partial<LeaderProfile>) => {
      const target = rawLeaders.find((l) => l.id === leaderId);
      if (!target) return;

      const {
        permanentPosition,
        activeStatus,
        isGuest: _ignoredIsGuest,
        linkedUid: _ignoredLinkedUid,
        assignmentHistory: _ignoredAssignmentHistory,
        id: _ignoredId,
        churchId: _ignoredChurchId,
        createdAt: _ignoredCreatedAt,
        createdByUid: _ignoredCreatedByUid,
        updatedAt: _ignoredUpdatedAt,
        ...directoryUpdates
      } = updates;

      const hasPositionUpdate = permanentPosition !== undefined || activeStatus !== undefined;
      if (hasPositionUpdate) {
        const res = updateLeaderPermanentPosition(
          leaderId,
          permanentPosition ?? target.permanentPosition,
          {
            activeStatus,
            customPositionTitle: directoryUpdates.customPositionTitle,
            reportsToId: directoryUpdates.reportsToId,
            responsibilities: directoryUpdates.responsibilities,
          }
        );
        if (!res.ok) return;
      }

      const remainingDirectoryUpdates = hasPositionUpdate
        ? Object.fromEntries(
            Object.entries(directoryUpdates).filter(
              ([k]) =>
                k !== 'customPositionTitle' &&
                k !== 'reportsToId' &&
                k !== 'responsibilities'
            )
          )
        : directoryUpdates;

      if (Object.keys(remainingDirectoryUpdates).length > 0) {
        setAllLeaders((prev) =>
          prev.map((l) => (l.id === leaderId ? { ...l, ...remainingDirectoryUpdates } : l))
        );
        if (persistenceEnabled && actorUid) {
          void callAuthorityEndpoint<LeaderProfile>(
            `/api/leaders/${encodeURIComponent(leaderId)}/update`,
            {
              churchId: activeChurch.id,
              ...remainingDirectoryUpdates,
              ...(!hasPositionUpdate && target.updatedAt ? { expectedUpdatedAt: target.updatedAt } : {}),
            },
            'Failed to update leader profile'
          ).then((res) => {
            if (!res.ok) {
              setAllLeaders((prev) => restoreUpdatedItem(prev, target));
              return;
            }
            if (res.data) {
              setAllLeaders((prev) => prev.map((l) => (l.id === leaderId ? res.data! : l)));
            }
            if (!hasPositionUpdate) {
              pushToast('Leader profile updated');
            }
          });
        } else if (!hasPositionUpdate) {
          pushToast('Leader profile updated');
        }
      }
    },
    [
      rawLeaders,
      updateLeaderPermanentPosition,
      persistenceEnabled,
      actorUid,
      callAuthorityEndpoint,
      activeChurch.id,
      pushToast,
    ]
  );

  const createGroup = useCallback(
    (input: Omit<ChurchGroup, 'id' | 'churchId' | 'activities' | 'createdAt'>): ChurchGroup => {
      const assignedLead = getLeaderById(input.leaderId);
      const tempGroupId = makeId('grp');
      const created: ChurchGroup = {
        ...input,
        id: tempGroupId,
        churchId: activeChurch.id,
        leaderUid: input.leaderUid || assignedLead?.linkedUid || '',
        activities: [],
        status: 'Active',
        createdAt: new Date().toISOString().slice(0, 10),
        createdByUid: actorUid || undefined,
      };
      setAllGroups((prev) => [...prev, created]);

      const memberSet = new Set([
        created.leaderId,
        ...(created.assistantLeaderId ? [created.assistantLeaderId] : []),
        ...created.memberIds,
      ]);
      const prevAffectedLeaders = rawLeaders.filter(
        (l) => memberSet.has(l.id) && !l.groupIds.includes(created.id)
      );
      const affectedLeaderPatches = prevAffectedLeaders.map((l) => ({
        id: l.id,
        groupIds: [...l.groupIds, created.id],
      }));

      if (affectedLeaderPatches.length > 0) {
        const patchMap = new Map(affectedLeaderPatches.map((p) => [p.id, p.groupIds]));
        setAllLeaders((prev) =>
          prev.map((l) => (patchMap.has(l.id) ? { ...l, groupIds: patchMap.get(l.id)! } : l))
        );
      }

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<ChurchGroup>(
          '/api/groups',
          {
            id: tempGroupId,
            churchId: activeChurch.id,
            name: created.name,
            category: created.category,
            description: created.description || '',
            leaderId: created.leaderId,
            assistantLeaderId: created.assistantLeaderId || '',
            memberIds: created.memberIds || [],
            meetingSchedule: created.meetingSchedule || '',
          },
          'Failed to save ministry group'
        ).then((res) => {
          if (!res.ok) {
            setAllGroups((prev) => removeCreatedItem(prev, tempGroupId));
            if (prevAffectedLeaders.length > 0) {
              setAllLeaders((prev) => restoreUpdatedItems(prev, prevAffectedLeaders));
            }
            return;
          }
          if (res.data) {
            setAllGroups((prev) => prev.map((g) => (g.id === tempGroupId ? res.data! : g)));
          }
          pushToast('Ministry group created', (res.data || created).name);
        });
      } else {
        appendActivityAndNotification({
          type: 'schedule',
          title: `Ministry Group Created: ${created.name}`,
          detail: `${created.category} group established under ${assignedLead?.fullName || 'assigned leader'}.`,
          actorName: actorDisplayName,
          timestamp: 'Just now',
          route: 'groups',
        });
        pushToast('Ministry group created', created.name);
      }
      return created;
    },
    [
      activeChurch.id,
      actorDisplayName,
      actorUid,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      getLeaderById,
      persistenceEnabled,
      pushToast,
      rawLeaders,
    ]
  );

  const updateGroup = useCallback(
    (groupId: string, updates: Partial<ChurchGroup>) => {
      const currentGroup = allGroups.find((g) => g.id === groupId && g.churchId === activeChurch.id);
      if (!currentGroup) return;
      const {
        id: _ignoredId,
        churchId: _ignoredChurchId,
        activities: _ignoredActivities,
        createdAt: _ignoredCreatedAt,
        createdByUid: _ignoredCreatedByUid,
        updatedAt: _ignoredUpdatedAt,
        leaderUid: _ignoredLeaderUid,
        ...groupPatch
      } = updates;
      if (Object.keys(groupPatch).length === 0) return;

      const snapshot: ChurchGroup = { ...currentGroup, ...groupPatch };
      setAllGroups((prev) => prev.map((g) => (g.id === groupId ? snapshot : g)));

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<ChurchGroup>(
          `/api/groups/${encodeURIComponent(groupId)}/update`,
          {
            churchId: activeChurch.id,
            ...groupPatch,
            ...(currentGroup.updatedAt ? { expectedUpdatedAt: currentGroup.updatedAt } : {}),
          },
          'Failed to update group'
        ).then((res) => {
          if (!res.ok) {
            setAllGroups((prev) => restoreUpdatedItem(prev, currentGroup));
            return;
          }
          if (res.data) {
            setAllGroups((prev) => prev.map((g) => (g.id === groupId ? res.data! : g)));
          }
          pushToast('Group updated');
        });
      } else {
        pushToast('Group updated');
      }
    },
    [activeChurch.id, actorUid, allGroups, callAuthorityEndpoint, persistenceEnabled, pushToast]
  );

  const addGroupActivity = useCallback(
    (groupId: string, activity: Omit<GroupActivity, 'id' | 'churchId' | 'groupId'>) => {
      const currentGroup = allGroups.find((g) => g.id === groupId && g.churchId === activeChurch.id);
      if (!currentGroup) return;
      const created: GroupActivity = {
        ...activity,
        id: makeId('act'),
        churchId: activeChurch.id,
        groupId,
      };
      const snapshot: ChurchGroup = { ...currentGroup, activities: [created, ...currentGroup.activities] };
      setAllGroups((prev) => prev.map((g) => (g.id === groupId ? snapshot : g)));

      const tempEvtId = makeId('evt');
      const calEvt: CalendarEvent = {
        id: tempEvtId,
        churchId: activeChurch.id,
        title: created.title,
        type: 'Group Activity',
        date: created.date,
        startTime: created.time,
        endTime: '20:00',
        venue: created.venue,
        organizerId: created.coordinatorId,
        organizerUid: getLeaderById(created.coordinatorId)?.linkedUid || '',
        relatedGroupId: groupId,
        description: created.notes,
        status: 'Scheduled',
      };
      setAllEvents((prev) => [...prev, calEvt]);

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<{
          group: ChurchGroup;
          activity: GroupActivity;
          calendarEvent: CalendarEvent;
        }>(
          `/api/groups/${encodeURIComponent(groupId)}/activities`,
          {
            churchId: activeChurch.id,
            title: created.title,
            date: created.date,
            time: created.time,
            venue: created.venue || '',
            coordinatorId: created.coordinatorId || '',
            notes: created.notes || '',
            status: created.status || 'Scheduled',
            ...(currentGroup.updatedAt ? { expectedUpdatedAt: currentGroup.updatedAt } : {}),
          },
          'Failed to save group activity'
        ).then((res) => {
          if (!res.ok) {
            setAllGroups((prev) => restoreUpdatedItem(prev, currentGroup));
            setAllEvents((prev) => removeCreatedItem(prev, tempEvtId));
            return;
          }
          if (res.data?.group) {
            setAllGroups((prev) => prev.map((g) => (g.id === groupId ? res.data!.group : g)));
          }
          if (res.data?.calendarEvent) {
            setAllEvents((prev) =>
              prev.map((e) => (e.id === tempEvtId ? res.data!.calendarEvent : e))
            );
          }
          pushToast('Group activity scheduled', created.title);
        });
      } else {
        pushToast('Group activity scheduled', created.title);
      }
    },
    [
      activeChurch.id,
      actorUid,
      allGroups,
      callAuthorityEndpoint,
      getLeaderById,
      persistenceEnabled,
      pushToast,
    ]
  );

  const ensureMonthlyPlan = useCallback(
    (
      month: number,
      year: number,
      theme?: string,
      options?: { deferPersist?: boolean }
    ): MonthlyServicePlan => {
      const existing = allMonthlyPlans.find(
        (p) => p.churchId === activeChurch.id && p.month === month && p.year === year
      );
      if (existing) return existing;
      const planId = `plan-${activeChurch.id}-${year}-${String(month).padStart(2, '0')}`;
      const created: MonthlyServicePlan = {
        id: planId,
        churchId: activeChurch.id,
        month,
        year,
        theme: theme?.trim() || 'Monthly Service Plan',
        appointedById: activeChurch.overseerId || currentDemoLeader?.id || actorUid,
        delegatedWeeklyAuthority: false,
        allowGuestAppointmentByMonthlyLeader: false,
        publicationStatus: 'Draft',
        notes: 'Draft monthly plan ready for leadership appointments and service scheduling.',
        history: [],
        createdByUid: actorUid || undefined,
      };
      setAllMonthlyPlans((prev) => [...prev, created]);
      if (!options?.deferPersist && persistenceEnabled && actorUid) {
        const ensurePromise = callAuthorityEndpoint<MonthlyServicePlan>(
          '/api/monthly-plans/ensure',
          {
            churchId: activeChurch.id,
            month,
            year,
            ...(theme?.trim() ? { theme: theme.trim() } : {}),
          },
          'Failed to save monthly service plan'
        )
          .then((res) => {
            if (!res.ok) {
              setAllMonthlyPlans((prev) => removeCreatedItem(prev, planId));
              return;
            }
            if (res.data) {
              setAllMonthlyPlans((prev) =>
                prev.map((p) => (p.id === planId ? res.data! : p))
              );
            }
          })
          .finally(() => {
            pendingPlanEnsureRef.current.delete(planId);
          });
        pendingPlanEnsureRef.current.set(planId, ensurePromise);
      }
      return created;
    },
    [
      allMonthlyPlans,
      activeChurch.id,
      activeChurch.overseerId,
      currentDemoLeader?.id,
      actorUid,
      persistenceEnabled,
      callAuthorityEndpoint,
    ]
  );

  const appointMonthlyLeader = useCallback(
    (
      planId: string,
      leaderId: string,
      delegatedWeeklyAuthority: boolean,
      allowGuestAppointment: boolean,
      options?: {
        month?: number;
        year?: number;
        theme?: string;
        validFrom?: string;
        validUntil?: string;
        responsibilities?: string[];
        permissions?: string[];
      }
    ): { ok: boolean; error?: string } => {
      if (!capabilities.canAppointMonthlyLeader) {
        const msg = 'Only the Church Overseer can appoint Monthly Service Leaders.';
        recordDeniedAuthorityAction(
          'appointments',
          planId,
          `Denied Monthly Service Leader appointment by ${actorDisplayName}: ${msg}`
        );
        pushToast('Permission denied', msg, 'warning');
        return { ok: false, error: msg };
      }

      const targetLeader = getLeaderById(leaderId);
      if (!targetLeader) {
        return { ok: false, error: 'Selected leader was not found in directory.' };
      }
      if (targetLeader.isGuest || targetLeader.permanentPosition === PermanentPosition.Guest) {
        const msg = 'Visiting Guest Leaders cannot hold Monthly Service Leader appointments.';
        recordDeniedAuthorityAction(
          'appointments',
          planId,
          `Denied appointing Guest Leader ${targetLeader.fullName} as Monthly Service Leader.`
        );
        pushToast('Ineligible appointee', msg, 'warning');
        return { ok: false, error: msg };
      }

      const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const todayIso = new Date().toISOString().slice(0, 10);
      const currentPlan = rawMonthlyPlans.find((p) => p.id === planId);
      const planMatch = /-(\d{4})-(\d{2})$/.exec(planId);
      const planYear = currentPlan?.year ?? options?.year ?? (planMatch ? Number(planMatch[1]) : new Date().getFullYear());
      const planMonth = currentPlan?.month ?? options?.month ?? (planMatch ? Number(planMatch[2]) : new Date().getMonth() + 1);

      const monthStart = `${planYear}-${String(planMonth).padStart(2, '0')}-01`;
      const monthEndDay = new Date(Date.UTC(planYear, planMonth, 0)).getUTCDate();
      const monthEnd = `${planYear}-${String(planMonth).padStart(2, '0')}-${String(monthEndDay).padStart(2, '0')}`;
      const validFrom = options?.validFrom || monthStart || todayIso;
      const validUntil = options?.validUntil || monthEnd;

      const replacedMonthlyAppts = rawAppointments.filter(
        (a) =>
          a.planId === planId &&
          a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
          a.status === 'Active'
      );
      const previousMonthlyServices = rawServices.filter((s) => s.monthlyPlanId === planId);

      const planSnap: MonthlyServicePlan | undefined = currentPlan
        ? {
            ...currentPlan,
            monthlyLeaderId: leaderId,
            monthlyLeaderUid: targetLeader.linkedUid || '',
            delegatedWeeklyAuthority,
            allowGuestAppointmentByMonthlyLeader: allowGuestAppointment,
            history: [
              {
                id: makeId('mph'),
                action: currentPlan.monthlyLeaderId
                  ? 'Updated Monthly Service Leader'
                  : 'Appointed Monthly Service Leader',
                actorName: actorDisplayName,
                targetName: targetLeader.fullName || 'Leader',
                timestamp: nowStamp,
                note: delegatedWeeklyAuthority
                  ? 'Weekly appointment authority delegated.'
                  : 'Weekly appointments retained by Overseer.',
              },
              ...currentPlan.history,
            ],
          }
        : undefined;

      if (planSnap) {
        setAllMonthlyPlans((prev) => prev.map((p) => (p.id === planId ? planSnap : p)));
      }

      const defaultPerms = [
        'Coordinate monthly service cycle',
        ...(delegatedWeeklyAuthority ? ['Appoint Weekly Service Leaders within assigned month'] : []),
        ...(allowGuestAppointment ? ['Invite Guest Leaders to monthly services'] : []),
      ];
      const tempApptId = `appt-m-${planId}-${Date.now().toString(36)}`;
      const apptRecord: LeadershipAppointment = {
        id: tempApptId,
        churchId: activeChurch.id,
        appointmentType: TemporaryAppointmentType.MonthlyServiceLeader,
        targetLeaderId: leaderId,
        targetLeaderName: targetLeader.fullName || 'Leader',
        targetUid: targetLeader.linkedUid || '',
        planId,
        month: planMonth,
        year: planYear,
        delegatedWeeklyAuthority,
        allowGuestAppointment,
        appointedByUid: actorUid || activeChurch.overseerId || 'overseer',
        appointedByName: actorDisplayName,
        validFrom,
        validUntil,
        responsibilities: options?.responsibilities || [
          'Oversee service preparation checklists across the monthly cycle',
          'Coordinate ministry group readiness and briefings',
        ],
        permissions: options?.permissions || defaultPerms,
        scopeLabel: `${planMonth}/${planYear} Monthly Plan`,
        status: 'Active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdByUid: actorUid || activeChurch.overseerId || 'overseer',
      };

      setAllAppointments((prev) => [
        apptRecord,
        ...prev.map((a) =>
          a.planId === planId &&
          a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
          a.status === 'Active'
            ? { ...a, status: 'Replaced' as const }
            : a
        ),
      ]);

      const affectedServices = rawServices
        .filter((s) => s.monthlyPlanId === planId)
        .map((s) => ({
          ...s,
          monthlyLeaderId: leaderId,
          monthlyLeaderUid: targetLeader.linkedUid || '',
        }));

      if (affectedServices.length > 0) {
        const svcMap = new Map(affectedServices.map((s) => [s.id, s]));
        setAllServices((prev) => prev.map((s) => svcMap.get(s.id) || s));
      }

      const nextHistory = [
        {
          id: makeId('ah'),
          type: TemporaryAppointmentType.MonthlyServiceLeader,
          title: 'Monthly Service Leader Appointment',
          periodLabel: `${planMonth}/${planYear}`,
          appointedByName: actorDisplayName,
          status: 'Active' as const,
          date: todayIso,
        },
        ...targetLeader.assignmentHistory,
      ];
      setAllLeaders((prev) =>
        prev.map((l) => (l.id === leaderId ? { ...l, assignmentHistory: nextHistory } : l))
      );

      const finalizeMonthlyEffects = () => {
        appendActivityAndNotification(
          {
            type: 'appointment',
            title: `Monthly Leader Appointed: ${targetLeader.fullName || 'Leader'}`,
            detail: delegatedWeeklyAuthority
              ? 'Authorized to coordinate weekly services and appoint weekly leaders.'
              : 'Overseer retains direct weekly appointment control.',
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'monthly-planning',
          },
          {
            category: 'Appointments',
            title: 'Monthly Service Leader Appointment',
            message: `${targetLeader.fullName || 'A leader'} was appointed Monthly Service Leader.`,
            targetRoute: 'monthly-planning',
            targetRecordId: planId,
            recipientUid: targetLeader.linkedUid || '',
          }
        );
        pushToast('Monthly Service Leader appointed', targetLeader.fullName);
      };

      if (persistenceEnabled && actorUid) {
        void (async () => {
          const pending = pendingPlanEnsureRef.current.get(planId);
          if (pending) await pending;
          const res = await callAuthorityEndpoint<LeadershipAppointment>(
            '/api/authority/appointments',
            {
              churchId: activeChurch.id,
              appointmentType: TemporaryAppointmentType.MonthlyServiceLeader,
              targetLeaderId: leaderId,
              planId,
              month: planMonth,
              year: planYear,
              theme: options?.theme || currentPlan?.theme,
              delegatedWeeklyAuthority,
              allowGuestAppointment,
              validFrom,
              validUntil,
              responsibilities: apptRecord.responsibilities,
              permissions: apptRecord.permissions,
              scopeLabel: apptRecord.scopeLabel,
            },
            'Failed to save Monthly Leader appointment'
          );
          if (!res.ok) {
            if (currentPlan) {
              setAllMonthlyPlans((prev) => restoreUpdatedItem(prev, currentPlan));
            }
            setAllAppointments((prev) =>
              restoreUpdatedItems(removeCreatedItem(prev, tempApptId), replacedMonthlyAppts)
            );
            if (previousMonthlyServices.length > 0) {
              setAllServices((prev) => restoreUpdatedItems(prev, previousMonthlyServices));
            }
            setAllLeaders((prev) => restoreUpdatedItem(prev, targetLeader));
            return;
          }
          if (res.data) {
            setAllAppointments((prev) =>
              prev.map((a) => (a.id === tempApptId ? res.data! : a))
            );
          }
          finalizeMonthlyEffects();
        })();
      } else {
        finalizeMonthlyEffects();
      }

      return { ok: true };
    },
    [
      capabilities.canAppointMonthlyLeader,
      getLeaderById,
      recordDeniedAuthorityAction,
      actorDisplayName,
      actorUid,
      activeChurch.id,
      activeChurch.overseerId,
      rawAppointments,
      rawMonthlyPlans,
      rawServices,
      persistenceEnabled,
      callAuthorityEndpoint,
      appendActivityAndNotification,
      pushToast,
    ]
  );

  const revokeMonthlyPlanDelegation = useCallback(
    (
      planId: string,
      options: {
        revokeWeeklyAuthority?: boolean;
        revokeGuestAuthority?: boolean;
        clearMonthlyLeader?: boolean;
        reason: string;
      }
    ) => {
      if (!capabilities.canRevokeDelegations && !capabilities.canAppointMonthlyLeader) {
        pushToast('Permission denied', 'Only the Church Overseer can revoke delegated authority.', 'warning');
        return;
      }

      const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const currentPlan = rawMonthlyPlans.find((p) => p.id === planId);
      const toRevoke = options.clearMonthlyLeader
        ? rawAppointments.filter(
            (a) =>
              a.planId === planId &&
              a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
              a.status === 'Active'
          )
        : [];
      const affectedServices = options.clearMonthlyLeader
        ? rawServices.filter((s) => s.monthlyPlanId === planId && s.churchId === activeChurch.id)
        : [];
      if (currentPlan) {
        const prevLead = getLeaderById(currentPlan.monthlyLeaderId)?.fullName || 'Monthly Leader';
        const planSnap: MonthlyServicePlan = {
          ...currentPlan,
          ...(options.clearMonthlyLeader ? { monthlyLeaderId: '', monthlyLeaderUid: '' } : {}),
          delegatedWeeklyAuthority: options.clearMonthlyLeader
            ? false
            : options.revokeWeeklyAuthority
              ? false
              : currentPlan.delegatedWeeklyAuthority,
          allowGuestAppointmentByMonthlyLeader: options.clearMonthlyLeader
            ? false
            : options.revokeGuestAuthority
              ? false
              : currentPlan.allowGuestAppointmentByMonthlyLeader,
          history: [
            {
              id: makeId('mph'),
              action: options.clearMonthlyLeader
                ? 'Revoked Monthly Leader Appointment'
                : 'Revoked Delegated Authority',
              actorName: actorDisplayName,
              targetName: prevLead,
              timestamp: nowStamp,
              note: options.reason || 'Authority revoked by Church Overseer.',
            },
            ...currentPlan.history,
          ],
        };
        setAllMonthlyPlans((prev) => prev.map((p) => (p.id === planId ? planSnap : p)));
      }

      if (options.clearMonthlyLeader) {
        if (toRevoke.length > 0) {
          const revokeIds = new Set(toRevoke.map((a) => a.id));
          const revokedAt = new Date().toISOString().slice(0, 10);
          setAllAppointments((prev) =>
            prev.map((a) =>
              revokeIds.has(a.id)
                ? {
                    ...a,
                    status: 'Revoked' as const,
                    delegatedWeeklyAuthority: false,
                    allowGuestAppointment: false,
                    revokedAt,
                    revokedByUid: actorUid,
                    revocationReason: options.reason,
                  }
                : a
            )
          );
        }
        setAllServices((prev) =>
          prev.map((s) =>
            s.monthlyPlanId === planId && s.churchId === activeChurch.id
              ? { ...s, monthlyLeaderId: '', monthlyLeaderUid: '' }
              : s
          )
        );
      }

      const finalizeRevokeEffects = () => {
        appendActivityAndNotification({
          type: 'appointment',
          title: options.clearMonthlyLeader
            ? 'Monthly Leader Appointment Revoked'
            : 'Delegated Authority Updated',
          detail: options.reason || 'Overseer updated monthly delegation scope.',
          actorName: actorDisplayName,
          timestamp: 'Just now',
          route: 'monthly-planning',
        });

        pushToast(
          options.clearMonthlyLeader ? 'Monthly Leader revoked' : 'Delegation revoked',
          options.reason,
          'info'
        );
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint(
          `/api/authority/plans/${encodeURIComponent(planId)}/delegation`,
          {
            churchId: activeChurch.id,
            revokeWeeklyAuthority: Boolean(options.revokeWeeklyAuthority),
            revokeGuestAuthority: Boolean(options.revokeGuestAuthority),
            clearMonthlyLeader: Boolean(options.clearMonthlyLeader),
            reason: options.reason,
          },
          'Failed to revoke monthly delegation'
        ).then((res) => {
          if (!res.ok) {
            if (currentPlan) {
              setAllMonthlyPlans((prev) => restoreUpdatedItem(prev, currentPlan));
            }
            if (toRevoke.length > 0) {
              setAllAppointments((prev) => restoreUpdatedItems(prev, toRevoke));
            }
            if (affectedServices.length > 0) {
              setAllServices((prev) => restoreUpdatedItems(prev, affectedServices));
            }
            return;
          }
          finalizeRevokeEffects();
        });
      } else {
        finalizeRevokeEffects();
      }
    },
    [
      capabilities.canRevokeDelegations,
      capabilities.canAppointMonthlyLeader,
      getLeaderById,
      actorDisplayName,
      actorUid,
      activeChurch.id,
      rawMonthlyPlans,
      rawAppointments,
      rawServices,
      persistenceEnabled,
      callAuthorityEndpoint,
      appendActivityAndNotification,
      pushToast,
    ]
  );

  const publishMonthlyPlan = useCallback(
    (planId: string) => {
      if (!capabilities.canPublishMonthlyPlan) {
        pushToast('Permission denied', 'Only the Church Overseer can publish a monthly service plan.', 'warning');
        return;
      }
      const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const currentPlan = rawMonthlyPlans.find((p) => p.id === planId);
      if (currentPlan) {
        const planSnap: MonthlyServicePlan = {
          ...currentPlan,
          publicationStatus: 'Published',
          publishedAt: new Date().toISOString().slice(0, 10),
          history: [
            {
              id: makeId('mph'),
              action: 'Published Monthly Service Plan',
              actorName: actorDisplayName,
              targetName: `${currentPlan.month}/${currentPlan.year} Service Plan`,
              timestamp: nowStamp,
            },
            ...currentPlan.history,
          ],
        };
        setAllMonthlyPlans((prev) => prev.map((p) => (p.id === planId ? planSnap : p)));
      }

      if (persistenceEnabled && actorUid) {
        void (async () => {
          const pending = pendingPlanEnsureRef.current.get(planId);
          if (pending) await pending;
          const res = await callAuthorityEndpoint<MonthlyServicePlan>(
            `/api/monthly-plans/${encodeURIComponent(planId)}/publish`,
            {
              churchId: activeChurch.id,
              ...(currentPlan?.updatedAt ? { expectedUpdatedAt: currentPlan.updatedAt } : {}),
            },
            'Failed to publish monthly plan'
          );
          if (!res.ok) {
            if (currentPlan) {
              setAllMonthlyPlans((prev) => restoreUpdatedItem(prev, currentPlan));
            }
            return;
          }
          if (res.data) {
            setAllMonthlyPlans((prev) => prev.map((p) => (p.id === planId ? res.data! : p)));
          }
          pushToast('Monthly Service Plan published');
        })();
      } else {
        appendActivityAndNotification(
          {
            type: 'schedule',
            title: 'Monthly Service Plan Published',
            detail: 'Monthly plan has been published to all church leaders and ministry teams.',
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'monthly-planning',
          },
          {
            category: 'Schedule Changes',
            title: 'Monthly Service Plan Published',
            message: 'The monthly service schedule is now live across leadership workspaces.',
            targetRoute: 'monthly-planning',
            targetRecordId: planId,
          }
        );
        pushToast('Monthly Service Plan published');
      }
    },
    [
      capabilities.canPublishMonthlyPlan,
      actorDisplayName,
      actorUid,
      activeChurch.id,
      rawMonthlyPlans,
      persistenceEnabled,
      callAuthorityEndpoint,
      appendActivityAndNotification,
      pushToast,
    ]
  );

  const createWeeklyService = useCallback(
    (input: Omit<WeeklyService, 'id' | 'churchId'>): WeeklyService | null => {
      if (isGuestUser) {
        const msg = 'Guest Leaders cannot create or schedule church services.';
        recordDeniedAuthorityAction('services', input.monthlyPlanId, msg);
        pushToast('Permission denied', msg, 'warning');
        return null;
      }

      const targetPlan = rawMonthlyPlans.find((p) => p.id === input.monthlyPlanId);
      if (targetPlan && !isDateInMonthYear(input.date, targetPlan.month, targetPlan.year)) {
        const msg = `Service date ${input.date} falls outside the ${targetPlan.month}/${targetPlan.year} monthly cycle.`;
        recordDeniedAuthorityAction('services', input.monthlyPlanId, msg);
        pushToast('Invalid service date', msg, 'warning');
        return null;
      }

      const tempServiceId = makeId('svc');
      const created: WeeklyService = {
        ...input,
        id: tempServiceId,
        churchId: activeChurch.id,
        monthlyLeaderId: targetPlan?.monthlyLeaderId || '',
        monthlyLeaderUid: targetPlan?.monthlyLeaderUid || '',
        weeklyLeaderId: '',
        weeklyLeaderUid: '',
        guestLeaderIds: [],
        guestLeaderUids: [],
        appointmentStatus: 'Unassigned',
        createdByUid: actorUid || undefined,
      };
      const tempEvtId = makeId('evt');
      const calEvt: CalendarEvent = {
        id: tempEvtId,
        churchId: activeChurch.id,
        title: created.title,
        type:
          created.category.includes('Midweek') ||
          created.category.includes('Wednesday') ||
          created.category.includes('Friday') ||
          created.category.includes('Prayer')
            ? 'Midweek Service'
            : 'Regular Service',
        date: created.date,
        startTime: created.startTime,
        endTime: created.endTime,
        venue: created.venue,
        organizerId: created.monthlyLeaderId || '',
        organizerUid: created.monthlyLeaderUid || '',
        relatedServiceId: created.id,
        description: created.description,
        status: 'Scheduled',
      };

      setAllServices((prev) => [...prev, created]);
      setAllEvents((prev) => [...prev, calEvt]);

      if (persistenceEnabled && actorUid) {
        void (async () => {
          const pending = pendingPlanEnsureRef.current.get(input.monthlyPlanId);
          if (pending) await pending;
          const res = await callAuthorityEndpoint<{
            service: WeeklyService;
            calendarEvent: CalendarEvent;
          }>(
            '/api/services',
            {
              id: tempServiceId,
              churchId: activeChurch.id,
              monthlyPlanId: created.monthlyPlanId,
              weekNumber: created.weekNumber,
              title: created.title,
              category: created.category,
              date: created.date,
              startTime: created.startTime,
              endTime: created.endTime,
              venue: created.venue || '',
              assignedGroupIds: created.assignedGroupIds || [],
              description: created.description || '',
              checklist: created.checklist || [],
              status: created.status || 'Scheduled',
            },
            'Failed to save weekly service'
          );
          if (!res.ok) {
            setAllServices((prev) => removeCreatedItem(prev, tempServiceId));
            setAllEvents((prev) => removeCreatedItem(prev, tempEvtId));
            return;
          }
          if (res.data?.service) {
            setAllServices((prev) =>
              prev.map((s) => (s.id === tempServiceId ? res.data!.service : s))
            );
          }
          if (res.data?.calendarEvent) {
            setAllEvents((prev) =>
              prev.map((e) => (e.id === tempEvtId ? res.data!.calendarEvent : e))
            );
          }
          pushToast('Service added to schedule', (res.data?.service || created).title);
        })();
      } else {
        appendActivityAndNotification({
          type: 'schedule',
          title: `Service Scheduled: ${created.title}`,
          detail: `${created.date} · ${created.startTime}–${created.endTime}`,
          actorName: actorDisplayName,
          timestamp: 'Just now',
          route: 'services',
        });
        pushToast('Service added to schedule', created.title);
      }
      return created;
    },
    [
      isGuestUser,
      rawMonthlyPlans,
      recordDeniedAuthorityAction,
      activeChurch.id,
      actorUid,
      persistenceEnabled,
      callAuthorityEndpoint,
      appendActivityAndNotification,
      actorDisplayName,
      pushToast,
    ]
  );

  const appointWeeklyLeader = useCallback(
    (
      serviceId: string,
      leaderId: string,
      options?: {
        responsibilities?: string[];
        permissions?: string[];
      }
    ): { ok: boolean; error?: string } => {
      const targetSvc = rawServices.find((s) => s.id === serviceId);
      if (!targetSvc) {
        return { ok: false, error: 'Target weekly service was not found.' };
      }
      const targetPlan = rawMonthlyPlans.find((p) => p.id === targetSvc.monthlyPlanId);
      const permitted = canAppointWeeklyLeaderInScope({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        plan: targetPlan,
        appointments: rawAppointments,
        delegations: rawDelegations,
      });

      if (!permitted) {
        const msg =
          'Weekly Service Leader appointments require Overseer authority or active monthly delegation.';
        recordDeniedAuthorityAction(
          'appointments',
          serviceId,
          `Denied Weekly Service Leader appointment for ${targetSvc.title}: ${msg}`
        );
        pushToast('Delegation required', msg, 'warning');
        return { ok: false, error: msg };
      }

      const targetLeader = getLeaderById(leaderId);
      if (!targetLeader) {
        return { ok: false, error: 'Selected leader was not found in directory.' };
      }
      if (targetLeader.isGuest || targetLeader.permanentPosition === PermanentPosition.Guest) {
        const msg = 'Visiting Guest Leaders cannot hold Weekly Service Leader appointments.';
        recordDeniedAuthorityAction(
          'appointments',
          serviceId,
          `Denied appointing Guest Leader ${targetLeader.fullName} as Weekly Service Leader.`
        );
        pushToast('Ineligible appointee', msg, 'warning');
        return { ok: false, error: msg };
      }

      if (targetPlan && !isDateInMonthYear(targetSvc.date, targetPlan.month, targetPlan.year)) {
        const msg = `Service date ${targetSvc.date} is outside the ${targetPlan.month}/${targetPlan.year} monthly cycle.`;
        recordDeniedAuthorityAction('appointments', serviceId, msg);
        pushToast('Out-of-month date', msg, 'warning');
        return { ok: false, error: msg };
      }

      const conflict = findWeeklyServiceLeaderConflict({
        candidateLeaderId: leaderId,
        targetService: targetSvc,
        allServices: rawServices,
        appointments: rawAppointments,
      });
      if (conflict.hasConflict) {
        const msg = conflict.reason || 'Conflicting Weekly Service Leader schedule detected.';
        recordDeniedAuthorityAction('appointments', serviceId, msg);
        pushToast('Schedule conflict', msg, 'warning');
        return { ok: false, error: msg };
      }

      const replacedWeeklyAppts = rawAppointments.filter(
        (a) =>
          a.serviceId === serviceId &&
          a.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          a.status === 'Active'
      );

      const todayIso = new Date().toISOString().slice(0, 10);
      const updatedSvc: WeeklyService = {
        ...targetSvc,
        weeklyLeaderId: leaderId,
        weeklyLeaderUid: targetLeader.linkedUid || '',
        appointmentStatus: 'Confirmed',
        status: targetSvc.status === 'Draft' ? 'Scheduled' : targetSvc.status,
      };
      setAllServices((prev) => prev.map((s) => (s.id === serviceId ? updatedSvc : s)));

      const tempApptId = `appt-w-${serviceId}-${Date.now().toString(36)}`;
      const apptRecord: LeadershipAppointment = {
        id: tempApptId,
        churchId: activeChurch.id,
        appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
        targetLeaderId: leaderId,
        targetLeaderName: targetLeader.fullName,
        targetUid: targetLeader.linkedUid || '',
        planId: updatedSvc.monthlyPlanId,
        serviceId,
        delegatedWeeklyAuthority: false,
        allowGuestAppointment: false,
        appointedByUid: actorUid || 'overseer',
        appointedByName: actorDisplayName,
        validFrom: updatedSvc.date || todayIso,
        validUntil: updatedSvc.date || todayIso,
        responsibilities: options?.responsibilities || [
          `Lead ${updatedSvc.title} execution and service order`,
          'Verify preparation checklist and ministry group readiness',
        ],
        permissions: options?.permissions || [
          'Update assigned service checklist',
          'Coordinate service team readiness',
        ],
        scopeLabel: updatedSvc.title,
        status: 'Active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdByUid: actorUid || 'overseer',
      };
      setAllAppointments((prev) => [
        apptRecord,
        ...prev.map((a) =>
          a.serviceId === serviceId &&
          a.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          a.status === 'Active'
            ? { ...a, status: 'Replaced' as const }
            : a
        ),
      ]);

      const nextHistory = [
        {
          id: makeId('ah'),
          type: TemporaryAppointmentType.WeeklyServiceLeader,
          title: updatedSvc.title || 'Weekly Service',
          periodLabel: updatedSvc.date || todayIso,
          appointedByName: actorDisplayName,
          status: 'Active' as const,
          date: todayIso,
        },
        ...targetLeader.assignmentHistory,
      ];
      setAllLeaders((prev) =>
        prev.map((l) => (l.id === leaderId ? { ...l, assignmentHistory: nextHistory } : l))
      );

      const finalizeWeeklyEffects = () => {
        appendActivityAndNotification(
          {
            type: 'appointment',
            title: `Weekly Leader Appointed: ${targetLeader.fullName}`,
            detail: `Assigned to lead ${updatedSvc.title}.`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'services',
          },
          {
            category: 'Appointments',
            title: `Weekly Service Appointment: ${updatedSvc.title}`,
            message: `${targetLeader.fullName} assigned as Weekly Service Leader.`,
            targetRoute: 'services',
            targetRecordId: serviceId,
            recipientUid: targetLeader.linkedUid || '',
          }
        );
        pushToast('Weekly Service Leader appointed', `${targetLeader.fullName} → ${updatedSvc.title}`);
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<LeadershipAppointment>(
          '/api/authority/appointments',
          {
            churchId: activeChurch.id,
            appointmentType: TemporaryAppointmentType.WeeklyServiceLeader,
            targetLeaderId: leaderId,
            planId: updatedSvc.monthlyPlanId,
            serviceId,
            validFrom: apptRecord.validFrom,
            validUntil: apptRecord.validUntil,
            responsibilities: apptRecord.responsibilities,
            permissions: apptRecord.permissions,
            scopeLabel: apptRecord.scopeLabel,
          },
          'Failed to save Weekly Service Leader appointment'
        ).then((res) => {
          if (!res.ok) {
            setAllServices((prev) => restoreUpdatedItem(prev, targetSvc));
            setAllAppointments((prev) =>
              restoreUpdatedItems(removeCreatedItem(prev, tempApptId), replacedWeeklyAppts)
            );
            setAllLeaders((prev) => restoreUpdatedItem(prev, targetLeader));
            return;
          }
          if (res.data) {
            setAllAppointments((prev) =>
              prev.map((a) => (a.id === tempApptId ? res.data! : a))
            );
          }
          finalizeWeeklyEffects();
        });
      } else {
        finalizeWeeklyEffects();
      }

      return { ok: true };
    },
    [
      rawServices,
      rawMonthlyPlans,
      effectivePermanentPosition,
      actorUid,
      currentDemoLeader?.id,
      rawAppointments,
      rawDelegations,
      recordDeniedAuthorityAction,
      getLeaderById,
      activeChurch.id,
      actorDisplayName,
      persistenceEnabled,
      callAuthorityEndpoint,
      appendActivityAndNotification,
      pushToast,
    ]
  );

  const appointGuestLeader = useCallback(
    (
      serviceId: string,
      guestLeaderId: string,
      options?: {
        validFrom?: string;
        validUntil?: string;
        responsibilities?: string[];
        permissions?: string[];
      }
    ): { ok: boolean; error?: string } => {
      const targetSvc = rawServices.find((s) => s.id === serviceId);
      if (!targetSvc) {
        return { ok: false, error: 'Target service was not found.' };
      }
      const targetPlan = rawMonthlyPlans.find((p) => p.id === targetSvc.monthlyPlanId);
      const permitted = canAppointGuestLeaderInScope({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        plan: targetPlan,
        appointments: rawAppointments,
        delegations: rawDelegations,
      });

      if (!permitted) {
        const msg =
          'Guest Leader appointments require Church Overseer authorization or active Guest appointment delegation.';
        recordDeniedAuthorityAction('appointments', serviceId, msg);
        pushToast('Guest appointment blocked', msg, 'warning');
        return { ok: false, error: msg };
      }

      const guestLeader = getLeaderById(guestLeaderId);
      if (!guestLeader) {
        return { ok: false, error: 'Selected guest leader was not found.' };
      }
      if (targetSvc.guestLeaderIds.includes(guestLeaderId)) {
        return { ok: false, error: 'Guest leader is already assigned to this service.' };
      }

      const updatedSvc: WeeklyService = {
        ...targetSvc,
        guestLeaderIds: [...targetSvc.guestLeaderIds, guestLeaderId],
        guestLeaderUids: Array.from(
          new Set([
            ...(targetSvc.guestLeaderUids || []),
            ...(guestLeader.linkedUid ? [guestLeader.linkedUid] : []),
          ])
        ),
      };
      setAllServices((prev) => prev.map((s) => (s.id === serviceId ? updatedSvc : s)));

      const tempApptId = `appt-g-${serviceId}-${guestLeaderId}-${Date.now().toString(36)}`;
      const apptRecord: LeadershipAppointment = {
        id: tempApptId,
        churchId: activeChurch.id,
        appointmentType: TemporaryAppointmentType.GuestLeader,
        targetLeaderId: guestLeaderId,
        targetLeaderName: guestLeader.fullName,
        targetUid: guestLeader.linkedUid || '',
        planId: targetSvc.monthlyPlanId,
        serviceId,
        delegatedWeeklyAuthority: false,
        allowGuestAppointment: false,
        appointedByUid: actorUid || 'overseer',
        appointedByName: actorDisplayName,
        validFrom: options?.validFrom || targetSvc.date,
        validUntil: options?.validUntil || targetSvc.date,
        responsibilities: options?.responsibilities || [
          `Guest ministry participation for ${targetSvc.title}`,
        ],
        permissions: options?.permissions || ['View assigned service briefing and schedule only'],
        scopeLabel: targetSvc.title,
        status: 'Active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdByUid: actorUid || 'overseer',
      };
      setAllAppointments((prev) => [apptRecord, ...prev]);

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<LeadershipAppointment>(
          '/api/authority/appointments',
          {
            churchId: activeChurch.id,
            appointmentType: TemporaryAppointmentType.GuestLeader,
            targetLeaderId: guestLeaderId,
            planId: targetSvc.monthlyPlanId,
            serviceId,
            validFrom: apptRecord.validFrom,
            validUntil: apptRecord.validUntil,
            responsibilities: apptRecord.responsibilities,
            permissions: apptRecord.permissions,
            scopeLabel: apptRecord.scopeLabel,
          },
          'Failed to assign guest leader'
        ).then((res) => {
          if (!res.ok) {
            setAllServices((prev) => restoreUpdatedItem(prev, targetSvc));
            setAllAppointments((prev) => removeCreatedItem(prev, tempApptId));
            return;
          }
          if (res.data) {
            setAllAppointments((prev) =>
              prev.map((a) => (a.id === tempApptId ? res.data! : a))
            );
          }
          pushToast('Guest leader assigned', `${guestLeader.fullName} → ${targetSvc.title}`);
        });
      } else {
        pushToast('Guest leader assigned', `${guestLeader.fullName} → ${targetSvc.title}`);
      }

      return { ok: true };
    },
    [
      rawServices,
      rawMonthlyPlans,
      effectivePermanentPosition,
      actorUid,
      currentDemoLeader?.id,
      rawAppointments,
      rawDelegations,
      recordDeniedAuthorityAction,
      getLeaderById,
      activeChurch.id,
      actorDisplayName,
      persistenceEnabled,
      callAuthorityEndpoint,
      pushToast,
    ]
  );

  const revokeServiceAppointment = useCallback(
    (
      serviceId: string,
      targetType: 'weekly' | 'guest',
      guestLeaderId?: string,
      reason = 'Appointment revoked by leadership'
    ) => {
      const targetSvc = rawServices.find((s) => s.id === serviceId);
      if (!targetSvc) return;
      const targetPlan = rawMonthlyPlans.find((p) => p.id === targetSvc.monthlyPlanId);
      const permitted =
        capabilities.canRevokeDelegations ||
        (targetType === 'weekly'
          ? canAppointWeeklyLeaderInScope({
              permanentPosition: effectivePermanentPosition,
              uid: actorUid || undefined,
              leaderId: currentDemoLeader?.id,
              plan: targetPlan,
              appointments: rawAppointments,
              delegations: rawDelegations,
            })
          : canAppointGuestLeaderInScope({
              permanentPosition: effectivePermanentPosition,
              uid: actorUid || undefined,
              leaderId: currentDemoLeader?.id,
              plan: targetPlan,
              appointments: rawAppointments,
              delegations: rawDelegations,
            }));

      if (!permitted) {
        const msg = 'You are not authorized to revoke this service appointment.';
        recordDeniedAuthorityAction('appointments', serviceId, msg);
        pushToast('Permission denied', msg, 'warning');
        return;
      }

      const removedGuest = guestLeaderId ? getLeaderById(guestLeaderId) : undefined;
      const matchingGuestApptUids = new Set(
        rawAppointments
          .filter(
            (a) =>
              targetType === 'guest' &&
              a.serviceId === serviceId &&
              a.appointmentType === TemporaryAppointmentType.GuestLeader &&
              a.targetLeaderId === guestLeaderId &&
              a.targetUid
          )
          .map((a) => a.targetUid!)
      );
      if (removedGuest?.linkedUid) matchingGuestApptUids.add(removedGuest.linkedUid);

      const updatedSvc: WeeklyService =
        targetType === 'weekly'
          ? {
              ...targetSvc,
              weeklyLeaderId: '',
              weeklyLeaderUid: '',
              appointmentStatus: 'Unassigned',
            }
          : {
              ...targetSvc,
              guestLeaderIds: targetSvc.guestLeaderIds.filter((id) => id !== guestLeaderId),
              guestLeaderUids: (targetSvc.guestLeaderUids || []).filter(
                (uid) => !matchingGuestApptUids.has(uid)
              ),
            };
      setAllServices((prev) => prev.map((s) => (s.id === serviceId ? updatedSvc : s)));

      const matchingApptsToRevoke = rawAppointments.filter((a) => {
        const matchesWeekly =
          targetType === 'weekly' &&
          a.serviceId === serviceId &&
          a.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          a.status === 'Active';
        const matchesGuest =
          targetType === 'guest' &&
          a.serviceId === serviceId &&
          a.appointmentType === TemporaryAppointmentType.GuestLeader &&
          a.targetLeaderId === guestLeaderId &&
          a.status === 'Active';
        return matchesWeekly || matchesGuest;
      });

      if (matchingApptsToRevoke.length > 0) {
        const revokeIds = new Set(matchingApptsToRevoke.map((a) => a.id));
        const revokedAt = new Date().toISOString().slice(0, 10);
        setAllAppointments((prev) =>
          prev.map((a) =>
            revokeIds.has(a.id)
              ? {
                  ...a,
                  status: 'Revoked' as const,
                  revokedAt,
                  revokedByUid: actorUid,
                  revocationReason: reason,
                }
              : a
          )
        );
      }

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint(
          `/api/authority/services/${encodeURIComponent(serviceId)}/appointments/revoke`,
          {
            churchId: activeChurch.id,
            targetType,
            ...(guestLeaderId ? { guestLeaderId } : {}),
            reason,
          },
          'Failed to revoke service appointment'
        ).then((res) => {
          if (!res.ok) {
            setAllServices((prev) => restoreUpdatedItem(prev, targetSvc));
            if (matchingApptsToRevoke.length > 0) {
              setAllAppointments((prev) => restoreUpdatedItems(prev, matchingApptsToRevoke));
            }
            return;
          }
          pushToast(
            targetType === 'weekly' ? 'Weekly leader appointment revoked' : 'Guest leader removed',
            updatedSvc.title,
            'info'
          );
        });
      } else {
        pushToast(
          targetType === 'weekly' ? 'Weekly leader appointment revoked' : 'Guest leader removed',
          updatedSvc.title,
          'info'
        );
      }
    },
    [
      rawServices,
      rawMonthlyPlans,
      capabilities.canRevokeDelegations,
      effectivePermanentPosition,
      actorUid,
      currentDemoLeader?.id,
      rawAppointments,
      rawDelegations,
      recordDeniedAuthorityAction,
      getLeaderById,
      activeChurch.id,
      persistenceEnabled,
      callAuthorityEndpoint,
      pushToast,
    ]
  );

  const cancelOrRevokeAppointment = useCallback(
    (
      appointmentId: string,
      status: Extract<AppointmentScopeStatus, 'Cancelled' | 'Revoked' | 'Completed'>,
      reason = ''
    ) => {
      const targetAppt = rawAppointments.find((a) => a.id === appointmentId);
      if (!targetAppt || targetAppt.status !== 'Active') return;
      const targetPlan = targetAppt.planId
        ? rawMonthlyPlans.find((p) => p.id === targetAppt.planId)
        : undefined;
      const isOverseer = effectivePermanentPosition === PermanentPosition.ChurchOverseer;
      const canMonthly =
        (targetAppt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          canAppointWeeklyLeaderInScope({
            permanentPosition: effectivePermanentPosition,
            uid: actorUid || undefined,
            leaderId: currentDemoLeader?.id,
            plan: targetPlan,
            appointments: rawAppointments,
            delegations: rawDelegations,
          })) ||
        (targetAppt.appointmentType === TemporaryAppointmentType.GuestLeader &&
          canAppointGuestLeaderInScope({
            permanentPosition: effectivePermanentPosition,
            uid: actorUid || undefined,
            leaderId: currentDemoLeader?.id,
            plan: targetPlan,
            appointments: rawAppointments,
            delegations: rawDelegations,
          }));

      if (!isOverseer && !canMonthly) {
        const msg = 'Insufficient authority to cancel or revoke this temporary appointment.';
        recordDeniedAuthorityAction('appointments', appointmentId, msg);
        pushToast('Permission denied', msg, 'warning');
        return;
      }

      let prevPlanToRestore: MonthlyServicePlan | undefined;
      let prevSvcToRestore: WeeklyService | undefined;

      const todayIso = new Date().toISOString().slice(0, 10);
      setAllAppointments((prev) =>
        prev.map((a) => {
          if (a.id !== appointmentId) return a;
          return {
            ...a,
            status,
            ...(status === 'Revoked'
              ? {
                  delegatedWeeklyAuthority: false,
                  allowGuestAppointment: false,
                  revokedAt: todayIso,
                  revokedByUid: actorUid,
                  revocationReason: reason,
                }
              : {}),
            ...(status === 'Cancelled'
              ? {
                  delegatedWeeklyAuthority: false,
                  allowGuestAppointment: false,
                  cancelledAt: todayIso,
                  cancelledByUid: actorUid,
                  cancellationReason: reason,
                }
              : {}),
          };
        })
      );

      if (status !== 'Completed') {
        if (
          targetAppt.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
          targetAppt.planId
        ) {
          const currentPlan = rawMonthlyPlans.find(
            (p) => p.id === targetAppt.planId && p.monthlyLeaderId === targetAppt.targetLeaderId
          );
          if (currentPlan) {
            prevPlanToRestore = currentPlan;
            const planSnap: MonthlyServicePlan = {
              ...currentPlan,
              monthlyLeaderId: '',
              monthlyLeaderUid: '',
              delegatedWeeklyAuthority: false,
              allowGuestAppointmentByMonthlyLeader: false,
            };
            setAllMonthlyPlans((prev) => prev.map((p) => (p.id === planSnap.id ? planSnap : p)));
          }
        } else if (
          targetAppt.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
          targetAppt.serviceId
        ) {
          const currentSvc = rawServices.find(
            (s) => s.id === targetAppt.serviceId && s.weeklyLeaderId === targetAppt.targetLeaderId
          );
          if (currentSvc) {
            prevSvcToRestore = currentSvc;
            const svcSnap: WeeklyService = {
              ...currentSvc,
              weeklyLeaderId: '',
              weeklyLeaderUid: '',
              appointmentStatus: 'Unassigned',
            };
            setAllServices((prev) => prev.map((s) => (s.id === svcSnap.id ? svcSnap : s)));
          }
        } else if (
          targetAppt.appointmentType === TemporaryAppointmentType.GuestLeader &&
          targetAppt.serviceId
        ) {
          const guestLeader = getLeaderById(targetAppt.targetLeaderId);
          const uidsToRemove = new Set(
            [targetAppt.targetUid, guestLeader?.linkedUid].filter((u): u is string => Boolean(u))
          );
          const currentSvc = rawServices.find((s) => s.id === targetAppt.serviceId);
          if (currentSvc) {
            prevSvcToRestore = currentSvc;
            const svcSnap: WeeklyService = {
              ...currentSvc,
              guestLeaderIds: currentSvc.guestLeaderIds.filter(
                (id) => id !== targetAppt.targetLeaderId
              ),
              guestLeaderUids: (currentSvc.guestLeaderUids || []).filter(
                (uid) => !uidsToRemove.has(uid)
              ),
            };
            setAllServices((prev) => prev.map((s) => (s.id === svcSnap.id ? svcSnap : s)));
          }
        }
      }

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint(
          `/api/authority/appointments/${encodeURIComponent(appointmentId)}/status`,
          {
            churchId: activeChurch.id,
            status,
            reason,
          },
          `Failed to ${status.toLowerCase()} appointment`
        ).then((res) => {
          if (!res.ok) {
            setAllAppointments((prev) => restoreUpdatedItem(prev, targetAppt));
            if (prevPlanToRestore) {
              const planSnapshot = prevPlanToRestore;
              setAllMonthlyPlans((prev) => restoreUpdatedItem(prev, planSnapshot));
            }
            if (prevSvcToRestore) {
              const svcSnapshot = prevSvcToRestore;
              setAllServices((prev) => restoreUpdatedItem(prev, svcSnapshot));
            }
            return;
          }
          pushToast(`Appointment ${status.toLowerCase()}`, targetAppt.targetLeaderName, 'info');
        });
      } else {
        pushToast(`Appointment ${status.toLowerCase()}`, targetAppt.targetLeaderName, 'info');
      }
    },
    [
      rawAppointments,
      rawMonthlyPlans,
      rawServices,
      effectivePermanentPosition,
      actorUid,
      currentDemoLeader?.id,
      rawDelegations,
      recordDeniedAuthorityAction,
      getLeaderById,
      persistenceEnabled,
      callAuthorityEndpoint,
      activeChurch.id,
      pushToast,
    ]
  );

  const createDelegation = useCallback(
    (input: {
      delegateeLeaderId: string;
      authorities: DelegatedAuthority[];
      scopeType: DelegationScopeType;
      scopeId?: string;
      scopeLabel: string;
      startDate: string;
      expiryDate: string;
      canSubdelegate?: boolean;
      overseerApprovedSubdelegation?: boolean;
      notes?: string;
    }): { ok: boolean; error?: string; delegation?: DelegationRecord } => {
      const parsed = delegationCreateSchema.safeParse({
        churchId: activeChurch.id,
        ...input,
        canSubdelegate: Boolean(input.canSubdelegate),
        overseerApprovedSubdelegation: Boolean(input.overseerApprovedSubdelegation),
      });

      if (!parsed.success) {
        const msg = parsed.error.issues[0]?.message || 'Invalid delegation settings.';
        pushToast('Invalid delegation', msg, 'warning');
        return { ok: false, error: msg };
      }

      const delegatee = getLeaderById(input.delegateeLeaderId);
      if (!delegatee) {
        return { ok: false, error: 'Selected delegatee leader was not found.' };
      }

      if (delegatee.isGuest || delegatee.permanentPosition === PermanentPosition.Guest) {
        const msg = 'Operational church authorities cannot be delegated to a Guest Leader.';
        recordDeniedAuthorityAction('delegations', delegatee.id, msg);
        pushToast('Delegation blocked', msg, 'warning');
        return { ok: false, error: msg };
      }

      if (
        (actorUid && delegatee.linkedUid && delegatee.linkedUid === actorUid) ||
        (currentDemoLeader?.id && delegatee.id === currentDemoLeader.id)
      ) {
        const msg = 'You cannot create an authority delegation to yourself.';
        pushToast('Delegation blocked', msg, 'warning');
        return { ok: false, error: msg };
      }

      const isOverseer = effectivePermanentPosition === PermanentPosition.ChurchOverseer;
      const overseerApproved = isOverseer && Boolean(input.overseerApprovedSubdelegation);
      const canSub = overseerApproved && Boolean(input.canSubdelegate);

      for (const authItem of input.authorities) {
        const check = canDelegateAuthority({
          permanentPosition: effectivePermanentPosition,
          uid: actorUid || undefined,
          leaderId: currentDemoLeader?.id,
          authority: authItem,
          scopeType: input.scopeType,
          scopeId: input.scopeId,
          requestedSubdelegate: canSub,
          requestedExpiryDate: input.expiryDate,
          delegations: rawDelegations,
          monthlyPlans: rawMonthlyPlans,
          appointments: rawAppointments,
        });
        if (!check.allowed) {
          recordDeniedAuthorityAction(
            'delegations',
            delegatee.id,
            `Denied delegating ${authItem} to ${delegatee.fullName}: ${check.reason}`
          );
          pushToast('Delegation blocked', check.reason, 'warning');
          return { ok: false, error: check.reason };
        }
      }

      const nowIso = new Date().toISOString();
      const tempDelegationId = makeId('del');
      const record: DelegationRecord = {
        id: tempDelegationId,
        churchId: activeChurch.id,
        delegatorLeaderId: currentDemoLeader?.id || actorUid || 'overseer',
        delegatorUid: actorUid || 'overseer',
        delegatorName: actorDisplayName,
        delegateeLeaderId: delegatee.id,
        delegateeUid: delegatee.linkedUid || '',
        delegateeName: delegatee.fullName,
        authority: input.authorities[0],
        authorities: input.authorities,
        scopeType: input.scopeType,
        scopeId: input.scopeId || '',
        scopeLabel: input.scopeLabel.trim(),
        startDate: input.startDate,
        expiryDate: input.expiryDate,
        status: 'Active',
        canSubdelegate: canSub,
        overseerApprovedSubdelegation: overseerApproved,
        notes: (input.notes || '').trim(),
        createdAt: nowIso,
        updatedAt: nowIso,
        createdByUid: actorUid || 'overseer',
      };

      setAllDelegations((prev) => [record, ...prev]);

      const finalizeDelegationEffects = (savedRecord: DelegationRecord) => {
        appendActivityAndNotification(
          {
            type: 'appointment',
            title: `Authority Delegated to ${delegatee.fullName}`,
            detail: `${savedRecord.scopeLabel} · Valid ${savedRecord.startDate} to ${savedRecord.expiryDate}`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'leadership',
          },
          delegatee.linkedUid
            ? {
                category: 'Appointments',
                title: 'Authority Delegated',
                message: `${actorDisplayName} delegated scoped authority (${savedRecord.scopeLabel}) through ${savedRecord.expiryDate}.`,
                targetRoute: 'leadership',
                targetRecordId: savedRecord.id,
                recipientUid: delegatee.linkedUid,
              }
            : undefined
        );
        pushToast('Delegation issued', `${delegatee.fullName} · ${savedRecord.scopeLabel}`);
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<DelegationRecord>(
          '/api/authority/delegations',
          parsed.data as unknown as Record<string, unknown>,
          'Failed to save delegation record'
        ).then((res) => {
          if (!res.ok) {
            setAllDelegations((prev) => removeCreatedItem(prev, tempDelegationId));
            return;
          }
          const saved = res.data || record;
          if (res.data) {
            setAllDelegations((prev) =>
              prev.map((d) => (d.id === tempDelegationId ? res.data! : d))
            );
          }
          finalizeDelegationEffects(saved);
        });
      } else {
        finalizeDelegationEffects(record);
      }

      return { ok: true, delegation: record };
    },
    [
      activeChurch.id,
      getLeaderById,
      recordDeniedAuthorityAction,
      pushToast,
      actorUid,
      currentDemoLeader?.id,
      effectivePermanentPosition,
      rawDelegations,
      rawMonthlyPlans,
      rawAppointments,
      actorDisplayName,
      persistenceEnabled,
      callAuthorityEndpoint,
      appendActivityAndNotification,
    ]
  );

  const revokeDelegation = useCallback(
    (delegationId: string, reason = 'Revoked immediately by church leadership.') => {
      const target = rawDelegations.find((d) => d.id === delegationId);
      if (!target) return;

      const isOverseer = effectivePermanentPosition === PermanentPosition.ChurchOverseer;
      const isDelegator =
        (Boolean(actorUid) && target.delegatorUid === actorUid) ||
        (Boolean(currentDemoLeader?.id) && target.delegatorLeaderId === currentDemoLeader?.id);

      if (!isOverseer && !isDelegator) {
        const msg = 'Only the Church Overseer or issuing delegator can revoke this delegation.';
        recordDeniedAuthorityAction('delegations', delegationId, msg);
        pushToast('Permission denied', msg, 'warning');
        return;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      setAllDelegations((prev) =>
        prev.map((d) =>
          d.id === delegationId
            ? {
                ...d,
                status: 'Revoked',
                revokedAt: todayIso,
                revokedByUid: actorUid || currentDemoLeader?.id || 'overseer',
                revocationReason: reason,
              }
            : d
        )
      );

      const finalizeRevokeDelegation = () => {
        appendActivityAndNotification({
          type: 'appointment',
          title: `Delegation Revoked: ${target.delegateeName}`,
          detail: `${target.scopeLabel} · ${reason}`,
          actorName: actorDisplayName,
          timestamp: 'Just now',
          route: 'leadership',
        });
        pushToast('Delegation revoked immediately', target.delegateeName, 'info');
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint(
          `/api/authority/delegations/${encodeURIComponent(delegationId)}/revoke`,
          {
            churchId: activeChurch.id,
            reason,
          },
          'Failed to revoke delegation'
        ).then((res) => {
          if (!res.ok) {
            setAllDelegations((prev) => restoreUpdatedItem(prev, target));
            return;
          }
          finalizeRevokeDelegation();
        });
      } else {
        finalizeRevokeDelegation();
      }
    },
    [
      rawDelegations,
      effectivePermanentPosition,
      actorUid,
      currentDemoLeader?.id,
      recordDeniedAuthorityAction,
      pushToast,
      persistenceEnabled,
      callAuthorityEndpoint,
      activeChurch.id,
      appendActivityAndNotification,
      actorDisplayName,
    ]
  );

  const updateService = useCallback(
    (serviceId: string, updates: Partial<WeeklyService>) => {
      const currentSvc = rawServices.find((s) => s.id === serviceId);
      if (!currentSvc) return;
      const {
        monthlyLeaderId: _ignoredMonthlyLeaderId,
        monthlyLeaderUid: _ignoredMonthlyLeaderUid,
        weeklyLeaderId: _ignoredWeeklyLeaderId,
        weeklyLeaderUid: _ignoredWeeklyLeaderUid,
        guestLeaderIds: _ignoredGuestLeaderIds,
        guestLeaderUids: _ignoredGuestLeaderUids,
        appointmentStatus: _ignoredAppointmentStatus,
        id: _ignoredId,
        churchId: _ignoredChurchId,
        monthlyPlanId: _ignoredMonthlyPlanId,
        createdAt: _ignoredCreatedAt,
        createdByUid: _ignoredCreatedByUid,
        updatedAt: _ignoredUpdatedAt,
        ...nonAuthorityUpdates
      } = updates;
      if (Object.keys(nonAuthorityUpdates).length === 0) return;

      const svcSnap: WeeklyService = { ...currentSvc, ...nonAuthorityUpdates };
      setAllServices((prev) => prev.map((s) => (s.id === serviceId ? svcSnap : s)));

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<WeeklyService>(
          `/api/services/${encodeURIComponent(serviceId)}/update`,
          {
            churchId: activeChurch.id,
            ...nonAuthorityUpdates,
            ...(currentSvc.updatedAt ? { expectedUpdatedAt: currentSvc.updatedAt } : {}),
          },
          'Failed to save service update'
        ).then((res) => {
          if (!res.ok) {
            setAllServices((prev) => restoreUpdatedItem(prev, currentSvc));
            return;
          }
          if (res.data) {
            setAllServices((prev) => prev.map((s) => (s.id === serviceId ? res.data! : s)));
          }
          pushToast('Service details updated');
        });
      } else {
        pushToast('Service details updated');
      }
    },
    [
      activeChurch.id,
      actorUid,
      callAuthorityEndpoint,
      persistenceEnabled,
      pushToast,
      rawServices,
    ]
  );

  const toggleServiceChecklistItem = useCallback(
    (serviceId: string, itemId: string) => {
      const currentSvc = rawServices.find((s) => s.id === serviceId);
      if (!currentSvc) return;
      const svcSnap: WeeklyService = {
        ...currentSvc,
        checklist: currentSvc.checklist.map((item) =>
          item.id === itemId ? { ...item, completed: !item.completed } : item
        ),
      };
      setAllServices((prev) => prev.map((s) => (s.id === serviceId ? svcSnap : s)));

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<WeeklyService>(
          `/api/services/${encodeURIComponent(serviceId)}/checklist/toggle`,
          {
            churchId: activeChurch.id,
            itemId,
            ...(currentSvc.updatedAt ? { expectedUpdatedAt: currentSvc.updatedAt } : {}),
          },
          'Failed to save checklist update'
        ).then((res) => {
          if (!res.ok) {
            setAllServices((prev) => restoreUpdatedItem(prev, currentSvc));
            return;
          }
          if (res.data) {
            setAllServices((prev) => prev.map((s) => (s.id === serviceId ? res.data! : s)));
          }
        });
      }
    },
    [activeChurch.id, actorUid, callAuthorityEndpoint, persistenceEnabled, rawServices]
  );

  const addServiceChecklistItem = useCallback(
    (serviceId: string, label: string, assignedGroupId?: string) => {
      const currentSvc = rawServices.find((s) => s.id === serviceId);
      if (!currentSvc) return;
      const svcSnap: WeeklyService = {
        ...currentSvc,
        checklist: [
          ...currentSvc.checklist,
          { id: makeId('chk'), label, assignedGroupId, completed: false },
        ],
      };
      setAllServices((prev) => prev.map((s) => (s.id === serviceId ? svcSnap : s)));

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<WeeklyService>(
          `/api/services/${encodeURIComponent(serviceId)}/checklist/add`,
          {
            churchId: activeChurch.id,
            label,
            ...(assignedGroupId ? { assignedGroupId } : {}),
            ...(currentSvc.updatedAt ? { expectedUpdatedAt: currentSvc.updatedAt } : {}),
          },
          'Failed to save checklist item'
        ).then((res) => {
          if (!res.ok) {
            setAllServices((prev) => restoreUpdatedItem(prev, currentSvc));
            return;
          }
          if (res.data) {
            setAllServices((prev) => prev.map((s) => (s.id === serviceId ? res.data! : s)));
          }
          pushToast('Checklist item added');
        });
      } else {
        pushToast('Checklist item added');
      }
    },
    [
      activeChurch.id,
      actorUid,
      callAuthorityEndpoint,
      persistenceEnabled,
      pushToast,
      rawServices,
    ]
  );

  const createCalendarEvent = useCallback(
    (input: Omit<CalendarEvent, 'id' | 'churchId'>): CalendarEvent => {
      const organizer = getLeaderById(input.organizerId);
      const tempEventId = makeId('evt');
      const created: CalendarEvent = {
        ...input,
        id: tempEventId,
        churchId: activeChurch.id,
        organizerUid: input.organizerUid || organizer?.linkedUid || actorUid || '',
        status: input.status || 'Scheduled',
        createdByUid: actorUid || undefined,
      };
      setAllEvents((prev) => [...prev, created]);

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<CalendarEvent>(
          '/api/calendar-events',
          {
            id: tempEventId,
            churchId: activeChurch.id,
            title: created.title,
            type: created.type,
            date: created.date,
            startTime: created.startTime,
            endTime: created.endTime,
            venue: created.venue || '',
            organizerId: created.organizerId || '',
            relatedGroupId: created.relatedGroupId || '',
            relatedServiceId: created.relatedServiceId || '',
            description: created.description || '',
            ...(created.attendeeCount !== undefined ? { attendeeCount: created.attendeeCount } : {}),
            status: created.status,
          },
          'Failed to save calendar event'
        ).then((res) => {
          if (!res.ok) {
            setAllEvents((prev) => removeCreatedItem(prev, tempEventId));
            return;
          }
          if (res.data) {
            setAllEvents((prev) => prev.map((e) => (e.id === tempEventId ? res.data! : e)));
          }
          pushToast('Event added to calendar', (res.data || created).title);
        });
      } else {
        appendActivityAndNotification(
          {
            type: 'schedule',
            title: `Calendar Event Scheduled: ${created.title}`,
            detail: `${created.type} · ${created.date} at ${created.startTime}`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'calendar',
          },
          {
            category: 'Events',
            title: `New Event: ${created.title}`,
            message: `Scheduled for ${created.date} (${created.startTime}–${created.endTime})${created.venue ? ` at ${created.venue}` : ''}.`,
            targetRoute: 'calendar',
            targetRecordId: created.id,
          }
        );
        pushToast('Event added to calendar', created.title);
      }
      return created;
    },
    [
      activeChurch.id,
      actorDisplayName,
      actorUid,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      getLeaderById,
      persistenceEnabled,
      pushToast,
    ]
  );

  const updateCalendarEvent = useCallback(
    (eventId: string, updates: Partial<CalendarEvent>) => {
      const currentEvt = allEvents.find((e) => e.id === eventId && e.churchId === activeChurch.id);
      if (!currentEvt) return;
      const {
        id: _ignoredId,
        churchId: _ignoredChurchId,
        organizerUid: _ignoredOrganizerUid,
        createdAt: _ignoredCreatedAt,
        createdByUid: _ignoredCreatedByUid,
        updatedAt: _ignoredUpdatedAt,
        ...eventPatch
      } = updates;
      if (Object.keys(eventPatch).length === 0) return;

      const evtSnap: CalendarEvent = { ...currentEvt, ...eventPatch };
      setAllEvents((prev) => prev.map((e) => (e.id === eventId ? evtSnap : e)));

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<CalendarEvent>(
          `/api/calendar-events/${encodeURIComponent(eventId)}/update`,
          {
            churchId: activeChurch.id,
            ...eventPatch,
            ...(currentEvt.updatedAt ? { expectedUpdatedAt: currentEvt.updatedAt } : {}),
          },
          'Failed to update calendar event'
        ).then((res) => {
          if (!res.ok) {
            setAllEvents((prev) => restoreUpdatedItem(prev, currentEvt));
            return;
          }
          if (res.data) {
            setAllEvents((prev) => prev.map((e) => (e.id === eventId ? res.data! : e)));
          }
          pushToast('Calendar event updated');
        });
      } else {
        pushToast('Calendar event updated');
      }
    },
    [activeChurch.id, actorUid, allEvents, callAuthorityEndpoint, persistenceEnabled, pushToast]
  );

  const createTask = useCallback(
    (input: Omit<MinistryTask, 'id' | 'churchId' | 'createdAt' | 'history'>): MinistryTask => {
      const assignee = getLeaderById(input.assigneeId);
      const assigningLeader = getLeaderById(input.assigningLeaderId);
      const assigneeName = assignee?.fullName || 'Assignee';
      const tempTaskId = makeId('tsk');
      const created: MinistryTask = {
        ...input,
        id: tempTaskId,
        churchId: activeChurch.id,
        assigneeUid: input.assigneeUid || assignee?.linkedUid || '',
        assigningLeaderUid: input.assigningLeaderUid || assigningLeader?.linkedUid || actorUid || '',
        createdAt: new Date().toISOString().slice(0, 10),
        createdByUid: actorUid || undefined,
        history: [
          {
            id: makeId('th'),
            timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
            actorName: actorDisplayName,
            action: `Assigned task to ${assigneeName}`,
          },
        ],
      };

      setAllTasks((prev) => [created, ...prev]);

      const finalizeTaskCreateEffects = (savedTask: MinistryTask) => {
        appendActivityAndNotification(
          {
            type: 'task',
            title: `Duty Assigned: ${savedTask.title}`,
            detail: `Assigned to ${assigneeName} · Due ${savedTask.deadline}`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'tasks',
          },
          {
            category: 'Task Assignments',
            title: `New Task Assigned: ${savedTask.title}`,
            message: `Assigned to ${assigneeName} with deadline ${savedTask.deadline}.`,
            targetRoute: 'tasks',
            targetRecordId: savedTask.id,
            recipientUid: savedTask.assigneeUid || '',
          }
        );
        pushToast('Task assigned', `${savedTask.title} → ${assigneeName}`);
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<MinistryTask>(
          '/api/tasks',
          {
            id: tempTaskId,
            churchId: activeChurch.id,
            title: created.title,
            description: created.description,
            assigneeId: created.assigneeId,
            groupId: created.groupId || '',
            serviceId: created.serviceId || '',
            eventId: created.eventId || '',
            deadline: created.deadline,
            priority: created.priority,
            status: created.status,
            notes: created.notes || '',
          },
          'Failed to save task assignment'
        ).then((res) => {
          if (!res.ok) {
            setAllTasks((prev) => removeCreatedItem(prev, tempTaskId));
            return;
          }
          const saved = res.data || created;
          if (res.data) {
            setAllTasks((prev) => prev.map((t) => (t.id === tempTaskId ? res.data! : t)));
          }
          finalizeTaskCreateEffects(saved);
        });
      } else {
        finalizeTaskCreateEffects(created);
      }

      return created;
    },
    [
      activeChurch.id,
      actorDisplayName,
      actorUid,
      allTasks,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      getLeaderById,
      persistenceEnabled,
      pushToast,
    ]
  );

  const updateTaskStatus = useCallback(
    (taskId: string, status: TaskStatus, note?: string) => {
      const currentTask = allTasks.find((t) => t.id === taskId && t.churchId === activeChurch.id);
      if (!currentTask) return;
      const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const taskTitle = currentTask.title;
      const snap: MinistryTask = {
        ...currentTask,
        status,
        notes: note !== undefined ? note : currentTask.notes,
        history: [
          {
            id: makeId('th'),
            timestamp: nowStamp,
            actorName: actorDisplayName,
            action: `Updated status to ${status}`,
          },
          ...currentTask.history,
        ],
      };
      setAllTasks((prev) => prev.map((t) => (t.id === taskId ? snap : t)));

      const finalizeStatusEffects = () => {
        if (status === TaskStatus.Completed) {
          appendActivityAndNotification(
            {
              type: 'completion',
              title: `Task Completed: ${taskTitle}`,
              detail: `Marked complete by ${actorDisplayName}.`,
              actorName: actorDisplayName,
              timestamp: 'Just now',
              route: 'tasks',
            },
            {
              category: 'Completed Duties',
              title: `Task Completed: ${taskTitle}`,
              message: `${actorDisplayName} marked this duty as completed.`,
              targetRoute: 'tasks',
              targetRecordId: taskId,
            }
          );
        }
        pushToast('Task status updated', `${taskTitle} → ${status}`);
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<MinistryTask>(
          `/api/tasks/${encodeURIComponent(taskId)}/progress`,
          {
            churchId: activeChurch.id,
            action: 'status',
            status,
            ...(note !== undefined ? { notes: note } : {}),
            ...(currentTask.updatedAt ? { expectedUpdatedAt: currentTask.updatedAt } : {}),
          },
          'Failed to update task status'
        ).then((res) => {
          if (!res.ok) {
            setAllTasks((prev) => restoreUpdatedItem(prev, currentTask));
            return;
          }
          if (res.data) {
            setAllTasks((prev) => prev.map((t) => (t.id === taskId ? res.data! : t)));
          }
          finalizeStatusEffects();
        });
      } else {
        finalizeStatusEffects();
      }
    },
    [
      activeChurch.id,
      actorDisplayName,
      actorUid,
      allTasks,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      persistenceEnabled,
      pushToast,
    ]
  );

  const acknowledgeTask = useCallback(
    (taskId: string) => {
      const currentTask = allTasks.find((t) => t.id === taskId && t.churchId === activeChurch.id);
      if (!currentTask) return;
      const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const taskTitle = currentTask.title;
      const snap: MinistryTask = {
        ...currentTask,
        status:
          currentTask.status === TaskStatus.AcknowledgementPending
            ? TaskStatus.InProgress
            : currentTask.status,
        acknowledgedAt: nowStamp,
        history: [
          {
            id: makeId('th'),
            timestamp: nowStamp,
            actorName: actorDisplayName,
            action: 'Acknowledged assignment receipt',
          },
          ...currentTask.history,
        ],
      };
      setAllTasks((prev) => prev.map((t) => (t.id === taskId ? snap : t)));

      const finalizeAckEffects = () => {
        appendActivityAndNotification(
          {
            type: 'task',
            title: `Task Acknowledged: ${taskTitle}`,
            detail: `${actorDisplayName} acknowledged receipt and moved duty to In Progress.`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'tasks',
          },
          {
            category: 'Acknowledgements',
            title: 'Assignment Acknowledged',
            message: `${actorDisplayName} acknowledged "${taskTitle}".`,
            targetRoute: 'tasks',
            targetRecordId: taskId,
          }
        );
        pushToast('Assignment acknowledged', taskTitle);
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<MinistryTask>(
          `/api/tasks/${encodeURIComponent(taskId)}/progress`,
          {
            churchId: activeChurch.id,
            action: 'acknowledge',
            ...(currentTask.updatedAt ? { expectedUpdatedAt: currentTask.updatedAt } : {}),
          },
          'Failed to save task acknowledgement'
        ).then((res) => {
          if (!res.ok) {
            setAllTasks((prev) => restoreUpdatedItem(prev, currentTask));
            return;
          }
          if (res.data) {
            setAllTasks((prev) => prev.map((t) => (t.id === taskId ? res.data! : t)));
          }
          finalizeAckEffects();
        });
      } else {
        finalizeAckEffects();
      }
    },
    [
      activeChurch.id,
      actorDisplayName,
      actorUid,
      allTasks,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      persistenceEnabled,
      pushToast,
    ]
  );

  const updateTask = useCallback(
    (taskId: string, updates: Partial<MinistryTask>) => {
      const currentTask = allTasks.find((t) => t.id === taskId && t.churchId === activeChurch.id);
      if (!currentTask) return;
      const updateKeys = Object.keys(updates);
      const isProgressNoteOnly = updateKeys.length > 0 && updateKeys.every((k) => k === 'notes');
      if (isGuestUser && !isProgressNoteOnly) {
        const msg = 'Guest Leaders can only update status and progress notes on assigned tasks.';
        recordDeniedAuthorityAction('tasks', taskId, msg);
        pushToast('Permission denied', msg, 'warning');
        return;
      }

      if (persistenceEnabled && actorUid && isProgressNoteOnly) {
        const snap: MinistryTask = { ...currentTask, notes: updates.notes ?? '' };
        setAllTasks((prev) => prev.map((t) => (t.id === taskId ? snap : t)));
        void callAuthorityEndpoint<MinistryTask>(
          `/api/tasks/${encodeURIComponent(taskId)}/progress`,
          {
            churchId: activeChurch.id,
            action: 'note',
            notes: updates.notes ?? '',
            ...(currentTask.updatedAt ? { expectedUpdatedAt: currentTask.updatedAt } : {}),
          },
          'Failed to update task'
        ).then((res) => {
          if (!res.ok) {
            setAllTasks((prev) => restoreUpdatedItem(prev, currentTask));
            return;
          }
          if (res.data) {
            setAllTasks((prev) => prev.map((t) => (t.id === taskId ? res.data! : t)));
          }
          pushToast('Task updated');
        });
        return;
      }

      const {
        id: _ignoredId,
        churchId: _ignoredChurchId,
        createdAt: _ignoredCreatedAt,
        createdByUid: _ignoredCreatedByUid,
        updatedAt: _ignoredUpdatedAt,
        assigneeUid: _ignoredAssigneeUid,
        assigningLeaderId: _ignoredAssigningLeaderId,
        assigningLeaderUid: _ignoredAssigningLeaderUid,
        history: _ignoredHistory,
        acknowledgedAt: _ignoredAcknowledgedAt,
        ...taskPatch
      } = updates;

      if (persistenceEnabled && actorUid) {
        if (Object.keys(taskPatch).length === 0) return;
        const snap: MinistryTask = { ...currentTask, ...taskPatch };
        setAllTasks((prev) => prev.map((t) => (t.id === taskId ? snap : t)));
        void callAuthorityEndpoint<MinistryTask>(
          `/api/tasks/${encodeURIComponent(taskId)}/update`,
          {
            churchId: activeChurch.id,
            ...taskPatch,
            ...(currentTask.updatedAt ? { expectedUpdatedAt: currentTask.updatedAt } : {}),
          },
          'Failed to update task'
        ).then((res) => {
          if (!res.ok) {
            setAllTasks((prev) => restoreUpdatedItem(prev, currentTask));
            return;
          }
          if (res.data) {
            setAllTasks((prev) => prev.map((t) => (t.id === taskId ? res.data! : t)));
          }
          pushToast('Task updated');
        });
      } else {
        const snap: MinistryTask = { ...currentTask, ...updates };
        setAllTasks((prev) => prev.map((t) => (t.id === taskId ? snap : t)));
        pushToast('Task updated');
      }
    },
    [
      activeChurch.id,
      actorUid,
      allTasks,
      callAuthorityEndpoint,
      isGuestUser,
      persistenceEnabled,
      pushToast,
      recordDeniedAuthorityAction,
    ]
  );

  const deleteTask = useCallback(
    async (taskId: string, reason = ''): Promise<boolean> => {
      const currentTask = allTasks.find((t) => t.id === taskId && t.churchId === activeChurch.id);
      if (!currentTask) return false;
      if (isGuestUser) {
        const msg = 'Guest Leaders are not permitted to delete ministry tasks.';
        recordDeniedAuthorityAction('tasks', taskId, msg);
        pushToast('Permission denied', msg, 'warning');
        return false;
      }

      if (!persistenceEnabled || !actorUid) {
        const msg = 'Authentication session is required before deleting a task.';
        setWorkspaceDataError(msg);
        pushToast('Failed to delete task', msg, 'warning');
        return false;
      }

      const previousIndex = allTasks.findIndex((t) => t.id === taskId);
      setAllTasks((prev) => prev.filter((t) => t.id !== taskId));

      const res = await callAuthorityEndpoint<{ taskId: string; deleted: true }>(
        `/api/tasks/${encodeURIComponent(taskId)}/delete`,
        {
          churchId: activeChurch.id,
          ...(reason.trim() ? { reason: reason.trim().slice(0, 200) } : {}),
          ...(currentTask.updatedAt ? { expectedUpdatedAt: currentTask.updatedAt } : {}),
        },
        'Failed to delete task'
      );

      if (!res.ok) {
        setAllTasks((prev) => restoreDeletedItem(prev, currentTask, previousIndex));
        return false;
      }

      pushToast('Task removed', currentTask.title);
      return true;
    },
    [
      activeChurch.id,
      actorUid,
      allTasks,
      callAuthorityEndpoint,
      isGuestUser,
      persistenceEnabled,
      pushToast,
      recordDeniedAuthorityAction,
    ]
  );

  const markNotificationRead = useCallback(
    (notificationId: string) => {
      const targetNotif = allNotifications.find(
        (n) => n.id === notificationId && n.churchId === activeChurch.id
      );
      if (!targetNotif || targetNotif.isRead) return;
      setAllNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, isRead: true, status: 'Read' } : n))
      );
      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint(
          '/api/notifications/mark-read',
          {
            churchId: activeChurch.id,
            notificationIds: [notificationId],
          },
          'Failed to mark notification read'
        ).then((res) => {
          if (!res.ok) {
            setAllNotifications((prev) => restoreUpdatedItem(prev, targetNotif));
          }
        });
      }
    },
    [activeChurch.id, actorUid, allNotifications, callAuthorityEndpoint, persistenceEnabled]
  );

  const markAllNotificationsRead = useCallback(() => {
    const unreadNotifications = notifications.filter((n) => !n.isRead);
    if (unreadNotifications.length === 0) {
      pushToast('All notifications marked as read');
      return;
    }
    const unreadIds = unreadNotifications.map((n) => n.id);
    const unreadIdSet = new Set(unreadIds);
    const previousById = new Map(unreadNotifications.map((n) => [n.id, n]));
    const targetChurchId = activeChurch.id;

    setAllNotifications((prev) =>
      prev.map((n) =>
        n.churchId === targetChurchId && unreadIdSet.has(n.id)
          ? { ...n, isRead: true, status: 'Read' }
          : n
      )
    );
    if (persistenceEnabled && actorUid) {
      const chunks = chunkItems(unreadIds, 100);
      void (async () => {
        const failedIds: string[] = [];
        let succeededCount = 0;
        for (const chunk of chunks) {
          const res = await callAuthorityEndpoint(
            '/api/notifications/mark-read',
            {
              churchId: targetChurchId,
              notificationIds: chunk,
            },
            'Failed to mark notifications read'
          );
          if (!res.ok) {
            failedIds.push(...chunk);
          } else {
            succeededCount += chunk.length;
          }
        }
        if (failedIds.length > 0) {
          setAllNotifications((prev) => rollbackIdsBySnapshot(prev, previousById, failedIds));
          if (succeededCount > 0) {
            pushToast(
              'Some notifications could not be marked read',
              `Marked ${succeededCount} as read; ${failedIds.length} remain unread.`,
              'warning'
            );
          }
          return;
        }
        pushToast('All notifications marked as read');
      })();
      return;
    }
    pushToast('All notifications marked as read');
  }, [
    activeChurch.id,
    actorUid,
    callAuthorityEndpoint,
    notifications,
    persistenceEnabled,
    pushToast,
  ]);

  const createAnnouncement = useCallback(
    (input: Omit<Announcement, 'id' | 'churchId' | 'createdAt'>): Announcement | null => {
      const audienceCheck = canPublishAnnouncementAudience({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        audience: input.audience,
        targetGroupIds: input.targetGroupIds,
        groups,
        delegations: rawDelegations,
      });

      if (!audienceCheck.allowed) {
        const msg =
          audienceCheck.reason ||
          'You do not have authority to publish announcements to that audience.';
        recordDeniedAuthorityAction('announcements', activeChurch.id, msg);
        pushToast('Permission denied', msg, 'warning');
        return null;
      }

      const author = getLeaderById(input.authorId);
      const targetLeaderUids = Array.from(
        new Set([
          ...(input.targetLeaderUids || []),
          ...(input.targetLeaderIds || [])
            .map((id) => getLeaderById(id)?.linkedUid)
            .filter((uid): uid is string => Boolean(uid)),
        ])
      );
      const tempAnnId = makeId('ann');
      const created: Announcement = {
        ...input,
        id: tempAnnId,
        churchId: activeChurch.id,
        authorUid: input.authorUid || author?.linkedUid || actorUid || '',
        ...(targetLeaderUids.length > 0 ? { targetLeaderUids } : {}),
        createdAt: new Date().toISOString().slice(0, 10),
        createdByUid: actorUid || undefined,
      };
      setAllAnnouncements((prev) => [created, ...prev]);

      const finalizeAnnCreateEffects = (savedAnn: Announcement) => {
        appendActivityAndNotification(
          {
            type: 'announcement',
            title: `${savedAnn.status === 'Published' ? 'Announcement Published' : 'Announcement Scheduled'}: ${savedAnn.title}`,
            detail: `Audience: ${savedAnn.audience}`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'announcements',
          },
          savedAnn.status === 'Published'
            ? {
                category: 'Announcements',
                title: savedAnn.title,
                message: `Published to ${savedAnn.audience}.`,
                targetRoute: 'announcements',
                targetRecordId: savedAnn.id,
              }
            : undefined
        );
        pushToast(
          savedAnn.status === 'Published' ? 'Announcement published' : 'Announcement scheduled',
          savedAnn.title
        );
      };

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<Announcement>(
          '/api/announcements',
          {
            churchId: activeChurch.id,
            title: created.title,
            body: created.body,
            audience: created.audience,
            targetGroupIds: created.targetGroupIds || [],
            targetLeaderIds: created.targetLeaderIds || [],
            status: created.status,
            publishDate: created.publishDate,
            expirationDate: created.expirationDate || '',
            isPinned: created.isPinned,
          },
          'Failed to save announcement'
        ).then((res) => {
          if (!res.ok) {
            setAllAnnouncements((prev) => removeCreatedItem(prev, tempAnnId));
            return;
          }
          const saved = res.data || created;
          if (res.data) {
            setAllAnnouncements((prev) =>
              prev.map((a) => (a.id === tempAnnId ? res.data! : a))
            );
          }
          finalizeAnnCreateEffects(saved);
        });
      } else {
        finalizeAnnCreateEffects(created);
      }

      return created;
    },
    [
      activeChurch.id,
      actorDisplayName,
      actorUid,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      currentDemoLeader?.id,
      effectivePermanentPosition,
      getLeaderById,
      groups,
      persistenceEnabled,
      pushToast,
      rawDelegations,
      recordDeniedAuthorityAction,
    ]
  );

  const toggleAnnouncementPin = useCallback(
    (announcementId: string) => {
      const currentAnn = allAnnouncements.find(
        (a) => a.id === announcementId && a.churchId === activeChurch.id
      );
      if (!currentAnn) return;

      const permitted = canEditAnnouncementInScope({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        announcement: currentAnn,
        delegations: rawDelegations,
      });

      if (!permitted) {
        const msg = 'You do not have authority to pin or edit this announcement.';
        recordDeniedAuthorityAction('announcements', announcementId, msg);
        pushToast('Permission denied', msg, 'warning');
        return;
      }

      const snap: Announcement = { ...currentAnn, isPinned: !currentAnn.isPinned };
      setAllAnnouncements((prev) => prev.map((a) => (a.id === announcementId ? snap : a)));

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint(
          `/api/announcements/${encodeURIComponent(announcementId)}/pin`,
          {
            churchId: activeChurch.id,
            isPinned: snap.isPinned,
          },
          'Failed to update announcement pin'
        ).then((res) => {
          if (!res.ok) {
            setAllAnnouncements((prev) => restoreUpdatedItem(prev, currentAnn));
          }
        });
      }
    },
    [
      activeChurch.id,
      actorUid,
      allAnnouncements,
      callAuthorityEndpoint,
      currentDemoLeader?.id,
      effectivePermanentPosition,
      persistenceEnabled,
      pushToast,
      rawDelegations,
      recordDeniedAuthorityAction,
    ]
  );

  const createMeeting = useCallback(
    (input: Omit<Meeting, 'id' | 'churchId'>): Meeting => {
      const organizer = getLeaderById(input.organizerId);
      const tempMeetingId = makeId('mtg');
      const created: Meeting = {
        ...input,
        id: tempMeetingId,
        churchId: activeChurch.id,
        organizerUid: input.organizerUid || organizer?.linkedUid || actorUid || '',
        createdByUid: actorUid || undefined,
      };
      const tempEvtId = makeId('evt');
      const calEvt: CalendarEvent = {
        id: tempEvtId,
        churchId: activeChurch.id,
        title: created.title,
        type: 'Meeting',
        date: created.date,
        startTime: created.startTime,
        endTime: created.endTime,
        venue: created.venue,
        organizerId: created.organizerId,
        organizerUid: created.organizerUid,
        relatedMeetingId: created.id,
        description: created.description,
        attendeeCount: created.participantIds.length,
        status: 'Scheduled',
      };

      setAllMeetings((prev) => [created, ...prev]);
      setAllEvents((prev) => [...prev, calEvt]);

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<{
          meeting: Meeting;
          calendarEvent: CalendarEvent;
        }>(
          '/api/meetings',
          {
            id: tempMeetingId,
            churchId: activeChurch.id,
            title: created.title,
            description: created.description || '',
            date: created.date,
            startTime: created.startTime,
            endTime: created.endTime,
            venue: created.venue || '',
            organizerId: created.organizerId || '',
            participantIds: created.participantIds || [],
            agenda: created.agenda || [],
            minutes: created.minutes || '',
            actionItems: created.actionItems || [],
            status: created.status || 'Scheduled',
          },
          'Failed to save meeting'
        ).then((res) => {
          if (!res.ok) {
            setAllMeetings((prev) => removeCreatedItem(prev, tempMeetingId));
            setAllEvents((prev) => removeCreatedItem(prev, tempEvtId));
            return;
          }
          if (res.data?.meeting) {
            setAllMeetings((prev) =>
              prev.map((m) => (m.id === tempMeetingId ? res.data!.meeting : m))
            );
          }
          if (res.data?.calendarEvent) {
            setAllEvents((prev) =>
              prev.map((e) => (e.id === tempEvtId ? res.data!.calendarEvent : e))
            );
          }
          pushToast('Meeting created and added to calendar', (res.data?.meeting || created).title);
        });
      } else {
        appendActivityAndNotification(
          {
            type: 'meeting',
            title: `Meeting Scheduled: ${created.title}`,
            detail: `${created.date} · ${created.startTime}${created.venue ? ` at ${created.venue}` : ''}`,
            actorName: actorDisplayName,
            timestamp: 'Just now',
            route: 'meetings',
          },
          {
            category: 'Events',
            title: `Meeting Invitation: ${created.title}`,
            message: `Scheduled for ${created.date} at ${created.startTime}.`,
            targetRoute: 'meetings',
            targetRecordId: created.id,
          }
        );
        pushToast('Meeting created and added to calendar', created.title);
      }
      return created;
    },
    [
      activeChurch.id,
      actorDisplayName,
      actorUid,
      appendActivityAndNotification,
      callAuthorityEndpoint,
      getLeaderById,
      persistenceEnabled,
      pushToast,
    ]
  );

  const updateMeeting = useCallback(
    (meetingId: string, updates: Partial<Meeting>) => {
      const currentMeeting = allMeetings.find(
        (m) => m.id === meetingId && m.churchId === activeChurch.id
      );
      if (!currentMeeting) return;
      const {
        id: _ignoredId,
        churchId: _ignoredChurchId,
        organizerUid: _ignoredOrganizerUid,
        createdAt: _ignoredCreatedAt,
        createdByUid: _ignoredCreatedByUid,
        updatedAt: _ignoredUpdatedAt,
        ...meetingPatch
      } = updates;
      if (Object.keys(meetingPatch).length === 0) return;

      const snap: Meeting = { ...currentMeeting, ...meetingPatch };
      setAllMeetings((prev) => prev.map((m) => (m.id === meetingId ? snap : m)));

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<Meeting>(
          `/api/meetings/${encodeURIComponent(meetingId)}/update`,
          {
            churchId: activeChurch.id,
            ...meetingPatch,
            ...(currentMeeting.updatedAt ? { expectedUpdatedAt: currentMeeting.updatedAt } : {}),
          },
          'Failed to update meeting'
        ).then((res) => {
          if (!res.ok) {
            setAllMeetings((prev) => restoreUpdatedItem(prev, currentMeeting));
            return;
          }
          if (res.data) {
            setAllMeetings((prev) => prev.map((m) => (m.id === meetingId ? res.data! : m)));
          }
          pushToast('Meeting updated');
        });
      } else {
        pushToast('Meeting updated');
      }
    },
    [activeChurch.id, actorUid, allMeetings, callAuthorityEndpoint, persistenceEnabled, pushToast]
  );

  const saveOperationalReportSnapshot = useCallback(
    (title: string, periodLabel: string): OperationalReportRecord | null => {
      if (!capabilities.canViewReports) {
        pushToast('Permission denied', 'Operational reports require senior leadership access.', 'warning');
        return null;
      }

      const totalChecklist = services.reduce((acc, s) => acc + s.checklist.length, 0);
      const doneChecklist = services.reduce(
        (acc, s) => acc + s.checklist.filter((c) => c.completed).length,
        0
      );

      const tempReportId = makeId('rpt');
      const snapshot: OperationalReportRecord = {
        id: tempReportId,
        churchId: activeChurch.id,
        title: title.trim() || `${activeChurch.shortName} Operational Snapshot`,
        periodLabel: periodLabel.trim() || new Date().toISOString().slice(0, 7),
        status: 'Generated',
        summaryMetrics: {
          totalLeaders: leaders.length,
          activeGroups: groups.length,
          totalServices: services.length,
          servicesWithWeeklyLead: services.filter((s) => Boolean(s.weeklyLeaderId)).length,
          serviceReadinessPct:
            totalChecklist > 0 ? Math.round((doneChecklist / totalChecklist) * 100) : 0,
          totalTasks: tasks.length,
          completedTasks: tasks.filter((t) => t.status === TaskStatus.Completed).length,
          overdueTasks: tasks.filter((t) => t.status === TaskStatus.Overdue).length,
          ackPendingTasks: tasks.filter((t) => t.status === TaskStatus.AcknowledgementPending).length,
          upcomingEvents: calendarEvents.length,
          meetingsCount: meetings.length,
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdByUid: actorUid || 'leader',
      };

      setAllReports((prev) => [snapshot, ...prev]);

      if (persistenceEnabled && actorUid) {
        void callAuthorityEndpoint<OperationalReportRecord>(
          '/api/reports',
          {
            churchId: activeChurch.id,
            title: snapshot.title,
            periodLabel: snapshot.periodLabel,
          },
          'Failed to save operational report'
        ).then((res) => {
          if (!res.ok) {
            setAllReports((prev) => removeCreatedItem(prev, tempReportId));
            return;
          }
          if (res.data) {
            setAllReports((prev) => prev.map((r) => (r.id === tempReportId ? res.data! : r)));
          }
          pushToast('Operational report saved', (res.data || snapshot).title);
        });
      } else {
        pushToast('Operational report saved', snapshot.title);
      }
      return snapshot;
    },
    [
      capabilities.canViewReports,
      services,
      activeChurch.id,
      activeChurch.shortName,
      leaders.length,
      groups.length,
      tasks,
      calendarEvents.length,
      meetings.length,
      actorUid,
      allReports,
      persistenceEnabled,
      callAuthorityEndpoint,
      pushToast,
    ]
  );

  const loadMoreReports = useCallback(async () => {
    if (!persistenceEnabled || !actorUid || isGuestUser || isLoadingMoreReports) return;
    if (!activeChurchId || !hasMoreReports) return;

    const targetChurchId = activeChurchId;
    const reqEpoch = paginationEpochRef.current;
    const isStale = () =>
      paginationEpochRef.current !== reqEpoch || activeChurchIdRef.current !== targetChurchId;

    setIsLoadingMoreReports(true);
    try {
      let cursor = reportCursorRef.current;
      let page = await firestoreReportRepository.listByChurch(targetChurchId, {
        pageSize: DEFAULT_PAGE_SIZE,
        cursor,
      });
      if (isStale()) return;

      if (cursor === null) {
        // Seed cursor at the end of the live first page and immediately fetch the next page
        // while deduplicating by ID so zero records are skipped or duplicated.
        setExtraReports((prev) => appendUniquePage(prev, page.items).items);
        cursor = page.nextCursor;
        if (page.hasMore && cursor) {
          page = await firestoreReportRepository.listByChurch(targetChurchId, {
            pageSize: DEFAULT_PAGE_SIZE,
            cursor,
          });
          if (isStale()) return;
        } else {
          reportCursorRef.current = cursor;
          setHasMoreReports(false);
          return;
        }
      }

      reportCursorRef.current = page.nextCursor;
      setHasMoreReports(page.hasMore && Boolean(page.nextCursor));
      setExtraReports((prev) => appendUniquePage(prev, page.items).items);
    } catch (err) {
      if (isStale()) return;
      const parsed = formatSyncError(err);
      pushToast('Could not load older reports', parsed.message, parsed.isOfflineError ? 'info' : 'warning');
    } finally {
      if (!isStale()) {
        setIsLoadingMoreReports(false);
      }
    }
  }, [activeChurchId, actorUid, hasMoreReports, isGuestUser, isLoadingMoreReports, persistenceEnabled, pushToast]);

  const loadMoreAuditLogs = useCallback(async () => {
    if (!persistenceEnabled || !actorUid || isGuestUser || isLoadingMoreAuditLogs) return;
    if (!activeChurchId || !hasMoreAuditLogs) return;
    if (currentPermanentPosition !== PermanentPosition.ChurchOverseer) return;

    const targetChurchId = activeChurchId;
    const reqEpoch = paginationEpochRef.current;
    const isStale = () =>
      paginationEpochRef.current !== reqEpoch || activeChurchIdRef.current !== targetChurchId;

    setIsLoadingMoreAuditLogs(true);
    try {
      let cursor = auditLogCursorRef.current;
      let page = await firestoreAuditLogRepository.listByChurch(targetChurchId, {
        pageSize: DEFAULT_PAGE_SIZE,
        cursor,
      });
      if (isStale()) return;

      if (cursor === null) {
        setExtraAuditLogs((prev) => appendUniquePage(prev, page.items).items);
        cursor = page.nextCursor;
        if (page.hasMore && cursor) {
          page = await firestoreAuditLogRepository.listByChurch(targetChurchId, {
            pageSize: DEFAULT_PAGE_SIZE,
            cursor,
          });
          if (isStale()) return;
        } else {
          auditLogCursorRef.current = cursor;
          setHasMoreAuditLogs(false);
          return;
        }
      }

      auditLogCursorRef.current = page.nextCursor;
      setHasMoreAuditLogs(page.hasMore && Boolean(page.nextCursor));
      setExtraAuditLogs((prev) => appendUniquePage(prev, page.items).items);
    } catch (err) {
      if (isStale()) return;
      const parsed = formatSyncError(err);
      pushToast('Could not load older audit entries', parsed.message, parsed.isOfflineError ? 'info' : 'warning');
    } finally {
      if (!isStale()) {
        setIsLoadingMoreAuditLogs(false);
      }
    }
  }, [
    activeChurchId,
    actorUid,
    currentPermanentPosition,
    hasMoreAuditLogs,
    isGuestUser,
    isLoadingMoreAuditLogs,
    persistenceEnabled,
    pushToast,
  ]);

  const value: ShepherdDeskContextValue = {
    activeRoute,
    navigate,
    selectedRecordId,
    clearSelectedRecord,
    theme,
    toggleTheme,
    demoRole,
    setDemoRole,
    capabilities,
    currentDemoLeader,
    effectivePermanentPosition,
    isGuestUser,
    actorUid,
    userEmail: userProfile?.email || '',
    isLoadingWorkspaceData,
    workspaceDataError,
    isOffline,
    clearWorkspaceDataError,
    workspaces,
    activeChurch,
    switchChurch,
    updateChurchProfile,
    updateChurchSettings,
    leaders,
    groups,
    monthlyPlans,
    appointments,
    delegations,
    services,
    calendarEvents,
    tasks,
    notifications,
    announcements,
    meetings,
    activityFeed,
    reports,
    auditLogs,
    hasMoreReports,
    isLoadingMoreReports,
    loadMoreReports,
    hasMoreAuditLogs,
    isLoadingMoreAuditLogs,
    loadMoreAuditLogs,
    getLeaderById,
    getGroupById,
    addLeader,
    updateLeader,
    updateLeaderPermanentPosition,
    createGroup,
    updateGroup,
    addGroupActivity,
    ensureMonthlyPlan,
    appointMonthlyLeader,
    revokeMonthlyPlanDelegation,
    publishMonthlyPlan,
    createWeeklyService,
    appointWeeklyLeader,
    appointGuestLeader,
    revokeServiceAppointment,
    cancelOrRevokeAppointment,
    updateService,
    toggleServiceChecklistItem,
    addServiceChecklistItem,
    createDelegation,
    revokeDelegation,
    recordDeniedAuthorityAction,
    createCalendarEvent,
    updateCalendarEvent,
    createTask,
    updateTaskStatus,
    acknowledgeTask,
    updateTask,
    deleteTask,
    markNotificationRead,
    markAllNotificationsRead,
    createAnnouncement,
    toggleAnnouncementPin,
    createMeeting,
    updateMeeting,
    saveOperationalReportSnapshot,
    toasts,
    pushToast,
    dismissToast,
  };

  return <ShepherdDeskContext.Provider value={value}>{children}</ShepherdDeskContext.Provider>;
};

export function useShepherdDesk() {
  const ctx = useContext(ShepherdDeskContext);
  if (!ctx) {
    throw new Error('useShepherdDesk must be used within ShepherdDeskProvider');
  }
  return ctx;
}
