import {
  AppRoute,
  ChurchGroup,
  DemoRole,
  LeadershipAppointment,
  MonthlyServicePlan,
  PermanentPosition,
  TemporaryAppointmentType,
  WeeklyService,
} from '../types/domain';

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
        canManageMeetings: true,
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

export function canManageMonthlyPlanInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  plan?: MonthlyServicePlan;
  appointments: LeadershipAppointment[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, plan, appointments, todayIso } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (!plan) return false;

  const isDirectAssignee =
    (Boolean(uid) && plan.monthlyLeaderUid === uid) ||
    (Boolean(leaderId) && plan.monthlyLeaderId === leaderId);

  if (isDirectAssignee) return true;

  return getActiveAppointmentsForUser(appointments, uid, leaderId, todayIso).some(
    (a) =>
      a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
      a.planId === plan.id
  );
}

export function canAppointWeeklyLeaderInScope(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  plan?: MonthlyServicePlan;
  appointments: LeadershipAppointment[];
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, plan, appointments, todayIso } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (!plan || !plan.delegatedWeeklyAuthority) return false;

  const isPlanLeader = canManageMonthlyPlanInScope({
    permanentPosition,
    uid,
    leaderId,
    plan,
    appointments,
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
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, plan, appointments, todayIso } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (!plan || !plan.allowGuestAppointmentByMonthlyLeader) return false;
  return canManageMonthlyPlanInScope({
    permanentPosition,
    uid,
    leaderId,
    plan,
    appointments,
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
  todayIso?: string;
}): boolean {
  const { permanentPosition, uid, leaderId, service, plan, appointments, todayIso } = params;
  if (permanentPosition === PermanentPosition.ChurchOverseer) return true;
  if (!service) return false;

  if (
    canManageMonthlyPlanInScope({
      permanentPosition,
      uid,
      leaderId,
      plan,
      appointments,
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
}): boolean {
  const { permanentPosition, uid, leaderId, group } = params;
  if (
    permanentPosition === PermanentPosition.ChurchOverseer ||
    permanentPosition === PermanentPosition.AssistantPastor
  ) {
    return true;
  }
  if (!group) return false;
  return (
    (Boolean(uid) && group.leaderUid === uid) ||
    (Boolean(leaderId) && (group.leaderId === leaderId || group.assistantLeaderId === leaderId))
  );
}

export function isGuestOnlyForService(params: {
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  service?: WeeklyService;
}): boolean {
  const { permanentPosition, uid, leaderId, service } = params;
  if (permanentPosition !== PermanentPosition.Guest) return false;
  if (!service) return false;
  return (
    (typeof uid === 'string' && uid.length > 0 && Boolean(service.guestLeaderUids?.includes(uid))) ||
    (typeof leaderId === 'string' && leaderId.length > 0 && service.guestLeaderIds.includes(leaderId))
  );
}

export function computeEffectiveWorkspaceCapabilities(params: {
  role: DemoRole;
  permanentPosition: PermanentPosition;
  uid?: string;
  leaderId?: string;
  monthlyPlans: MonthlyServicePlan[];
  services: WeeklyService[];
  appointments: LeadershipAppointment[];
}): RoleCapabilities {
  const { role, permanentPosition, uid, leaderId, monthlyPlans, services, appointments } = params;
  const base = getRoleCapabilities(role);

  if (permanentPosition === PermanentPosition.ChurchOverseer) {
    return base;
  }

  const activeAppts = getActiveAppointmentsForUser(appointments, uid, leaderId);

  const hasDelegatedWeekly =
    monthlyPlans.some((plan) =>
      canAppointWeeklyLeaderInScope({
        permanentPosition,
        uid,
        leaderId,
        plan,
        appointments,
      })
    ) ||
    activeAppts.some(
      (a) =>
        a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader &&
        a.delegatedWeeklyAuthority
    );

  const hasActiveMonthlyRole =
    monthlyPlans.some((plan) =>
      canManageMonthlyPlanInScope({
        permanentPosition,
        uid,
        leaderId,
        plan,
        appointments,
      })
    ) ||
    activeAppts.some((a) => a.appointmentType === TemporaryAppointmentType.MonthlyServiceLeader);

  const hasActiveWeeklyRole =
    services.some((svc) =>
      canEditServiceInScope({
        permanentPosition,
        uid,
        leaderId,
        service: svc,
        appointments,
      })
    ) ||
    activeAppts.some((a) => a.appointmentType === TemporaryAppointmentType.WeeklyServiceLeader);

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

  return {
    ...base,
    canAppointWeeklyLeader: hasDelegatedWeekly,
    canAccessMonthlyWorkspace: base.canAccessMonthlyWorkspace || hasActiveMonthlyRole,
    canAssignTasks: base.canAssignTasks || hasActiveMonthlyRole || hasActiveWeeklyRole,
    visibleNavRoutes: Array.from(routes),
  };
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
