import React, { useEffect, useMemo, useState } from 'react';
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

  useEffect(() => {
    setQuickAction(null);
  }, [activeChurch.id]);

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
              className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] transition-colors whitespace-nowrap"
            >
              <ClipboardList className="w-4 h-4" />
              View Assigned Services
            </button>
          }
        />

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
            <span className="text-xs font-semibold text-[#68727D] dark:text-[#9BA3AE]">
              Assigned Services
            </span>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF]">
              {services.length}
            </p>
            <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Scoped strictly to your active guest engagements
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
            <span className="text-xs font-semibold text-[#68727D] dark:text-[#9BA3AE]">
              Assigned Duties
            </span>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF]">
              {tasks.length}
            </p>
            <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
              {awaitingAckTasks.length} awaiting acknowledgement
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
            <span className="text-xs font-semibold text-[#68727D] dark:text-[#9BA3AE]">
              Calendar Entries
            </span>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF]">
              {calendarEvents.length}
            </p>
            <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Service & briefing dates visible to your account
            </p>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between">
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Your Assigned Services
              </h2>
              <button
                type="button"
                onClick={() => navigate('services')}
                className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
              >
                Open workspace
              </button>
            </div>
            {services.length === 0 ? (
              <div className="p-6 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                No active guest service appointments are currently scheduled for your account.
              </div>
            ) : (
              <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                {services.map((svc) => (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => navigate('services', svc.id)}
                    className="w-full text-left px-5 py-3.5 hover:bg-[#EAF3F6]/60 dark:hover:bg-[#075B78]/15 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                        {formatDayMonth(svc.date)} · {svc.startTime}–{svc.endTime}
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                        {svc.title}
                      </p>
                    </div>
                    <span className="text-xs text-[#68727D] dark:text-[#9BA3AE] shrink-0">
                      {svc.venue}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between">
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Your Service Duties
              </h2>
              <button
                type="button"
                onClick={() => navigate('tasks')}
                className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
              >
                View duties
              </button>
            </div>
            {tasks.length === 0 ? (
              <div className="p-6 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                No duties are currently assigned to your guest engagement.
              </div>
            ) : (
              <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                {tasks.slice(0, 5).map((task) => (
                  <div
                    key={task.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                        {task.title}
                      </p>
                      <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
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
                          className="shrink-0 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1.5 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:bg-[#EAF3F6]"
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
        contextLabel={`${activeChurch.name} · ${effectivePermanentPosition}`}
        title={
          effectivePermanentPosition === PermanentPosition.ChurchOverseer
            ? 'Church Overseer Command Desk'
            : `${effectivePermanentPosition} Workspace Overview`
        }
        description={capabilities.roleSummary}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {capabilities.canEditChurchSettings && activeChurch.name === 'Church Workspace' && (
              <button
                type="button"
                onClick={() => navigate('settings')}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 transition-colors whitespace-nowrap"
              >
                <Settings className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                Configure Church Profile
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('monthly-planning')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] transition-colors whitespace-nowrap"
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
            <h2 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
              Quick Actions
            </h2>
            {currentDemoLeader && (
              <span className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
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
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 transition-colors whitespace-nowrap"
                >
                  <Icon className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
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
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#68727D] dark:text-[#9BA3AE]">
                Leadership Directory
              </span>
              <Users className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
            </div>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF]">
              {leaders.length}
            </p>
            <p className="mt-1.5 text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
              {leaders.length === 0
                ? 'No leaders have been added yet.'
                : `${assistantPastorsCount} Asst. Pastors · ${ministersCount} Ministers · ${groupLeadersCount} Group Leads`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('leadership')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
          >
            {leaders.length === 0 ? 'Add first leader' : 'View hierarchy & profiles'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Church Groups & Monthly Leader */}
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#68727D] dark:text-[#9BA3AE]">
                Current Monthly Leader
              </span>
              <CalendarClock className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
            </div>
            {currentMonthlyLeader ? (
              <div className="mt-2.5 flex items-center gap-3">
                <Avatar
                  name={currentMonthlyLeader.fullName}
                  src={currentMonthlyLeader.avatarUrl}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] truncate">
                    {currentMonthlyLeader.fullName}
                  </p>
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] truncate">
                    {currentPlan ? getMonthName(currentPlan.month, currentPlan.year) : 'Active Cycle'} · {currentPlan?.publicationStatus}
                  </p>
                </div>
              </div>
            ) : (
              <p className="mt-2.5 text-sm font-semibold text-[#D99521]">
                No monthly leader appointed
              </p>
            )}
            <p className="mt-2 text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
              {groups.length} active church groups coordinated
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate(currentMonthlyLeader ? 'monthly-workspace' : 'monthly-planning')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
          >
            {currentMonthlyLeader ? 'Open Monthly Leader Desk' : 'Appoint monthly leader'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Service Overview */}
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#68727D] dark:text-[#9BA3AE]">
                Services & Readiness
              </span>
              <ClipboardList className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
            </div>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF]">
              {upcomingServices.length}
            </p>
            <p className="mt-1.5 text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
              {services.length === 0
                ? 'No weekly services scheduled yet.'
                : `Upcoming · ${unassignedServices.length} unassigned · ${specialServices.length} special`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('services')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
          >
            Manage weekly services
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Task Overview */}
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#68727D] dark:text-[#9BA3AE]">
                Tasks & Acknowledgements
              </span>
              <CheckCircle2 className="w-4 h-4 text-[#218653]" />
            </div>
            <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF]">
              {pendingTasks.length + awaitingAckTasks.length}
            </p>
            <p className="mt-1.5 text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
              {tasks.length === 0
                ? 'No tasks have been assigned yet.'
                : `${awaitingAckTasks.length} awaiting ack · ${overdueTasks.length} overdue · ${completedTasks.length} done`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('tasks')}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
          >
            Open Task Board
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* Main Operational Split: Services + Tasks & Attention */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* B. Upcoming Services & Current Plan */}
        <section className="lg:col-span-7 rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E5E8] dark:border-[#2A303C]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Upcoming Services & Weekly Leaders
              </h2>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                {currentPlan
                  ? `${getMonthName(currentPlan.month, currentPlan.year)} · ${currentPlan.theme}`
                  : 'Scheduled church services'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('services')}
              className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline whitespace-nowrap"
            >
              All services
            </button>
          </div>

          {upcomingServices.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <div className="w-10 h-10 rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/20 flex items-center justify-center text-[#075B78] dark:text-[#4BA7C5] mb-3">
                <CalendarClock className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
                No weekly services scheduled yet.
              </p>
              <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] max-w-sm">
                Create a service schedule inside the Monthly Planner or Weekly Services page.
              </p>
              <button
                type="button"
                onClick={() => navigate('services')}
                className="mt-4 px-3.5 py-2 rounded-lg bg-[#075B78] text-white text-xs font-semibold hover:bg-[#043B50]"
              >
                Schedule First Service
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
              {upcomingServices.slice(0, 5).map((svc) => {
                const weeklyLead = getLeaderById(svc.weeklyLeaderId);
                const doneItems = svc.checklist.filter((c) => c.completed).length;
                return (
                  <div
                    key={svc.id}
                    onClick={() => navigate('services', svc.id)}
                    className="px-5 py-3.5 hover:bg-[#EAF3F6]/60 dark:hover:bg-[#075B78]/15 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                        <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                          {formatDayMonth(svc.date)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {svc.startTime}–{svc.endTime}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{svc.category}</span>
                      </div>
                      <p className="mt-1 font-heading text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                        {svc.title}
                      </p>
                      <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE] truncate">
                        {svc.venue}
                      </p>
                    </div>

                    <div className="flex sm:flex-col sm:items-end justify-between gap-1 shrink-0 text-xs">
                      {weeklyLead ? (
                        <span className="font-medium text-[#111318] dark:text-[#FFFFFF]">
                          Lead: {weeklyLead.fullName}
                        </span>
                      ) : (
                        <span className="font-semibold text-[#D99521]">
                          Unassigned Weekly Leader
                        </span>
                      )}
                      <span className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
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
        <section className="lg:col-span-5 rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E5E8] dark:border-[#2A303C]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Tasks Requiring Follow-Up
              </h2>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                {awaitingAckTasks.length} awaiting acknowledgement · {overdueTasks.length} overdue
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('tasks')}
              className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline whitespace-nowrap"
            >
              Manage tasks
            </button>
          </div>

          {overdueTasks.length + awaitingAckTasks.length + pendingTasks.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <div className="w-10 h-10 rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/20 flex items-center justify-center text-[#075B78] dark:text-[#4BA7C5] mb-3">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
                No tasks have been assigned yet.
              </p>
              <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] max-w-xs">
                Assign operational duties to leaders and track acknowledgement receipts here.
              </p>
              {capabilities.canAssignTasks && (
                <button
                  type="button"
                  onClick={() => setQuickAction('assign-task')}
                  className="mt-4 px-3.5 py-2 rounded-lg bg-[#075B78] text-white text-xs font-semibold hover:bg-[#043B50]"
                >
                  Create First Task
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C] flex-1">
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
                            <span className="inline-flex items-center gap-1 font-semibold text-[#C74343]">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Overdue
                            </span>
                          )}
                          {isAckPending && (
                            <span className="font-semibold text-[#D99521]">
                              Acknowledgement Pending
                            </span>
                          )}
                          {!isOverdue && !isAckPending && (
                            <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                              {task.status}
                            </span>
                          )}
                          <span aria-hidden="true" className="text-[#E2E5E8] dark:text-[#2A303C]">
                            ·
                          </span>
                          <span className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                            Due {task.deadline}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('tasks', task.id)}
                          className="mt-1 text-left text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] hover:text-[#075B78] dark:hover:text-[#4BA7C5] line-clamp-1"
                        >
                          {task.title}
                        </button>
                        <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE]">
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
                            className="shrink-0 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1.5 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 transition-colors whitespace-nowrap"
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
        <section className="lg:col-span-6 rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E5E8] dark:border-[#2A303C]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Upcoming Calendar & Deadlines
              </h2>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                {calendarEvents.length} scheduled items · {scheduledMeetingsCount} upcoming meetings
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('calendar')}
              className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline whitespace-nowrap"
            >
              Open Calendar
            </button>
          </div>

          {upcomingCalendar.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <div className="w-10 h-10 rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/20 flex items-center justify-center text-[#075B78] dark:text-[#4BA7C5] mb-3">
                <Calendar className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
                No activities scheduled yet.
              </p>
              <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                Add services, meetings, rehearsals, or group activities to your calendar.
              </p>
              {capabilities.canCreateEvents && (
                <button
                  type="button"
                  onClick={() => setQuickAction('create-event')}
                  className="mt-4 px-3.5 py-2 rounded-lg bg-[#075B78] text-white text-xs font-semibold hover:bg-[#043B50]"
                >
                  Schedule First Activity
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
              {upcomingCalendar.map((evt) => (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => navigate('calendar', evt.id)}
                  className="w-full text-left px-5 py-3.5 hover:bg-[#EAF3F6]/60 dark:hover:bg-[#075B78]/15 transition-colors flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-xs text-[#075B78] dark:text-[#4BA7C5] font-semibold tabular-nums">
                      {formatDayMonth(evt.date)} · {evt.startTime} · {evt.type}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                      {evt.title}
                    </p>
                  </div>
                  <span className="text-xs text-[#68727D] dark:text-[#9BA3AE] shrink-0 truncate max-w-[140px]">
                    {evt.venue}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* E. Recent Activity */}
        <section className="lg:col-span-6 rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E5E8] dark:border-[#2A303C]">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Recent Ministry Activity
              </h2>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                Appointments, delegations, schedule updates, and notices
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('notifications')}
              className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline whitespace-nowrap"
            >
              All alerts
            </button>
          </div>

          {activityFeed.length === 0 ? (
            <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
              <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
                No recent ministry activity yet.
              </p>
              <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] max-w-xs">
                Actions taken across leadership, services, tasks, and announcements will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
              {activityFeed.slice(0, 5).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.route)}
                  className="w-full text-left px-5 py-3.5 hover:bg-[#EAF3F6]/60 dark:hover:bg-[#075B78]/15 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                    <span className="font-medium text-[#111318] dark:text-[#E2E5E8]">
                      {item.actorName}
                    </span>
                    <span className="tabular-nums">{item.timestamp}</span>
                  </div>
                  <p className="mt-0.5 text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE] line-clamp-1">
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
