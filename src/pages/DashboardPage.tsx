import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Megaphone,
  Plus,
  Settings,
  UserCheck,
  UserPlus,
  Users,
  UsersRound,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { PermanentPosition, TaskStatus } from '../types/domain';
import { canUpdateTaskInScope, formatDayMonth, getMonthName } from '../utils/permissions';

export const DashboardPage: React.FC = () => {
  const {
    activeChurch,
    demoRole,
    actorUid,
    capabilities,
    currentDemoLeader,
    effectivePermanentPosition,
    isGuestUser,
    leaders,
    groups,
    monthlyPlans,
    services,
    tasks,
    calendarEvents,
    meetings,
    activityFeed,
    getLeaderById,
    navigate,
    acknowledgeTask,
  } = useShepherdDesk();

  const [quickAction, setQuickAction] = useState<QuickActionType>(null);

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  const currentPlan = useMemo(
    () =>
      monthlyPlans.find((p) => p.month === currentMonth && p.year === currentYear) ||
      monthlyPlans[0],
    [monthlyPlans, currentMonth, currentYear]
  );

  const currentMonthlyLeader = getLeaderById(currentPlan?.monthlyLeaderId);

  const assistantPastorsCount = leaders.filter(
    (l) => l.permanentPosition === PermanentPosition.AssistantPastor
  ).length;
  const ministersCount = leaders.filter(
    (l) => l.permanentPosition === PermanentPosition.Minister
  ).length;
  const groupLeadersCount = leaders.filter(
    (l) => l.permanentPosition === PermanentPosition.GroupLeader
  ).length;

  const upcomingServices = services.filter((s) => s.status !== 'Completed');
  const unassignedServices = services.filter((s) => !s.weeklyLeaderId);
  const specialServices = services.filter(
    (s) =>
      s.category.includes('Thanksgiving') ||
      s.category.includes('Leadership') ||
      s.category.includes('Communion') ||
      s.guestLeaderIds.length > 0
  );

  const pendingTasks = tasks.filter(
    (t) => t.status === TaskStatus.NotStarted || t.status === TaskStatus.InProgress
  );
  const completedTasks = tasks.filter((t) => t.status === TaskStatus.Completed);
  const overdueTasks = tasks.filter((t) => t.status === TaskStatus.Overdue);
  const awaitingAckTasks = tasks.filter(
    (t) => t.status === TaskStatus.AcknowledgementPending
  );

  const upcomingCalendar = calendarEvents.slice(0, 5);
  const scheduledMeetingsCount = meetings.filter((m) => m.status === 'Scheduled').length;

  const isSeniorGroupAdmin =
    effectivePermanentPosition === PermanentPosition.ChurchOverseer ||
    effectivePermanentPosition === PermanentPosition.AssistantPastor;

  const quickActionsList: Array<{
    key: QuickActionType;
    label: string;
    icon: React.FC<{ className?: string }>;
    visible: boolean;
  }> = [
    { key: 'add-leader', label: 'Add Leader', icon: UserPlus, visible: capabilities.canCreateLeader },
    { key: 'create-group', label: 'Create Group', icon: UsersRound, visible: isSeniorGroupAdmin },
    { key: 'appoint-monthly', label: 'Appoint Monthly Leader', icon: CalendarClock, visible: capabilities.canAppointMonthlyLeader },
    { key: 'appoint-weekly', label: 'Appoint Weekly Leader', icon: UserCheck, visible: capabilities.canAppointWeeklyLeader },
    { key: 'create-event', label: 'Schedule Activity', icon: Calendar, visible: capabilities.canCreateEvents },
    { key: 'assign-task', label: 'Create Task', icon: Plus, visible: capabilities.canAssignTasks },
    { key: 'publish-announcement', label: 'Create Announcement', icon: Megaphone, visible: capabilities.canPublishAnnouncements },
  ];

  const availableQuickActions = quickActionsList.filter((q) => q.visible);

  if (isGuestUser) {
    return (
      <div className="space-y-7">
        <PageHeader
          contextLabel={`${activeChurch.name} · Visiting Guest Assignment`}
          title="Guest Engagement Desk"
          description="View your assigned service dates, service preparation checklist, and temporary duties."
          actions={
            <button
              type="button"
              onClick={() => navigate('services')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#245BDB] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1D4BB8] transition-colors whitespace-nowrap"
            >
              <ClipboardList className="w-4 h-4" />
              View Assigned Services
            </button>
          }
        />

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5">
            <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
              Assigned Services
            </span>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#26364A] dark:text-[#F1F5F9]">
              {services.length}
            </p>
            <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Scoped strictly to your active guest engagements
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5">
            <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
              Assigned Duties
            </span>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#26364A] dark:text-[#F1F5F9]">
              {tasks.length}
            </p>
            <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
              {awaitingAckTasks.length} awaiting acknowledgement
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5">
            <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
              Calendar Entries
            </span>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#26364A] dark:text-[#F1F5F9]">
              {calendarEvents.length}
            </p>
            <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Service & briefing dates visible to your account
            </p>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D] flex items-center justify-between">
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Your Assigned Services
              </h2>
              <button
                type="button"
                onClick={() => navigate('services')}
                className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
              >
                Open workspace
              </button>
            </div>
            {services.length === 0 ? (
              <div className="p-6 text-xs text-[#64748B] dark:text-[#94A3B8]">
                No active guest service appointments are currently scheduled for your account.
              </div>
            ) : (
              <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
                {services.map((svc) => (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => navigate('services', svc.id)}
                    className="w-full text-left px-5 py-3.5 hover:bg-[#EAF2FF]/60 dark:hover:bg-[#245BDB]/15 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] tabular-nums">
                        {formatDayMonth(svc.date)} · {svc.startTime}–{svc.endTime}
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9] truncate">
                        {svc.title}
                      </p>
                    </div>
                    <span className="text-xs text-[#64748B] dark:text-[#94A3B8] shrink-0">
                      {svc.venue}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D] flex items-center justify-between">
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Your Service Duties
              </h2>
              <button
                type="button"
                onClick={() => navigate('tasks')}
                className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
              >
                View duties
              </button>
            </div>
            {tasks.length === 0 ? (
              <div className="p-6 text-xs text-[#64748B] dark:text-[#94A3B8]">
                No duties are currently assigned to your guest engagement.
              </div>
            ) : (
              <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
                {tasks.slice(0, 5).map((task) => (
                  <div
                    key={task.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9] truncate">
                        {task.title}
                      </p>
                      <p className="text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                        {task.status} · Due {task.deadline}
                      </p>
                    </div>
                    {task.status === TaskStatus.AcknowledgementPending &&
                      canUpdateTaskInScope({
                        permanentPosition: effectivePermanentPosition,
                        uid: actorUid || undefined,
                        leaderId: currentDemoLeader?.id,
                        task,
                      }) && (
                        <button
                          type="button"
                          onClick={() => acknowledgeTask(task.id)}
                          className="shrink-0 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-2.5 py-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:bg-[#EAF2FF]"
                        >
                          Acknowledge
                        </button>
                      )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <PageHeader
        contextLabel={`${activeChurch.name} · ${demoRole} View`}
        title={
          demoRole === 'Church Overseer'
            ? 'Church Overseer Command Desk'
            : `${demoRole} Workspace Overview`
        }
        description={capabilities.roleSummary}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {capabilities.canEditChurchSettings && activeChurch.name === 'Church Workspace' && (
              <button
                type="button"
                onClick={() => navigate('settings')}
                className="inline-flex items-center gap-2 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9] hover:border-[#245BDB] hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20 transition-colors whitespace-nowrap"
              >
                <Settings className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
                Configure Church Profile
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('monthly-planning')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#245BDB] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1D4BB8] transition-colors whitespace-nowrap"
            >
              <CalendarClock className="w-4 h-4" />
              Open Monthly Planner
            </button>
          </div>
        }
      />

      {/* Quick Actions Bar */}
      {availableQuickActions.length > 0 && (
        <section aria-label="Quick Actions">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
              Quick Actions
            </h2>
            {currentDemoLeader && (
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Acting as {currentDemoLeader.fullName}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {availableQuickActions.map((qa) => {
              const Icon = qa.icon;
              return (
                <button
                  key={qa.key}
                  type="button"
                  onClick={() => setQuickAction(qa.key)}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9] hover:border-[#245BDB] hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20 transition-colors whitespace-nowrap"
                >
                  <Icon className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
                  {qa.label}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* A. Leadership & Service Summary Grid */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Leadership Card */}
        <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Leadership Directory
              </span>
              <Users className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
            </div>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#26364A] dark:text-[#F1F5F9]">
              {leaders.length}
            </p>
            <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
              {leaders.length === 0
                ? 'No leaders have been added yet.'
                : `${assistantPastorsCount} Asst. Pastors · ${ministersCount} Ministers · ${groupLeadersCount} Group Leads`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('leadership')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
          >
            {leaders.length === 0 ? 'Add first leader' : 'View hierarchy & profiles'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Church Groups & Monthly Leader */}
        <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Current Monthly Leader
              </span>
              <CalendarClock className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
            </div>
            {currentMonthlyLeader ? (
              <div className="mt-2.5 flex items-center gap-3">
                <Avatar
                  name={currentMonthlyLeader.fullName}
                  src={currentMonthlyLeader.avatarUrl}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9] truncate">
                    {currentMonthlyLeader.fullName}
                  </p>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8] truncate">
                    {currentPlan ? getMonthName(currentPlan.month, currentPlan.year) : 'Active Cycle'} · {currentPlan?.publicationStatus}
                  </p>
                </div>
              </div>
            ) : (
              <p className="mt-2.5 text-sm font-semibold text-[#E9A23B]">
                No monthly leader appointed
              </p>
            )}
            <p className="mt-2 text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
              {groups.length} active church groups coordinated
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate(currentMonthlyLeader ? 'monthly-workspace' : 'monthly-planning')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
          >
            {currentMonthlyLeader ? 'Open Monthly Leader Desk' : 'Appoint monthly leader'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Service Overview */}
        <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Services & Readiness
              </span>
              <ClipboardList className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
            </div>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#26364A] dark:text-[#F1F5F9]">
              {upcomingServices.length}
            </p>
            <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
              {services.length === 0
                ? 'No weekly services scheduled yet.'
                : `Upcoming · ${unassignedServices.length} unassigned · ${specialServices.length} special`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('services')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
          >
            Manage weekly services
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Task Overview */}
        <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Tasks & Acknowledgements
              </span>
              <CheckCircle2 className="w-4 h-4 text-[#16A36A]" />
            </div>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#26364A] dark:text-[#F1F5F9]">
              {pendingTasks.length + awaitingAckTasks.length}
            </p>
            <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
              {tasks.length === 0
                ? 'No tasks have been assigned yet.'
                : `${awaitingAckTasks.length} awaiting ack · ${overdueTasks.length} overdue · ${completedTasks.length} done`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('tasks')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
          >
            Open Task Board
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* Main Operational Split: Services + Tasks & Attention */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* B. Upcoming Services & Current Plan */}
        <section className="lg:col-span-7 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Upcoming Services & Weekly Leaders
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {currentPlan
                  ? `${getMonthName(currentPlan.month, currentPlan.year)} · ${currentPlan.theme}`
                  : 'Scheduled church services'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('services')}
              className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
            >
              All services
            </button>
          </div>

          {upcomingServices.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <div className="w-10 h-10 rounded-xl bg-[#EAF2FF] dark:bg-[#245BDB]/20 flex items-center justify-center text-[#245BDB] dark:text-[#60A5FA] mb-3">
                <CalendarClock className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                No weekly services scheduled yet.
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8] max-w-sm">
                Create a service schedule inside the Monthly Planner or Weekly Services module.
              </p>
              <button
                type="button"
                onClick={() => navigate('services')}
                className="mt-4 px-3.5 py-2 rounded-lg bg-[#245BDB] text-white text-xs font-semibold hover:bg-[#1D4BB8]"
              >
                Schedule First Service
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
              {upcomingServices.slice(0, 5).map((svc) => {
                const weeklyLead = getLeaderById(svc.weeklyLeaderId);
                const doneItems = svc.checklist.filter((c) => c.completed).length;
                return (
                  <div
                    key={svc.id}
                    onClick={() => navigate('services', svc.id)}
                    className="px-5 py-3.5 hover:bg-[#EAF2FF]/60 dark:hover:bg-[#245BDB]/15 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                        <span className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                          {formatDayMonth(svc.date)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {svc.startTime}–{svc.endTime}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{svc.category}</span>
                      </div>
                      <p className="mt-1 font-heading text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9] truncate">
                        {svc.title}
                      </p>
                      <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8] truncate">
                        {svc.venue}
                      </p>
                    </div>

                    <div className="flex sm:flex-col sm:items-end justify-between gap-1 shrink-0 text-xs">
                      {weeklyLead ? (
                        <span className="font-medium text-[#26364A] dark:text-[#F1F5F9]">
                          Lead: {weeklyLead.fullName}
                        </span>
                      ) : (
                        <span className="font-semibold text-[#E9A23B]">
                          Unassigned Weekly Leader
                        </span>
                      )}
                      <span className="text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                        {svc.appointmentStatus} · Checklist {doneItems}/{svc.checklist.length}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* C. Tasks Requiring Action */}
        <section className="lg:col-span-5 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Tasks Requiring Follow-Up
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                {awaitingAckTasks.length} awaiting acknowledgement · {overdueTasks.length} overdue
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('tasks')}
              className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
            >
              Manage tasks
            </button>
          </div>

          {overdueTasks.length + awaitingAckTasks.length + pendingTasks.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <div className="w-10 h-10 rounded-xl bg-[#EAF2FF] dark:bg-[#245BDB]/20 flex items-center justify-center text-[#245BDB] dark:text-[#60A5FA] mb-3">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                No tasks have been assigned yet.
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8] max-w-xs">
                Assign operational duties to leaders and track acknowledgement receipts here.
              </p>
              {capabilities.canAssignTasks && (
                <button
                  type="button"
                  onClick={() => setQuickAction('assign-task')}
                  className="mt-4 px-3.5 py-2 rounded-lg bg-[#245BDB] text-white text-xs font-semibold hover:bg-[#1D4BB8]"
                >
                  Create First Task
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D] flex-1">
              {[...overdueTasks, ...awaitingAckTasks, ...pendingTasks]
                .slice(0, 5)
                .map((task) => {
                  const assignee = getLeaderById(task.assigneeId);
                  const isOverdue = task.status === TaskStatus.Overdue;
                  const isAckPending = task.status === TaskStatus.AcknowledgementPending;
                  return (
                    <div key={task.id} className="px-5 py-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          {isOverdue && (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#DC4545]">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Overdue
                            </span>
                          )}
                          {isAckPending && (
                            <span className="font-semibold text-[#E9A23B]">
                              Acknowledgement Pending
                            </span>
                          )}
                          {!isOverdue && !isAckPending && (
                            <span className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                              {task.status}
                            </span>
                          )}
                          <span aria-hidden="true" className="text-[#DCE6F5] dark:text-[#27354D]">
                            ·
                          </span>
                          <span className="text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                            Due {task.deadline}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('tasks', task.id)}
                          className="mt-1 text-left text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9] hover:text-[#245BDB] dark:hover:text-[#60A5FA] line-clamp-1"
                        >
                          {task.title}
                        </button>
                        <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          Assigned to {assignee?.fullName || 'Unassigned'} · {task.priority} priority
                        </p>
                      </div>

                      {isAckPending &&
                        canUpdateTaskInScope({
                          permanentPosition: effectivePermanentPosition,
                          uid: actorUid || undefined,
                          leaderId: currentDemoLeader?.id,
                          task,
                        }) && (
                          <button
                            type="button"
                            onClick={() => acknowledgeTask(task.id)}
                            className="shrink-0 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-2.5 py-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20 transition-colors whitespace-nowrap"
                          >
                            Acknowledge
                          </button>
                        )}
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Split: D. Calendar Overview + E. Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* D. Calendar Overview */}
        <section className="lg:col-span-6 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Upcoming Calendar & Deadlines
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                {calendarEvents.length} scheduled items · {scheduledMeetingsCount} upcoming meetings
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('calendar')}
              className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
            >
              Open Calendar
            </button>
          </div>

          {upcomingCalendar.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <div className="w-10 h-10 rounded-xl bg-[#EAF2FF] dark:bg-[#245BDB]/20 flex items-center justify-center text-[#245BDB] dark:text-[#60A5FA] mb-3">
                <Calendar className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                No activities scheduled yet.
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Add services, meetings, rehearsals, or group activities to your calendar.
              </p>
              {capabilities.canCreateEvents && (
                <button
                  type="button"
                  onClick={() => setQuickAction('create-event')}
                  className="mt-4 px-3.5 py-2 rounded-lg bg-[#245BDB] text-white text-xs font-semibold hover:bg-[#1D4BB8]"
                >
                  Schedule First Activity
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
              {upcomingCalendar.map((evt) => (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => navigate('calendar', evt.id)}
                  className="w-full text-left px-5 py-3.5 hover:bg-[#EAF2FF]/60 dark:hover:bg-[#245BDB]/15 transition-colors flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-xs text-[#245BDB] dark:text-[#60A5FA] font-semibold tabular-nums">
                      {formatDayMonth(evt.date)} · {evt.startTime} · {evt.type}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9] truncate">
                      {evt.title}
                    </p>
                  </div>
                  <span className="text-xs text-[#64748B] dark:text-[#94A3B8] shrink-0 truncate max-w-[140px]">
                    {evt.venue}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* E. Recent Activity */}
        <section className="lg:col-span-6 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Recent Ministry Activity
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Appointments, delegations, schedule updates, and notices
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('notifications')}
              className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
            >
              All alerts
            </button>
          </div>

          {activityFeed.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                No recent ministry activity yet.
              </p>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8] max-w-xs">
                Actions taken across leadership, services, tasks, and announcements will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
              {activityFeed.slice(0, 5).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.route)}
                  className="w-full text-left px-5 py-3.5 hover:bg-[#EAF2FF]/60 dark:hover:bg-[#245BDB]/15 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    <span className="font-medium text-[#26364A] dark:text-[#CBD5E1]">
                      {item.actorName}
                    </span>
                    <span className="tabular-nums">{item.timestamp}</span>
                  </div>
                  <p className="mt-0.5 text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8] line-clamp-1">
                    {item.detail}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
      />
    </div>
  );
};
