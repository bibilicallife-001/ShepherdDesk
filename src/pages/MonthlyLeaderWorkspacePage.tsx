import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Send,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { TaskStatus } from '../types/domain';
import {
  canAppointGuestLeaderInScope,
  canAppointWeeklyLeaderInScope,
  canUpdateTaskInScope,
  formatDayMonth,
  getMonthName,
} from '../utils/permissions';

export const MonthlyLeaderWorkspacePage: React.FC = () => {
  const {
    activeChurch,
    monthlyPlans,
    appointments,
    delegations,
    services,
    tasks,
    leaders,
    capabilities,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    getLeaderById,
    appointGuestLeader,
    revokeServiceAppointment,
    acknowledgeTask,
    updateTaskStatus,
    pushToast,
    navigate,
  } = useShepherdDesk();

  const [selectedPlanId, setSelectedPlanId] = useState(monthlyPlans[0]?.id || '');
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);
  const [guestModalServiceId, setGuestModalServiceId] = useState<string | null>(null);
  const [selectedGuestId, setSelectedGuestId] = useState('');
  const [guestDuties, setGuestDuties] = useState('');
  const [guestModalError, setGuestModalError] = useState('');

  const activePlan = useMemo(
    () => monthlyPlans.find((p) => p.id === selectedPlanId) || monthlyPlans[0],
    [monthlyPlans, selectedPlanId]
  );

  const monthlyLeader = getLeaderById(activePlan?.monthlyLeaderId);
  const overseer = getLeaderById(activeChurch.overseerId);

  const planServices = useMemo(() => {
    if (!activePlan) return [];
    const prefix = `${activePlan.year}-${String(activePlan.month).padStart(2, '0')}`;
    return services.filter((s) => s.monthlyPlanId === activePlan.id || s.date.startsWith(prefix));
  }, [services, activePlan]);

  const planServiceIds = new Set(planServices.map((s) => s.id));
  const delegatedTasks = tasks.filter(
    (t) =>
      (t.serviceId && planServiceIds.has(t.serviceId)) ||
      (activePlan?.monthlyLeaderId && t.assigningLeaderId === activePlan.monthlyLeaderId)
  );

  const awaitingAck = delegatedTasks.filter(
    (t) => t.status === TaskStatus.AcknowledgementPending
  );
  const incompleteTasks = delegatedTasks.filter(
    (t) => t.status !== TaskStatus.Completed && t.status !== TaskStatus.Cancelled
  );

  const guestLeaders = leaders.filter((l) => l.isGuest);
  const resolvedGuestId = selectedGuestId || guestLeaders[0]?.id || '';


  const canAppointWeeklyHere = canAppointWeeklyLeaderInScope({
    permanentPosition: effectivePermanentPosition,
    uid: actorUid || undefined,
    leaderId: currentDemoLeader?.id,
    plan: activePlan,
    appointments,
    delegations,
  });

  const canAppointGuestHere = canAppointGuestLeaderInScope({
    permanentPosition: effectivePermanentPosition,
    uid: actorUid || undefined,
    leaderId: currentDemoLeader?.id,
    plan: activePlan,
    appointments,
    delegations,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Delegated Monthly Coordination`}
        title="Monthly Leader Workspace"
        description="Coordinate weekly services, delegate duties to group and team leaders, track acknowledgements, and follow up on readiness."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {monthlyPlans.length > 0 && (
              <select
                aria-label="Select assigned monthly plan"
                value={activePlan?.id || ''}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3 py-2 min-h-[40px] text-xs font-semibold"
              >
                {monthlyPlans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {getMonthName(p.month, p.year)} — {p.publicationStatus}
                  </option>
                ))}
              </select>
            )}
            {capabilities.canAssignTasks && (
              <button
                type="button"
                onClick={() => setQuickAction('assign-task')}
                className="inline-flex items-center gap-2 rounded-lg bg-[#245BDB] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1D4BB8] whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Delegate Duty
              </button>
            )}
          </div>
        }
      />

      {!activePlan ? (
        <EmptyState
          icon={CalendarClock}
          title="No monthly leader has been appointed."
          description="Initialize a monthly cycle and appoint a Monthly Service Leader in the Monthly Planner to coordinate weekly services here."
          actionLabel={capabilities.canAppointMonthlyLeader ? 'Appoint Monthly Leader' : 'Open Monthly Planner'}
          onAction={() =>
            capabilities.canAppointMonthlyLeader
              ? setQuickAction('appoint-monthly')
              : navigate('monthly-planning')
          }
        />
      ) : (
        <>
          {/* Assigned Month & Delegated Authority Banner */}
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
              <div className="lg:col-span-7 flex items-start gap-4">
                {monthlyLeader ? (
                  <Avatar name={monthlyLeader.fullName} src={monthlyLeader.avatarUrl} size="lg" />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-[#EAF2FF] dark:bg-[#245BDB]/20 flex items-center justify-center text-[#245BDB] dark:text-[#60A5FA]">
                    <CalendarClock className="w-6 h-6" />
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                    {getMonthName(activePlan.month, activePlan.year)} · {activePlan.theme}
                  </p>
                  <h2 className="mt-0.5 font-heading text-lg font-bold text-[#26364A] dark:text-[#F1F5F9]">
                    {monthlyLeader ? `Monthly Leader: ${monthlyLeader.fullName}` : 'No monthly leader has been appointed.'}
                  </h2>
                  <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Operating under authority delegated by {overseer?.fullName || 'Church Overseer'}. {activePlan.notes}
                  </p>
                </div>
              </div>

              <div className="lg:col-span-5 grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-[#F5F8FC] dark:bg-[#0F172A] border border-[#DCE6F5] dark:border-[#27354D] p-3">
                  <span className="text-[#64748B] dark:text-[#94A3B8] block">Weekly Appointments</span>
                  <span className="mt-1 font-semibold text-[#26364A] dark:text-[#F1F5F9] inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#245BDB] dark:text-[#60A5FA]" />
                    {activePlan.delegatedWeeklyAuthority ? 'Authorized' : 'Overseer Only'}
                  </span>
                </div>
                <div className="rounded-lg bg-[#F5F8FC] dark:bg-[#0F172A] border border-[#DCE6F5] dark:border-[#27354D] p-3">
                  <span className="text-[#64748B] dark:text-[#94A3B8] block">Guest Leaders</span>
                  <span className="mt-1 font-semibold text-[#26364A] dark:text-[#F1F5F9] inline-flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-[#245BDB] dark:text-[#60A5FA]" />
                    {activePlan.allowGuestAppointmentByMonthlyLeader ? 'Permitted' : 'Approval Needed'}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Weekly Service Coordination */}
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D]">
              <div>
                <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                  Weekly Services Coordination
                </h2>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                  {planServices.length} services in cycle · {planServices.filter((s) => !s.weeklyLeaderId).length} awaiting Weekly Leader
                </p>
              </div>
              {canAppointWeeklyHere && (
                <button
                  type="button"
                  onClick={() => setQuickAction('appoint-weekly')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-3 py-1.5 text-xs font-semibold hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20"
                >
                  <UserCheck className="w-3.5 h-3.5 text-[#245BDB] dark:text-[#60A5FA]" />
                  Appoint Weekly Leader
                </button>
              )}
            </div>

            {planServices.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                  No services scheduled for this month yet.
                </p>
                <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Add services in the Monthly Planner or Weekly Services page to assign Weekly Service Leaders.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('monthly-planning')}
                  className="mt-4 px-3.5 py-2 rounded-lg bg-[#245BDB] text-white text-xs font-semibold hover:bg-[#1D4BB8]"
                >
                  Open Monthly Planner
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
                {planServices.map((svc) => {
                  const weeklyLead = getLeaderById(svc.weeklyLeaderId);
                  const guests = svc.guestLeaderIds.map((gid) => getLeaderById(gid)).filter(Boolean);
                  const done = svc.checklist.filter((c) => c.completed).length;
                  return (
                    <div
                      key={svc.id}
                      className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                          <span className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                            Week {svc.weekNumber} · {formatDayMonth(svc.date)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {svc.startTime}–{svc.endTime}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{svc.status}</span>
                        </div>
                        <h3 className="mt-1 font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                          {svc.title}
                        </h3>
                        <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          Weekly Leader: <strong className="text-[#26364A] dark:text-[#F1F5F9]">{weeklyLead?.fullName || 'Unassigned'}</strong>
                          {guests.length > 0 && ` · Guest: ${guests.map((g) => g?.fullName).join(', ')}`}
                          {' · '}Checklist {done}/{svc.checklist.length}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canAppointGuestHere && guestLeaders.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedGuestId(guestLeaders[0]?.id || '');
                              setGuestModalServiceId(svc.id);
                            }}
                            className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-3 py-1.5 text-xs font-medium hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20"
                          >
                            Assign Guest Leader
                          </button>
                        )}
                        {canAppointWeeklyHere && weeklyLead && (
                          <button
                            type="button"
                            onClick={() =>
                              revokeServiceAppointment(
                                svc.id,
                                'weekly',
                                undefined,
                                'Revoked from Monthly Leader Workspace'
                              )
                            }
                            className="rounded-lg border border-[#DC4545]/40 px-2.5 py-1.5 text-xs font-semibold text-[#DC4545] hover:bg-[#DC4545]/10"
                          >
                            Revoke Weekly
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => navigate('services', svc.id)}
                          className="rounded-lg bg-[#EAF2FF] dark:bg-[#245BDB]/20 px-3 py-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:bg-[#245BDB] hover:text-white transition-colors"
                        >
                          Coordinate Service
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Delegated Duties & Acknowledgement Tracker */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D] flex items-center justify-between">
                <div>
                  <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                    Delegated Tasks & Progress
                  </h2>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                    {incompleteTasks.length} active · {awaitingAck.length} awaiting acknowledgement
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('tasks')}
                  className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
                >
                  Open full board
                </button>
              </div>
              {delegatedTasks.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                    No tasks have been assigned yet.
                  </p>
                  <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Delegate duties to leaders or ministry teams for this monthly cycle.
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
                <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
                  {delegatedTasks.map((task) => {
                    const assignee = getLeaderById(task.assigneeId);
                    const canUpdateThisTask = canUpdateTaskInScope({
                      permanentPosition: effectivePermanentPosition,
                      uid: actorUid || undefined,
                      leaderId: currentDemoLeader?.id,
                      task,
                    });
                    return (
                      <div key={task.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9] truncate">
                            {task.title}
                          </p>
                          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                            {assignee?.fullName || 'Assignee'} · Due {task.deadline} · {task.status}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {task.status === TaskStatus.AcknowledgementPending ? (
                            canUpdateThisTask && (
                              <button
                                type="button"
                                onClick={() => acknowledgeTask(task.id)}
                                className="rounded-lg border border-[#E9A23B]/40 px-2.5 py-1.5 text-xs font-semibold text-[#E9A23B] hover:bg-[#E9A23B]/10"
                              >
                                Mark Ack
                              </button>
                            )
                          ) : task.status !== TaskStatus.Completed ? (
                            canUpdateThisTask && (
                              <button
                                type="button"
                                onClick={() => updateTaskStatus(task.id, TaskStatus.Completed)}
                                className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-2.5 py-1.5 text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20"
                              >
                                Complete
                              </button>
                            )
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-[#16A36A]" />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Acknowledgement & Follow-Up Panel */}
            <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-4">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-[#245BDB] dark:text-[#60A5FA]" />
                <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                  Follow-Up Queue
                </h2>
              </div>
              {awaitingAck.length === 0 && incompleteTasks.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  No pending follow-ups for this monthly cycle.
                </p>
              ) : (
                <div className="space-y-3">
                  {incompleteTasks.slice(0, 4).map((t) => {
                    const assignee = getLeaderById(t.assigneeId);
                    return (
                      <div
                        key={t.id}
                        className="rounded-lg bg-[#F5F8FC] dark:bg-[#0F172A] border border-[#DCE6F5] dark:border-[#27354D] p-3 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9] flex items-center gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 text-[#E9A23B] shrink-0" />
                            <span className="truncate">{t.title}</span>
                          </p>
                          <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                            {assignee?.fullName} · {t.status} · Due {t.deadline}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            pushToast(
                              'Follow-up reminder logged',
                              `Sent reminder to ${assignee?.fullName || 'assignee'} regarding "${t.title}".`,
                              'info'
                            )
                          }
                          className="shrink-0 inline-flex items-center gap-1 rounded-md border border-[#DCE6F5] dark:border-[#27354D] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20"
                        >
                          <Send className="w-3 h-3" />
                          Follow up
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {/* Assign Guest Leader Modal */}
      <Modal
        open={!!guestModalServiceId}
        onClose={() => {
          setGuestModalError('');
          setGuestModalServiceId(null);
        }}
        title="Appoint Guest Leader"
        subtitle="Temporary guest engagement permitted under Overseer delegation"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setGuestModalError('');
                setGuestModalServiceId(null);
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE6F5] dark:border-[#27354D] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (guestModalServiceId && resolvedGuestId) {
                  const res = appointGuestLeader(guestModalServiceId, resolvedGuestId, {
                    responsibilities: guestDuties.trim()
                      ? [guestDuties.trim()]
                      : ['Guest ministry assignment for scheduled service'],
                  });
                  if (!res.ok) {
                    setGuestModalError(res.error || 'Unable to assign Guest Leader.');
                    return;
                  }
                  setGuestDuties('');
                  setGuestModalError('');
                  setGuestModalServiceId(null);
                }
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#245BDB] text-white text-sm font-semibold hover:bg-[#1D4BB8]"
            >
              Confirm Guest
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {guestModalError && (
            <p className="text-xs font-semibold text-[#DC4545]">{guestModalError}</p>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1.5">Visiting / Guest Leader</label>
            <select
              value={resolvedGuestId}
              onChange={(e) => {
                setGuestModalError('');
                setSelectedGuestId(e.target.value);
              }}
              className="w-full rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-3 py-2 text-sm"
            >
              {guestLeaders.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.fullName} ({g.guestOrganization || 'Visiting'})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">
              Assigned Duties / Scope (Optional)
            </label>
            <input
              value={guestDuties}
              onChange={(e) => setGuestDuties(e.target.value)}
              placeholder="e.g., Guest Sermon & Service Ministration"
              className="w-full rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-3 py-2 text-sm"
            />
          </div>
        </div>
      </Modal>

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
      />
    </div>
  );
};
