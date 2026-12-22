import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  FileCheck2,
  Printer,
  Save,
  Users,
} from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { TaskStatus } from '../types/domain';
import { getMonthName } from '../utils/permissions';
import { buildOperationalReportCsv, triggerCsvDownload } from '../utils/reportExport';

export const ReportsPage: React.FC = () => {
  const {
    activeChurch,
    services,
    monthlyPlans,
    tasks,
    groups,
    leaders,
    calendarEvents,
    meetings,
    reports,
    hasMoreReports,
    isLoadingMoreReports,
    loadMoreReports,
    capabilities,
    saveOperationalReportSnapshot,
    pushToast,
    navigate,
  } = useShepherdDesk();

  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [snapshotTitle, setSnapshotTitle] = useState(
    `${activeChurch.shortName} Operational Snapshot`
  );
  const [snapshotPeriod, setSnapshotPeriod] = useState(new Date().toISOString().slice(0, 7));

  useEffect(() => {
    setSnapshotTitle(`${activeChurch.shortName} Operational Snapshot`);
    setSnapshotOpen(false);
  }, [activeChurch.id, activeChurch.shortName]);

  const totalChecklistItems = services.reduce((acc, s) => acc + s.checklist.length, 0);
  const doneChecklistItems = services.reduce(
    (acc, s) => acc + s.checklist.filter((c) => c.completed).length,
    0
  );
  const serviceReadinessPct =
    totalChecklistItems > 0 ? Math.round((doneChecklistItems / totalChecklistItems) * 100) : 0;

  const completedTasks = tasks.filter((t) => t.status === TaskStatus.Completed).length;
  const overdueTasks = tasks.filter((t) => t.status === TaskStatus.Overdue).length;
  const ackPendingTasks = tasks.filter(
    (t) => t.status === TaskStatus.AcknowledgementPending
  ).length;
  const inProgressTasks = tasks.filter((t) => t.status === TaskStatus.InProgress).length;
  const taskCompletionPct =
    tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

  const assignedWeeklyCount = services.filter((s) => !!s.weeklyLeaderId).length;
  const weeklyAssignmentPct =
    services.length > 0 ? Math.round((assignedWeeklyCount / services.length) * 100) : 0;

  const taskDistribution = [
    { label: 'Completed', count: completedTasks, color: '#218653' },
    { label: 'In Progress', count: inProgressTasks, color: '#075B78' },
    { label: 'Ack Pending', count: ackPendingTasks, color: '#D99521' },
    { label: 'Overdue', count: overdueTasks, color: '#C74343' },
    {
      label: 'Not Started',
      count: tasks.filter((t) => t.status === TaskStatus.NotStarted).length,
      color: '#68727D',
    },
  ];

  const maxDist = Math.max(1, ...taskDistribution.map((d) => d.count));

  const groupMetrics = groups.map((g) => ({
    id: g.id,
    name: g.name,
    category: g.category,
    members: g.memberIds.length,
    activities: g.activities.length,
    openTasks: tasks.filter(
      (t) => t.groupId === g.id && t.status !== TaskStatus.Completed
    ).length,
  }));

  const handleExportCsv = () => {
    const generatedAtIso = new Date().toISOString();
    const csv = buildOperationalReportCsv({
      churchName: activeChurch.name,
      generatedAtIso,
      leadersCount: leaders.length,
      groups,
      monthlyPlans,
      services,
      tasks,
      calendarEventsCount: calendarEvents.length,
      meetingsCount: meetings.length,
      savedSnapshots: reports,
    });
    triggerCsvDownload(csv, `${activeChurch.shortName}-operational-report-${generatedAtIso.slice(0, 10)}`);
    pushToast('CSV exported', 'Operational report downloaded safely.');
  };

  return (
    <div className="space-y-6 print:space-y-4">
      <div className="hidden print:block border-b border-[#E2E5E8] pb-3 mb-2">
        <p className="text-xs font-semibold text-[#075B78] uppercase tracking-wider">
          {activeChurch.name} · Operational Report
        </p>
        <p className="text-[11px] text-[#68727D] tabular-nums">
          Printed {new Date().toISOString().slice(0, 10)}
        </p>
      </div>
      <div className="print:hidden">
        <PageHeader
          contextLabel={`${activeChurch.name} · Ministry & Service Readiness`}
          title="Operational Ministry Reports"
          description="Track service planning readiness, task completion, leadership appointments, group activity, and meetings."
          actions={
            capabilities.canViewReports ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 whitespace-nowrap"
                >
                  <Download className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 whitespace-nowrap"
                >
                  <Printer className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                  Print Report
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSnapshotTitle(`${activeChurch.shortName} Operational Snapshot`);
                    setSnapshotOpen(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
                >
                  <Save className="w-4 h-4" />
                  Save Operational Snapshot
                </button>
              </div>
            ) : undefined
          }
        />
      </div>

      {/* Top Operational KPI Row */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] p-5">
          <div className="flex items-center justify-between text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
            <span className="font-semibold">Service Plan Coverage</span>
            <ClipboardList className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] print:text-[#075B78]" />
          </div>
          <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
            {weeklyAssignmentPct}%
          </p>
          <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563] tabular-nums">
            {assignedWeeklyCount} of {services.length} services with Weekly Leaders · {serviceReadinessPct}% checklist ready
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] p-5">
          <div className="flex items-center justify-between text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
            <span className="font-semibold">Task Completion Rate</span>
            <CheckCircle2 className="w-4 h-4 text-[#218653]" />
          </div>
          <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
            {taskCompletionPct}%
          </p>
          <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563] tabular-nums">
            {completedTasks} completed · {overdueTasks} overdue · {ackPendingTasks} awaiting ack
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] p-5">
          <div className="flex items-center justify-between text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
            <span className="font-semibold">Active Leadership Pool</span>
            <Users className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] print:text-[#075B78]" />
          </div>
          <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
            {leaders.length}
          </p>
          <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563] tabular-nums">
            {monthlyPlans.length} monthly plans · {groups.length} active church groups
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] p-5">
          <div className="flex items-center justify-between text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
            <span className="font-semibold">Events & Meetings</span>
            <Calendar className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] print:text-[#075B78]" />
          </div>
          <p className="mt-2 font-heading text-3xl font-bold tabular-nums text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
            {calendarEvents.length}
          </p>
          <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563] tabular-nums">
            Calendar items · {meetings.length} leadership council meetings
          </p>
        </div>
      </section>

      {/* Charts & Breakdowns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Task Status Bar Breakdown */}
        <section className="lg:col-span-6 rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
                Task Execution & Outstanding Duties
              </h2>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
                Distribution across all {tasks.length} tracked ministry assignments
              </p>
            </div>
            <BarChart3 className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] print:text-[#075B78]" />
          </div>

          <div className="space-y-3 pt-2">
            {taskDistribution.map((bar) => {
              const pct = tasks.length === 0 ? 0 : Math.round((bar.count / maxDist) * 100);
              return (
                <div key={bar.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
                      {bar.label}
                    </span>
                    <span className="font-mono font-semibold tabular-nums print:text-[#111318]">{bar.count}</span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-[#F5F6F7] dark:bg-[#111318] print:bg-[#E5E7EB] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${pct}%`, backgroundColor: bar.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Monthly Plans & Leadership Appointments */}
        <section className="lg:col-span-6 rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] p-5 space-y-4">
          <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
            Monthly Service Plan Readiness
          </h2>
          {monthlyPlans.length === 0 ? (
            <div className="py-6 text-center space-y-2">
              <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
                No monthly service plans created yet.
              </p>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
                Appoint a Monthly Leader or schedule services in the Monthly Planner to see readiness metrics here.
              </p>
              <button
                type="button"
                onClick={() => navigate('monthly-planning')}
                className="print:hidden mt-2 px-3.5 py-2 rounded-lg bg-[#075B78] text-white text-xs font-semibold hover:bg-[#043B50]"
              >
                Open Monthly Planner
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C] print:divide-[#D0D5DD]">
              {monthlyPlans.map((plan) => {
                const prefix = `${plan.year}-${String(plan.month).padStart(2, '0')}`;
                const planSvcs = services.filter(
                  (s) => s.monthlyPlanId === plan.id || s.date.startsWith(prefix)
                );
                const assigned = planSvcs.filter((s) => !!s.weeklyLeaderId).length;
                return (
                  <div key={plan.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <p className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
                        {getMonthName(plan.month, plan.year)}
                      </p>
                      <p className="text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
                        {plan.theme} · Status: <strong>{plan.publicationStatus}</strong>
                      </p>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <p className="font-semibold text-[#075B78] dark:text-[#4BA7C5] print:text-[#075B78]">
                        {assigned}/{planSvcs.length} Weekly Leads
                      </p>
                      <p className="text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
                        {plan.history.length} log entries
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Group Operational Activity Table */}
      <section className="rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD]">
          <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
            Ministry Group Activity & Open Duties
          </h2>
        </div>
        {groupMetrics.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={Users}
              title="No groups or ministries have been created yet."
              description="Create church groups to track team rosters, scheduled activities, and assigned duties."
              actionLabel="Open Church Groups"
              onAction={() => navigate('groups')}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs print:bg-white print:text-[#111318]">
              <thead className="bg-[#F5F6F7] dark:bg-[#111318] print:bg-[#F3F4F6] text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Church Group</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold text-right">Members</th>
                  <th className="px-4 py-3 font-semibold text-right">Scheduled Activities</th>
                  <th className="px-4 py-3 font-semibold text-right">Open Duties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C] print:divide-[#D0D5DD]">
                {groupMetrics.map((gm) => (
                  <tr key={gm.id}>
                    <td className="px-4 py-3 font-semibold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
                      {gm.name}
                    </td>
                    <td className="px-4 py-3 text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
                      {gm.category}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums print:text-[#111318]">{gm.members}</td>
                    <td className="px-4 py-3 text-right tabular-nums print:text-[#111318]">{gm.activities}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-[#075B78] dark:text-[#4BA7C5] print:text-[#075B78]">
                      {gm.openTasks}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Saved Operational Report Snapshots */}
      <section className="rounded-xl bg-white dark:bg-[#181C23] print:bg-white border border-[#E2E5E8] dark:border-[#2A303C] print:border-[#D0D5DD] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] print:text-[#075B78]" />
            <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">
              Saved Operational Report Snapshots
            </h2>
          </div>
          <span className="text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563] tabular-nums">
            {reports.length} saved
          </span>
        </div>

        {reports.length === 0 ? (
          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
            No operational snapshots archived yet. Save a snapshot to keep a historical readiness record for leadership review.
          </p>
        ) : (
          <>
            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C] print:divide-[#D0D5DD]">
              {reports.map((rpt) => (
                <div
                  key={rpt.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#111318] dark:text-[#FFFFFF] print:text-[#111318]">{rpt.title}</p>
                    <p className="text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563]">
                      Period: {rpt.periodLabel} · {rpt.summaryMetrics.totalServices} services ·{' '}
                      {rpt.summaryMetrics.completedTasks}/{rpt.summaryMetrics.totalTasks} tasks complete
                    </p>
                  </div>
                  <span className="text-[#68727D] dark:text-[#9BA3AE] print:text-[#4B5563] tabular-nums shrink-0">
                    {String(rpt.createdAt).slice(0, 10)}
                  </span>
                </div>
              ))}
            </div>
            {hasMoreReports && (
              <button
                type="button"
                disabled={isLoadingMoreReports}
                onClick={() => void loadMoreReports()}
                className="print:hidden w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 disabled:opacity-60"
              >
                {isLoadingMoreReports ? 'Loading older snapshots...' : 'Load More Snapshots'}
              </button>
            )}
          </>
        )}
      </section>

      <Modal
        open={snapshotOpen}
        onClose={() => setSnapshotOpen(false)}
        title="Save Operational Report Snapshot"
        subtitle="Archives current service readiness, task completion, and ministry coordination metrics"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setSnapshotOpen(false)}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="save-report-snapshot-form"
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
            >
              Save Snapshot
            </button>
          </>
        }
      >
        <form
          id="save-report-snapshot-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveOperationalReportSnapshot(snapshotTitle, snapshotPeriod);
            setSnapshotOpen(false);
          }}
        >
          <div>
            <label className="block text-xs font-semibold mb-1.5">Report Title</label>
            <input
              required
              value={snapshotTitle}
              onChange={(e) => setSnapshotTitle(e.target.value)}
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Reporting Period</label>
            <input
              required
              value={snapshotPeriod}
              onChange={(e) => setSnapshotPeriod(e.target.value)}
              placeholder="YYYY-MM"
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
