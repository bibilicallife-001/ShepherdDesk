import {
  Announcement,
  AnnouncementAudience,
  AppRoute,
  CalendarEvent,
  ChurchGroup,
  DelegatedAuthority,
  DelegationRecord,
  DelegationScopeType,
  DelegationStatus,
  DemoRole,
  LeadershipAppointment,
  Meeting,
  MinistryTask,
  MonthlyServicePlan,
  PermanentPosition,
  TemporaryAppointmentType,
  WeeklyService,
  getPermanentPositionTierLevel,
} from '../types/domain';
import { isDelegationCurrentlyActive } from './validation';

export interface RoleCapabilities {
  canAppointMonthlyLeader: boolean;
  canAppointWeeklyLeader: boolean;
  canPublishMonthlyPlan: boolean;
  canAccessMonthlyWorkspace: boolean;
  canCreateLeader: boolean;
  canManageGroups: boolean;
  canAssignTasks: boolean;
  canCreateEvents: boolean;
  canPublishAnnouncements: boolean;
  canManageMeetings: boolean;
  canViewReports: boolean;
  canEditChurchSettings: boolean;
  canRevokeDelegations: boolean;
  visibleNavRoutes: AppRoute[];
  roleSummary: string;
}

const ALL_ROUTES: AppRoute[] = [
  'dashboard',
  'leadership',
  'monthly-planning',
  'monthly-workspace',
  'services',
  'groups',
  'calendar',
  'tasks',
  'announcements',
  'meetings',
  'reports',
  'notifications',
  'settings',
];

export function getRoleCapabilities(role: DemoRole): RoleCapabilities {
  switch (role) {
    case DemoRole.ChurchOverseer:
      return {
        canAppointMonthlyLeader: true,
        canAppointWeeklyLeader: true,
        canPublishMonthlyPlan: true,
        canAccessMonthlyWorkspace: true,
        canCreateLeader: true,
        canManageGroups: true,
        canAssignTasks: true,
        canCreateEvents: true,
        canPublishAnnouncements: true,
        canManageMeetings: true,
        canViewReports: true,
        canEditChurchSettings: true,
        canRevokeDelegations: true,
        visibleNavRoutes: ALL_ROUTES,
        roleSummary:
          'Highest operational authority across leadership appointments, delegation, plan publication, and workspace settings.',
      };
    case DemoRole.AssistantPastor:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false,
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: true,
        canCreateLeader: true,
        canManageGroups: true,
        canAssignTasks: true,
        canCreateEvents: true,
        canPublishAnnouncements: true,
        canManageMeetings: true,
        canViewReports: true,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: ALL_ROUTES,
        roleSummary:
          'Executive ministry coordination, leader onboarding, groups, task delegation, and operational reporting.',
      };
    case DemoRole.Minister:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false,
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: true,
        canCreateLeader: false,
        canManageGroups: true,
        canAssignTasks: true,
        canCreateEvents: true,
        canPublishAnnouncements: true,
        canManageMeetings: true,
        canViewReports: true,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: ALL_ROUTES,
        roleSummary:
          'Ministry supervision, group coordination, events, and delegated service assignments.',
      };
    case DemoRole.MonthlyLeader:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false, // Requires explicit delegation on the assigned MonthlyServicePlan
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: true,
        canCreateLeader: false,
        canManageGroups: false,
        canAssignTasks: true,
        canCreateEvents: true,
        canPublishAnnouncements: true,
        canManageMeetings: true,
        canViewReports: true,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: [
          'dashboard',
          'monthly-workspace',
          'monthly-planning',
          'services',
          'tasks',
          'calendar',
          'groups',
          'announcements',
          'meetings',
          'notifications',
          'leadership',
          'reports',
          'settings',
        ],
        roleSummary:
          'Coordinating assigned monthly plan, weekly service preparation, and delegated team duties.',
      };
    case DemoRole.WeeklyLeader:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false,
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: false,
        canCreateLeader: false,
        canManageGroups: false,
        canAssignTasks: true,
        canCreateEvents: false,
        canPublishAnnouncements: false,
        canManageMeetings: false,
        canViewReports: false,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: [
          'dashboard',
          'services',
          'tasks',
          'calendar',
          'groups',
          'announcements',
          'meetings',
          'notifications',
          'leadership',
          'settings',
        ],
        roleSummary:
          'Leading assigned weekly service execution, checklist readiness, and service team coordination.',
      };
    case DemoRole.GroupLeader:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false,
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: false,
        canCreateLeader: false,
        canManageGroups: true,
        canAssignTasks: true,
        canCreateEvents: true,
        canPublishAnnouncements: true,
        canManageMeetings: true,
        canViewReports: false,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: [
          'dashboard',
          'groups',
          'tasks',
          'services',
          'calendar',
          'announcements',
          'meetings',
          'notifications',
          'leadership',
          'settings',
        ],
        roleSummary:
          'Directing assigned ministry group roster, rehearsals, group activities, and team duties.',
      };
    case DemoRole.TeamLeader:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false,
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: false,
        canCreateLeader: false,
        canManageGroups: false,
        canAssignTasks: true,
        canCreateEvents: false,
        canPublishAnnouncements: false,
        canManageMeetings: false,
        canViewReports: false,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: [
          'dashboard',
          'tasks',
          'services',
          'groups',
          'calendar',
          'announcements',
          'notifications',
          'settings',
        ],
        roleSummary:
          'Supervising service unit shifts, checklist tasks, and team member acknowledgements.',
      };
    case DemoRole.TeamMember:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false,
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: false,
        canCreateLeader: false,
        canManageGroups: false,
        canAssignTasks: false,
        canCreateEvents: false,
        canPublishAnnouncements: false,
        canManageMeetings: false,
        canViewReports: false,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: [
          'dashboard',
          'tasks',
          'services',
          'calendar',
          'groups',
          'announcements',
          'notifications',
          'settings',
        ],
        roleSummary:
          'Viewing assigned service rosters, acknowledging duties, and tracking personal ministry schedule.',
      };
    case DemoRole.GuestLeader:
      return {
        canAppointMonthlyLeader: false,
        canAppointWeeklyLeader: false,
        canPublishMonthlyPlan: false,
        canAccessMonthlyWorkspace: false,
        canCreateLeader: false,
        canManageGroups: false,
        canAssignTasks: false,
        canCreateEvents: false,
        canPublishAnnouncements: false,
        canManageMeetings: false,
        canViewReports: false,
        canEditChurchSettings: false,
        canRevokeDelegations: false,
        visibleNavRoutes: [
          'dashboard',
          'services',
          'calendar',
          'tasks',
          'announcements',
          'notifications',
          'settings',
        ],
        roleSummary:
          'Temporary guest engagement access scoped strictly to assigned services and briefings.',
      };
  }
}

export function isAppointmentCurrentlyActive(
  appointment: LeadershipAppointment,
  todayIso: string = new Date().toISOString().slice(0, 10)
): boolean {
  if (appointment.status !== 'Active') return false;
  if (appointment.validFrom && appointment.validFrom > todayIso) return false;
  if (appointment.validUntil && appointment.validUntil < todayIso) return false;
  return true;
}

export function getActiveAppointmentsForUser(
  appointments: LeadershipAppointment[],
  uid?: string,
  leaderId?: string,
  todayIso?: string
): LeadershipAppointment[] {
  if (!uid && !leaderId) return [];
  return appointments.filter((appt) => {
    if (!isAppointmentCurrentlyActive(appt, todayIso)) return false;
    return (
      (Boolean(uid) && appt.targetUid === uid) ||
      (Boolean(leaderId) && appt.targetLeaderId === leaderId)
    );
  });
}

export function getEffectiveDelegationStatus(
  delegation: DelegationRecord,
  todayIso: string = new Date().toISOString().slice(0, 10)
): DelegationStatus {
  if (delegation.status === 'Revoked') return 'Revoked';
  if (delegation.expiryDate && delegation.expiryDate < todayIso) return 'Expired';
  if (delegation.status === 'Expired') return 'Expired';
  return 'Active';
}

export function getActiveDelegationsForUser(
  delegations: DelegationRecord[] = [],
  uid?: string,
  leaderId?: string,
  todayIso: string = new Date().toISOString().slice(0, 10)
): DelegationRecord[] {
  if (!uid && !leaderId) return [];
  return delegations.filter((d) => {
    if (!isDelegationCurrentlyActive(d, todayIso)) return false;
    return (
      (Boolean(uid) && d.delegateeUid === uid) ||
      (Boolean(leaderId) && d.delegateeLeaderId === leaderId)
    );
  });
}

export function hasActiveDelegationFor(params: {
  delegations?: DelegationRecord[];
  uid?: string;
  leaderId?: string;
  authority: DelegatedAuthority;
  scopeType?: DelegationScopeType;
  scopeId?: string;
  todayIso?: string;
}): boolean {
  const {
    delegations = [],
    uid,
    leaderId,
    authority,
    scopeType,
    scopeId,
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;

  const active = getActiveDelegationsForUser(delegations, uid, leaderId, todayIso);
  return active.some((d) => {
    const matchesAuthority = d.authority === authority || d.authorities.includes(authority);
    if (!matchesAuthority) return false;
    if (d.scopeType === 'Church-wide') return true;
    if (!scopeType) return true;
    if (d.scopeType !== scopeType) return false;
    if (scopeId && d.scopeId && d.scopeId !== scopeId) return false;
    return true;
  });
}

export function canAssignPermanentPosition(params: {
  actorPosition: PermanentPosition;
  currentTargetPosition: PermanentPosition;
  nextPosition: PermanentPosition;
  nextActiveStatus?: 'Active' | 'On Leave' | 'Visiting';
}): { allowed: boolean; reason?: string } {
  const { actorPosition, currentTargetPosition, nextPosition, nextActiveStatus } = params;

  if (actorPosition !== PermanentPosition.ChurchOverseer) {
    return {
      allowed: false,
      reason: 'Only the Church Overseer can assign or change permanent leadership hierarchy positions.',
    };
  }

  // Church Overseer cannot be placed below another role or replaced silently via position form
  if (
    currentTargetPosition === PermanentPosition.ChurchOverseer &&
    nextPosition !== PermanentPosition.ChurchOverseer
  ) {
    return {
      allowed: false,
      reason: 'The Church Overseer holds top authority and cannot be demoted through standard position editing.',
    };
  }

  if (
    currentTargetPosition === PermanentPosition.ChurchOverseer &&
    nextActiveStatus &&
    nextActiveStatus !== 'Active'
  ) {
    return {
      allowed: false,
      reason: 'The Church Overseer must remain Active and cannot be deactivated or placed on leave.',
    };
  }

  if (
    nextPosition === PermanentPosition.ChurchOverseer &&
    currentTargetPosition !== PermanentPosition.ChurchOverseer
  ) {
    return {
      allowed: false,
      reason: 'A secondary member cannot be promoted to Church Overseer from a directory form.',
    };
  }

  if (
    getPermanentPositionTierLevel(nextPosition) <
    getPermanentPositionTierLevel(PermanentPosition.ChurchOverseer)
  ) {
    return {
      allowed: false,
      reason: 'No role may be placed above the Church Overseer.',
    };
  }

  return { allowed: true };
}

export function canDelegateAuthority(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  authority: DelegatedAuthority;
  scopeType: DelegationScopeType;
  scopeId?: string;
  requestedSubdelegate?: boolean;
  requestedExpiryDate?: string;
  delegations?: DelegationRecord[];
  monthlyPlans?: MonthlyServicePlan[];
  appointments?: LeadershipAppointment[];
  todayIso?: string;
}): { allowed: boolean; reason?: string } {
  const {
    permanentPosition,
    uid,
    leaderId,
    authority,
    scopeType,
    scopeId,
    requestedSubdelegate = false,
    requestedExpiryDate,
    delegations = [],
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;

  if (permanentPosition === PermanentPosition.Guest) {
    return {
      allowed: false,
      reason: 'Guest Leaders cannot delegate or subdelegate church authority.',
    };
  }

  if (permanentPosition === PermanentPosition.ChurchOverseer) {
    return { allowed: true };
  }

  // Non-Overseer delegation requires an explicit Overseer-approved active delegation with subdelegation rights,
  // or scoped operational delegation strictly within already-held pastoral/ministry authority.
  const matchingDelegation = getActiveDelegationsForUser(delegations, uid, leaderId, todayIso).find(
    (d) => {
      const hasAuth = d.authority === authority || d.authorities.includes(authority);
      if (!hasAuth) return false;
      if (d.scopeType === 'Church-wide') return true;
      if (d.scopeType !== scopeType) return false;
      return !scopeId || !d.scopeId || d.scopeId === scopeId;
    }
  );

  if (
    requestedSubdelegate &&
    (!matchingDelegation ||
      !matchingDelegation.canSubdelegate ||
      !matchingDelegation.overseerApprovedSubdelegation)
  ) {
    return {
      allowed: false,
      reason: 'Subdelegation is blocked unless explicitly approved by the Church Overseer.',
    };
  }

  if (matchingDelegation) {
    if (!matchingDelegation.canSubdelegate || !matchingDelegation.overseerApprovedSubdelegation) {
      return {
        allowed: false,
        reason: 'Delegated authority cannot be re-delegated without explicit Church Overseer approval.',
      };
    }
    if (
      requestedExpiryDate &&
      matchingDelegation.expiryDate &&
      requestedExpiryDate > matchingDelegation.expiryDate
    ) {
      return {
        allowed: false,
        reason: `Subdelegation expiry cannot exceed the authorizing delegation expiry date (${matchingDelegation.expiryDate}).`,
      };
    }
    return { allowed: true };
  }

  // Without Overseer delegation, only senior pastoral roles (Assistant Pastor / Minister) may delegate
  // non-governance operational authorities within explicit role and scope bounds.
  if (
    authority === 'APPOINT_WEEKLY_LEADERS' ||
    authority === 'APPOINT_GUEST_LEADERS' ||
    authority === 'MANAGE_SERVICE_SCHEDULE'
  ) {
    return {
      allowed: false,
      reason: 'Only the Church Overseer (or a leader with explicit Overseer-approved subdelegation) may delegate service appointment authority.',
    };
  }

  // Note: Task assignment capability (canAssignTasks for Group/Team Leaders) does NOT grant
  // authority to issue formal DelegationRecord grants.
  if (
    permanentPosition !== PermanentPosition.AssistantPastor &&
    permanentPosition !== PermanentPosition.Minister
  ) {
    return {
      allowed: false,
      reason:
        'Only the Church Overseer, Assistant Pastor, or Minister (within permitted scope) may issue authority delegations.',
    };
  }

  if (scopeType === 'Church-wide' && permanentPosition !== PermanentPosition.AssistantPastor) {
    return {
      allowed: false,
      reason: 'Church-wide delegation requires Church Overseer or Assistant Pastor authority.',
    };
  }

  const baseCaps = getRoleCapabilities(permanentPosition as unknown as DemoRole);
  const roleAllowedAuthorities: Record<
    PermanentPosition.AssistantPastor | PermanentPosition.Minister,
    Set<DelegatedAuthority>
  > = {
    [PermanentPosition.AssistantPastor]: new Set<DelegatedAuthority>([
      'MANAGE_GROUP_ACTIVITIES',
      'ASSIGN_TASKS',
      'CREATE_EVENTS',
      'SCHEDULE_MEETINGS',
      'PUBLISH_ANNOUNCEMENTS',
      'VIEW_REPORTS',
    ]),
    [PermanentPosition.Minister]: new Set<DelegatedAuthority>([
      'MANAGE_GROUP_ACTIVITIES',
      'ASSIGN_TASKS',
      'CREATE_EVENTS',
      'SCHEDULE_MEETINGS',
      'VIEW_REPORTS',
    ]),
  };

  const ownsAuthorityByRole =
    roleAllowedAuthorities[permanentPosition].has(authority) &&
    ((authority === 'MANAGE_GROUP_ACTIVITIES' && baseCaps.canManageGroups) ||
      (authority === 'ASSIGN_TASKS' && baseCaps.canAssignTasks) ||
      (authority === 'CREATE_EVENTS' && baseCaps.canCreateEvents) ||
      (authority === 'SCHEDULE_MEETINGS' && baseCaps.canManageMeetings) ||
      (authority === 'PUBLISH_ANNOUNCEMENTS' && baseCaps.canPublishAnnouncements) ||
      (authority === 'VIEW_REPORTS' && baseCaps.canViewReports));

  if (!ownsAuthorityByRole) {
    return {
      allowed: false,
      reason: 'You cannot delegate an authority outside your own permitted role and scope.',
    };
  }

  return { allowed: true };
}

export function canManageMonthlyPlanInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  plan?: MonthlyServicePlan;
  appointments: LeadershipAppointment[];
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, plan, appointments, delegations = [], todayIso } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (permanentPosition === PermanentPosition.Guest) return false;
  if (!plan) return false;

  const isDirectAssignee =
    (Boolean(uid) && plan.monthlyLeaderUid === uid) ||
    (Boolean(leaderId) && plan.monthlyLeaderId === leaderId);

  if (isDirectAssignee) return true;

  const viaAppointment = getActiveAppointmentsForUser(appointments, uid, leaderId, todayIso).some(
    (a) =>
      a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
      a.planId === plan.id
  );
  if (viaAppointment) return true;

  return hasActiveDelegationFor({
    delegations,
    uid,
    leaderId,
    authority: 'MANAGE_SERVICE_SCHEDULE',
    scopeType: 'Monthly Cycle',
    scopeId: plan.id,
    todayIso,
  });
}

export function canAppointWeeklyLeaderInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  plan?: MonthlyServicePlan;
  appointments: LeadershipAppointment[];
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, plan, appointments, delegations = [], todayIso } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (permanentPosition === PermanentPosition.Guest) return false;

  // Check active DelegationRecord scoped to this plan (or church-wide)
  if (
    hasActiveDelegationFor({
      delegations,
      uid,
      leaderId,
      authority: 'APPOINT_WEEKLY_LEADERS',
      scopeType: 'Monthly Cycle',
      scopeId: plan?.id,
      todayIso,
    })
  ) {
    return true;
  }

  if (!plan || !plan.delegatedWeeklyAuthority) return false;

  const isPlanLeader = canManageMonthlyPlanInScope({
    permanentPosition,
    uid,
    leaderId,
    plan,
    appointments,
    delegations,
    todayIso,
  });
  if (!isPlanLeader) return false;

  const explicitPlanAppointment = getActiveAppointmentsForUser(
    appointments,
    uid,
    leaderId,
    todayIso
  ).find(
    (a) =>
      a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
      a.planId === plan.id
  );

  // If explicit appointment records exist for this plan, verify delegation is explicitly active
  if (explicitPlanAppointment) {
    return explicitPlanAppointment.delegatedWeeklyAuthority;
  }
  return Boolean(plan.delegatedWeeklyAuthority);
}

export function canAppointGuestLeaderInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  plan?: MonthlyServicePlan;
  appointments: LeadershipAppointment[];
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, plan, appointments, delegations = [], todayIso } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (permanentPosition === PermanentPosition.Guest) return false;

  if (
    hasActiveDelegationFor({
      delegations,
      uid,
      leaderId,
      authority: 'APPOINT_GUEST_LEADERS',
      scopeType: 'Monthly Cycle',
      scopeId: plan?.id,
      todayIso,
    })
  ) {
    return true;
  }

  if (!plan || !plan.allowGuestAppointmentByMonthlyLeader) return false;
  return canManageMonthlyPlanInScope({
    permanentPosition,
    uid,
    leaderId,
    plan,
    appointments,
    delegations,
    todayIso,
  });
}

export function canEditServiceInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  service?: WeeklyService;
  plan?: MonthlyServicePlan;
  appointments: LeadershipAppointment[];
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const {
    permanentPosition,
    uid,
    leaderId,
    service,
    plan,
    appointments,
    delegations = [],
    todayIso,
  } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (permanentPosition === PermanentPosition.Guest) return false;
  if (!service) return false;

  if (
    canManageMonthlyPlanInScope({
      permanentPosition,
      uid,
      leaderId,
      plan,
      appointments,
      delegations,
      todayIso,
    })
  ) {
    return true;
  }

  if (
    hasActiveDelegationFor({
      delegations,
      uid,
      leaderId,
      authority: 'MANAGE_SERVICE_SCHEDULE',
      scopeType: 'Service',
      scopeId: service.id,
      todayIso,
    })
  ) {
    return true;
  }

  const isAssignedWeeklyLead =
    (Boolean(uid) && service.weeklyLeaderUid === uid) ||
    (Boolean(leaderId) && service.weeklyLeaderId === leaderId);

  if (isAssignedWeeklyLead) return true;

  return getActiveAppointmentsForUser(appointments, uid, leaderId, todayIso).some(
    (a) =>
      a.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader &&
      a.serviceId === service.id
  );
}

export function canManageGroupInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  group?: ChurchGroup;
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, group, delegations = [], todayIso } = params;
  if (permanentPosition === PermanentPosition.Guest) return false;
  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor
  ) {
    return true;
  }
  if (
    hasActiveDelegationFor({
      delegations,
      uid,
      leaderId,
      authority: 'MANAGE_GROUP_ACTIVITIES',
      scopeType: 'Ministry Group',
      scopeId: group?.id,
      todayIso,
    })
  ) {
    return true;
  }
  if (!group) return false;
  return (
    (Boolean(uid) && group.leaderUid === uid) ||
    (Boolean(leaderId) && (group.leaderId === leaderId || group.assistantLeaderId === leaderId))
  );
}

export function canUpdateTaskInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  task?: MinistryTask;
}): boolean {
  const { permanentPosition, uid, leaderId, task } = params;
  if (!task) return false;
  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor ||
    permanentPosition === PermanentPosition.Minister
  ) {
    return true;
  }
  if (permanentPosition === PermanentPosition.Guest) {
    return (
      (Boolean(uid) && task.assigneeUid === uid) ||
      (Boolean(leaderId) && task.assigneeId === leaderId)
    );
  }
  return (
    (Boolean(uid) &&
      (task.createdByUid === uid ||
        task.assigningLeaderUid === uid ||
        task.assigneeUid === uid)) ||
    (Boolean(leaderId) &&
      (task.assigningLeaderId === leaderId || task.assigneeId === leaderId))
  );
}

export function canEditMeetingInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  meeting?: Meeting;
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, meeting, delegations = [], todayIso } = params;
  if (!meeting || permanentPosition === PermanentPosition.Guest) return false;
  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor ||
    permanentPosition === PermanentPosition.Minister
  ) {
    return true;
  }
  if (
    (Boolean(uid) && (meeting.createdByUid === uid || meeting.organizerUid === uid)) ||
    (Boolean(leaderId) && meeting.organizerId === leaderId)
  ) {
    return true;
  }
  return hasActiveDelegationFor({
    delegations,
    uid,
    leaderId,
    authority: 'SCHEDULE_MEETINGS',
    scopeType: 'Church-wide',
    todayIso,
  });
}

export function canEditCalendarEventInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  event?: CalendarEvent;
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, event, delegations = [], todayIso } = params;
  if (!event || permanentPosition === PermanentPosition.Guest) return false;
  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor ||
    permanentPosition === PermanentPosition.Minister
  ) {
    return true;
  }
  if (
    (Boolean(uid) && (event.createdByUid === uid || event.organizerUid === uid)) ||
    (Boolean(leaderId) && event.organizerId === leaderId)
  ) {
    return true;
  }
  return hasActiveDelegationFor({
    delegations,
    uid,
    leaderId,
    authority: 'CREATE_EVENTS',
    scopeType: 'Church-wide',
    todayIso,
  });
}

export function canPublishAnnouncementAudience(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  audience: AnnouncementAudience;
  targetGroupIds?: string[];
  groups?: ChurchGroup[];
  delegations?: DelegationRecord[];
  todayIso?: string;
}): { allowed: boolean; reason?: string } {
  const {
    permanentPosition,
    uid,
    leaderId,
    audience,
    targetGroupIds = [],
    groups = [],
    delegations = [],
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;

  if (permanentPosition === PermanentPosition.Guest) {
    return {
      allowed: false,
      reason: 'Guest Leaders cannot publish church announcements.',
    };
  }

  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor ||
    permanentPosition === PermanentPosition.Minister
  ) {
    return { allowed: true };
  }

  const isExecutiveAudience =
    audience === 'All Church Leadership' ||
    audience === 'Assistant Pastors' ||
    audience === 'Ministers';

  const hasChurchWidePublishDelegation = hasActiveDelegationFor({
    delegations,
    uid,
    leaderId,
    authority: 'PUBLISH_ANNOUNCEMENTS',
    scopeType: 'Church-wide',
    todayIso,
  });

  if (isExecutiveAudience) {
    if (hasChurchWidePublishDelegation) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `A ${permanentPosition} cannot publish announcements to "${audience}" without an active Church-wide PUBLISH_ANNOUNCEMENTS delegation.`,
    };
  }

  if (permanentPosition === PermanentPosition.GroupLeader) {
    if (audience === 'Selected Groups' && !hasChurchWidePublishDelegation && groups.length > 0) {
      if (targetGroupIds.length === 0) {
        return {
          allowed: false,
          reason: 'Group Leaders must select at least one authorized ministry group for group announcements.',
        };
      }
      const unauthorizedGroup = targetGroupIds.find((groupId) => {
        const grp = groups.find((g) => g.id === groupId);
        if (!grp) return true;
        return !canManageGroupInScope({
          permanentPosition,
          uid,
          leaderId,
          group: grp,
          delegations,
          todayIso,
        });
      });
      if (unauthorizedGroup) {
        return {
          allowed: false,
          reason: 'Group Leaders may only publish group announcements to ministry groups they lead or are delegated to manage.',
        };
      }
    }
    return { allowed: true };
  }

  // Team Leaders and Team Members require explicit PUBLISH_ANNOUNCEMENTS delegation
  if (audience === 'Selected Groups' && targetGroupIds.length > 0) {
    const allDelegated = targetGroupIds.every((groupId) =>
      hasActiveDelegationFor({
        delegations,
        uid,
        leaderId,
        authority: 'PUBLISH_ANNOUNCEMENTS',
        scopeType: 'Ministry Group',
        scopeId: groupId,
        todayIso,
      })
    );
    if (allDelegated) {
      return { allowed: true };
    }
  } else if (hasChurchWidePublishDelegation) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'Publishing announcements requires ministry leadership authority or an active PUBLISH_ANNOUNCEMENTS delegation.',
  };
}

export function getPermittedAnnouncementAudiences(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  delegations?: DelegationRecord[];
  todayIso?: string;
}): AnnouncementAudience[] {
  const {
    permanentPosition,
    uid,
    leaderId,
    delegations = [],
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;

  if (permanentPosition === PermanentPosition.Guest) {
    return [];
  }

  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor ||
    permanentPosition === PermanentPosition.Minister
  ) {
    return [
      'All Church Leadership',
      'Assistant Pastors',
      'Ministers',
      'Selected Groups',
      'Selected Leaders',
      'Specific Service Teams',
    ];
  }

  const hasChurchWidePublish = hasActiveDelegationFor({
    delegations,
    uid,
    leaderId,
    authority: 'PUBLISH_ANNOUNCEMENTS',
    scopeType: 'Church-wide',
    todayIso,
  });

  if (hasChurchWidePublish) {
    return [
      'All Church Leadership',
      'Assistant Pastors',
      'Ministers',
      'Selected Groups',
      'Selected Leaders',
      'Specific Service Teams',
    ];
  }

  if (permanentPosition === PermanentPosition.GroupLeader) {
    return ['Selected Groups', 'Selected Leaders', 'Specific Service Teams'];
  }

  const hasGroupPublishDelegation = getActiveDelegationsForUser(delegations, uid, leaderId, todayIso).some(
    (d) =>
      (d.authority === 'PUBLISH_ANNOUNCEMENTS' || d.authorities.includes('PUBLISH_ANNOUNCEMENTS')) &&
      d.scopeType === 'Ministry Group'
  );
  return hasGroupPublishDelegation ? ['Selected Groups'] : [];
}

export function canEditAnnouncementInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  announcement?: Announcement;
  delegations?: DelegationRecord[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, announcement, delegations = [], todayIso } = params;
  if (!announcement || permanentPosition === PermanentPosition.Guest) return false;
  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor ||
    permanentPosition === PermanentPosition.Minister
  ) {
    return true;
  }
  const hasChurchWideDelegation = hasActiveDelegationFor({
    delegations,
    uid,
    leaderId,
    authority: 'PUBLISH_ANNOUNCEMENTS',
    scopeType: 'Church-wide',
    todayIso,
  });
  if (hasChurchWideDelegation) {
    return true;
  }
  const isExecutiveAudience =
    announcement.audience === 'All Church Leadership' ||
    announcement.audience === 'Assistant Pastors' ||
    announcement.audience === 'Ministers';
  if (isExecutiveAudience) {
    return false;
  }
  if (
    (Boolean(uid) && (announcement.createdByUid === uid || announcement.authorUid === uid)) ||
    (Boolean(leaderId) && announcement.authorId === leaderId)
  ) {
    return true;
  }
  return false;
}

export function isGuestOnlyForService(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  service?: WeeklyService;
  appointments?: LeadershipAppointment[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, service, appointments = [], todayIso } = params;
  if (permanentPosition !== PermanentPosition.Guest) return false;
  if (!service) return false;

  const hasGuestSlotOnService =
    (typeof uid === 'string' && uid.length > 0 && Boolean(service.guestLeaderUids?.includes(uid))) ||
    (typeof leaderId === 'string' && leaderId.length > 0 && service.guestLeaderIds.includes(leaderId));

  if (!hasGuestSlotOnService) return false;

  const guestAppointments = appointments.filter(
    (a) =>
      a.appointmentType === TemporaryAppointmentType.GuestLeader &&
      a.serviceId === service.id &&
      ((Boolean(uid) && a.targetUid === uid) || (Boolean(leaderId) && a.targetLeaderId === leaderId))
  );

  // If explicit Guest appointment records exist for this service, require at least one currently active
  if (guestAppointments.length > 0) {
    return guestAppointments.some((a) => isAppointmentCurrentlyActive(a, todayIso));
  }

  return true;
}

export function isGuestRoutePermitted(
  permanentPosition: PermanentPosition,
  route: AppRoute
): boolean {
  if (permanentPosition !== PermanentPosition.Guest) return true;
  return (
    route === 'dashboard' ||
    route === 'services' ||
    route === 'tasks' ||
    route === 'calendar' ||
    route === 'announcements' ||
    route === 'notifications' ||
    route === 'settings'
  );
}

export function filterServicesForViewer(params: {
  services: WeeklyService[];
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  appointments?: LeadershipAppointment[];
  todayIso?: string;
}): WeeklyService[] {
  const { services, permanentPosition, uid, leaderId, appointments = [], todayIso } = params;
  if (permanentPosition !== PermanentPosition.Guest) return services;
  return services.filter((service) =>
    isGuestOnlyForService({
      permanentPosition,
      uid,
      leaderId,
      service,
      appointments,
      todayIso,
    })
  );
}

export function filterTasksForViewer(params: {
  tasks: MinistryTask[];
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  assignedServiceIds?: Set<string>;
}): MinistryTask[] {
  const { tasks, permanentPosition, uid, leaderId, assignedServiceIds } = params;
  if (permanentPosition !== PermanentPosition.Guest) return tasks;
  return tasks.filter((t) => {
    const directlyAssigned =
      (Boolean(uid) && t.assigneeUid === uid) || (Boolean(leaderId) && t.assigneeId === leaderId);
    if (directlyAssigned) return true;
    if (t.serviceId && assignedServiceIds?.has(t.serviceId) && Boolean(leaderId) && t.assigneeId === leaderId) {
      return true;
    }
    return false;
  });
}

export function filterCalendarEventsForViewer(params: {
  events: CalendarEvent[];
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  assignedServiceIds?: Set<string>;
}): CalendarEvent[] {
  const { events, permanentPosition, uid, leaderId, assignedServiceIds } = params;
  if (permanentPosition !== PermanentPosition.Guest) return events;
  return events.filter((e) => {
    if (e.relatedServiceId && assignedServiceIds?.has(e.relatedServiceId)) return true;
    if (Boolean(uid) && e.organizerUid === uid) return true;
    if (Boolean(leaderId) && e.organizerId === leaderId) return true;
    return false;
  });
}

export function filterAnnouncementsForViewer(params: {
  announcements: Announcement[];
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
}): Announcement[] {
  const { announcements, permanentPosition, uid, leaderId } = params;
  if (permanentPosition !== PermanentPosition.Guest) return announcements;
  return announcements.filter((a) => {
    if (a.audience !== 'Selected Leaders') return false;
    if (uid && a.targetLeaderUids?.includes(uid)) return true;
    if (leaderId && a.targetLeaderIds?.includes(leaderId)) return true;
    return false;
  });
}

export function computeEffectiveWorkspaceCapabilities(params: {
  role: DemoRole;
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  monthlyPlans: MonthlyServicePlan[];
  services: WeeklyService[];
  appointments: LeadershipAppointment[];
  delegations?: DelegationRecord[];
  todayIso?: string;
}): RoleCapabilities {
  const {
    role,
    permanentPosition,
    uid,
    leaderId,
    monthlyPlans,
    services,
    appointments,
    delegations = [],
    todayIso = new Date().toISOString().slice(0, 10),
  } = params;
  const base = getRoleCapabilities(role);

  if (permanentPosition === PermanentPosition.ChurchOverseer) {
    return base;
  }

  // Visiting Guest Leader strictly cannot escalate via delegations or workspace capabilities
  if (permanentPosition === PermanentPosition.Guest) {
    return {
      ...getRoleCapabilities(DemoRole.GuestLeader),
      canAppointMonthlyLeader: false,
      canAppointWeeklyLeader: false,
      canPublishMonthlyPlan: false,
      canAccessMonthlyWorkspace: false,
      canCreateLeader: false,
      canManageGroups: false,
      canAssignTasks: false,
      canCreateEvents: false,
      canPublishAnnouncements: false,
      canManageMeetings: false,
      canViewReports: false,
      canEditChurchSettings: false,
      canRevokeDelegations: false,
    };
  }

  const activeAppts = getActiveAppointmentsForUser(appointments, uid, leaderId, todayIso);
  const activeDelegations = getActiveDelegationsForUser(delegations, uid, leaderId, todayIso);

  const hasDelegatedAuthority = (auth: DelegatedAuthority) =>
    activeDelegations.some((d) => d.authority === auth || d.authorities.includes(auth));

  const hasDelegatedWeekly =
    monthlyPlans.some((plan) =>
      canAppointWeeklyLeaderInScope({
        permanentPosition,
        uid,
        leaderId,
        plan,
        appointments,
        delegations,
        todayIso,
      })
    ) ||
    activeAppts.some(
      (a) =>
        a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
        a.delegatedWeeklyAuthority
    ) ||
    hasDelegatedAuthority('APPOINT_WEEKLY_LEADERS');

  const hasActiveMonthlyRole =
    monthlyPlans.some((plan) =>
      canManageMonthlyPlanInScope({
        permanentPosition,
        uid,
        leaderId,
        plan,
        appointments,
        delegations,
        todayIso,
      })
    ) ||
    activeAppts.some((a) => a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader) ||
    hasDelegatedAuthority('MANAGE_SERVICE_SCHEDULE');

  const hasActiveWeeklyRole =
    services.some((svc) =>
      canEditServiceInScope({
        permanentPosition,
        uid,
        leaderId,
        service: svc,
        appointments,
        delegations,
        todayIso,
      })
    ) ||
    activeAppts.some((a) => a.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader);

  const canManageGroups = base.canManageGroups || hasDelegatedAuthority('MANAGE_GROUP_ACTIVITIES');
  const canAssignTasks =
    base.canAssignTasks || hasActiveMonthlyRole || hasActiveWeeklyRole || hasDelegatedAuthority('ASSIGN_TASKS');
  const canCreateEvents = base.canCreateEvents || hasDelegatedAuthority('CREATE_EVENTS');
  const canPublishAnnouncements =
    base.canPublishAnnouncements || hasDelegatedAuthority('PUBLISH_ANNOUNCEMENTS');
  const canManageMeetings = base.canManageMeetings || hasDelegatedAuthority('SCHEDULE_MEETINGS');
  const canViewReports = base.canViewReports || hasDelegatedAuthority('VIEW_REPORTS');
  const canRevokeDelegations =
    base.canRevokeDelegations ||
    activeDelegations.some((d) => d.overseerApprovedSubdelegation);

  const routes = new Set<AppRoute>(base.visibleNavRoutes);
  if (hasActiveMonthlyRole) {
    routes.add('monthly-workspace');
    routes.add('monthly-planning');
  } else if (
    permanentPosition !== PermanentPosition.AssistantPastor &&
    permanentPosition !== PermanentPosition.Minister
  ) {
    routes.delete('monthly-workspace');
  }
  if (canViewReports) routes.add('reports');
  if (canManageGroups) routes.add('groups');
  if (canManageMeetings) routes.add('meetings');

  return {
    ...base,
    canAppointWeeklyLeader: hasDelegatedWeekly,
    canAccessMonthlyWorkspace: base.canAccessMonthlyWorkspace || hasActiveMonthlyRole,
    canManageGroups,
    canAssignTasks,
    canCreateEvents,
    canPublishAnnouncements,
    canManageMeetings,
    canViewReports,
    canRevokeDelegations,
    visibleNavRoutes: Array.from(routes),
  };
}

export interface PermissionMatrixRow {
  roleLabel: string;
  tierType: 'Permanent Tier' | 'Temporary Appointment' | 'External Visitor';
  permanentLeadershipAdmin: string;
  monthlyPlanning: string;
  weeklyAppointments: string;
  delegationRights: string;
  groupsAndTasks: string;
  reportsAndSettings: string;
}

export function getLeadershipAuthorityMatrix(): PermissionMatrixRow[] {
  return [
    {
      roleLabel: '1. Church Overseer',
      tierType: 'Permanent Tier',
      permanentLeadershipAdmin: 'Full authority (all 6 tiers)',
      monthlyPlanning: 'Create, appoint Monthly Leaders & publish',
      weeklyAppointments: 'Full authority (any service)',
      delegationRights: 'Full delegation & immediate revocation',
      groupsAndTasks: 'Full church-wide management',
      reportsAndSettings: 'Full reports, audit logs & settings',
    },
    {
      roleLabel: '2. Assistant Pastor',
      tierType: 'Permanent Tier',
      permanentLeadershipAdmin: 'Onboard leaders (non-Overseer)',
      monthlyPlanning: 'Review workspace & coordinate',
      weeklyAppointments: 'Only via active Overseer delegation',
      delegationRights: 'Within pastoral scope (no subdelegation without Overseer)',
      groupsAndTasks: 'Create/manage groups & assign tasks',
      reportsAndSettings: 'Operational reports (no Overseer settings)',
    },
    {
      roleLabel: '3. Minister',
      tierType: 'Permanent Tier',
      permanentLeadershipAdmin: 'View directory & profile details',
      monthlyPlanning: 'Eligible for Monthly Leader appointment',
      weeklyAppointments: 'Only via active Monthly / Overseer delegation',
      delegationRights: 'Within delegated scope if Overseer-approved',
      groupsAndTasks: 'Lead groups, schedule events & assign tasks',
      reportsAndSettings: 'View operational reports',
    },
    {
      roleLabel: '4. Group Leader',
      tierType: 'Permanent Tier',
      permanentLeadershipAdmin: 'View directory',
      monthlyPlanning: 'View published schedule',
      weeklyAppointments: 'Eligible for Weekly Leader appointment',
      delegationRights: 'Assign tasks inside assigned group',
      groupsAndTasks: 'Manage own ministry group & duties',
      reportsAndSettings: 'No reports or workspace settings',
    },
    {
      roleLabel: '5. Team Leader',
      tierType: 'Permanent Tier',
      permanentLeadershipAdmin: 'View basic schedule',
      monthlyPlanning: 'View published schedule',
      weeklyAppointments: 'View assigned service shifts',
      delegationRights: 'Cannot delegate service roles',
      groupsAndTasks: 'Supervise team tasks & acknowledgements',
      reportsAndSettings: 'No reports or workspace settings',
    },
    {
      roleLabel: '6. Team Member',
      tierType: 'Permanent Tier',
      permanentLeadershipAdmin: 'No administrative authority',
      monthlyPlanning: 'View published schedule',
      weeklyAppointments: 'Serve in assigned teams',
      delegationRights: 'None',
      groupsAndTasks: 'Acknowledge & complete assigned duties',
      reportsAndSettings: 'Personal profile preferences only',
    },
    {
      roleLabel: 'Monthly Service Leader',
      tierType: 'Temporary Appointment',
      permanentLeadershipAdmin: 'No change to permanent hierarchy',
      monthlyPlanning: 'Coordinate assigned month plan',
      weeklyAppointments: 'Appoint Weekly Leaders within assigned month if delegated',
      delegationRights: 'Cannot subdelegate unless Overseer-approved',
      groupsAndTasks: 'Assign service preparation tasks',
      reportsAndSettings: 'Month readiness overview only',
    },
    {
      roleLabel: 'Weekly Service Leader',
      tierType: 'Temporary Appointment',
      permanentLeadershipAdmin: 'No change to permanent hierarchy',
      monthlyPlanning: 'View assigned service context',
      weeklyAppointments: 'Lead assigned service only',
      delegationRights: 'None',
      groupsAndTasks: 'Coordinate assigned service checklist & duties',
      reportsAndSettings: 'None',
    },
    {
      roleLabel: 'Guest Leader',
      tierType: 'External Visitor',
      permanentLeadershipAdmin: 'Blocked from directory & hierarchy',
      monthlyPlanning: 'Blocked from monthly plans',
      weeklyAppointments: 'Blocked from appointing leaders',
      delegationRights: 'Blocked (loses access on expiry/revocation)',
      groupsAndTasks: 'Only assigned service(s) & explicit service duties',
      reportsAndSettings: 'Blocked from reports & church settings',
    },
  ];
}

export function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDayMonth(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function getMonthName(month: number, year: number): string {
  const d = new Date(year, month - 1, 1);
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
