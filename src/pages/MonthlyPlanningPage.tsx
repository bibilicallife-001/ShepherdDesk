import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  History,
  Plus,
  RotateCcw,
  Send,
  Shield,
  UserCheck,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { SERVICE_TYPE_PRESETS } from '../types/domain';
import {
  canAppointWeeklyLeaderInScope,
  canManageMonthlyPlanInScope,
  formatDayMonth,
  getMonthName,
} from '../utils/permissions';
import { isDateInMonthYear } from '../utils/validation';

export const MonthlyPlanningPage: React.FC = () => {
  const {
    activeChurch,
    leaders,
    monthlyPlans,
    appointments,
    delegations,
    services,
    capabilities,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    getLeaderById,
    ensureMonthlyPlan,
    appointMonthlyLeader,
    revokeMonthlyPlanDelegation,
    publishMonthlyPlan,
    appointWeeklyLeader,
    revokeServiceAppointment,
    createWeeklyService,
    navigate,
  } = useShepherdDesk();

  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');
  const [addServiceOpen, setAddServiceOpen] = useState(false);
  const [addServiceError, setAddServiceError] = useState('');
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [weeklyAssignError, setWeeklyAssignError] = useState('');
  const [chosenWeeklyLeaderId, setChosenWeeklyLeaderId] = useState(leaders[0]?.id || '');

  // New service form state
  const [svcTitle, setSvcTitle] = useState('');
  const [svcCategory, setSvcCategory] = useState(
    activeChurch.settings.serviceCategories[0] || SERVICE_TYPE_PRESETS[0]
  );
  const [svcDate, setSvcDate] = useState(now.toISOString().slice(0, 10));
  const [svcStart, setSvcStart] = useState('09:30');
  const [svcEnd, setSvcEnd] = useState('11:30');
  const [svcVenue, setSvcVenue] = useState(activeChurch.primaryVenue);

  useEffect(() => {
    setQuickAction(null);
    setConfirmPublishOpen(false);
    setRevokeModalOpen(false);
    setRevokeReason('');
    setAddServiceOpen(false);
    setAddServiceError('');
    setEditingServiceId(null);
    setWeeklyAssignError('');
    setChosenWeeklyLeaderId('');
    setSvcTitle('');
    setSvcCategory(activeChurch.settings.serviceCategories[0] || SERVICE_TYPE_PRESETS[0]);
    setSvcVenue(activeChurch.primaryVenue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChurch.id]);

  const activePlan = useMemo(
    () =>
      monthlyPlans.find(
        (p) => p.month === selectedMonth && p.year === selectedYear
      ),
    [monthlyPlans, selectedMonth, selectedYear]
  );

  const monthPrefix = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const monthServices = useMemo(
    () => services.filter((s) => s.date.startsWith(monthPrefix)),
    [services, monthPrefix]
  );

  const monthlyLeader = getLeaderById(activePlan?.monthlyLeaderId);
  const overseer = getLeaderById(activeChurch.overseerId);
  const eligiblePermanentLeaders = leaders.filter((l) => !l.isGuest);

  const shiftMonth = (delta: number) => {
    let m = selectedMonth + delta;
    let y = selectedYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setSelectedMonth(m);
    setSelectedYear(y);
  };

  const canManageActivePlan = canManageMonthlyPlanInScope({
    permanentPosition: effectivePermanentPosition,
    uid: actorUid || undefined,
    leaderId: currentDemoLeader?.id,
    plan: activePlan,
    appointments,
    delegations,
  });

  const canAppointWeeklyHere =
    capabilities.canAppointMonthlyLeader ||
    canAppointWeeklyLeaderInScope({
      permanentPosition: effectivePermanentPosition,
      uid: actorUid || undefined,
      leaderId: currentDemoLeader?.id,
      plan: activePlan,
      appointments,
      delegations,
    });

  const yearOptions = [
    now.getFullYear() - 1,
    now.getFullYear(),
    now.getFullYear() + 1,
    now.getFullYear() + 2,
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Monthly Service Schedule`}
        title="Monthly Service Planner"
        description="Select a month to appoint the Monthly Service Leader, assign Weekly Service Leaders, and publish the monthly service plan."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {capabilities.canAppointMonthlyLeader && activePlan && activePlan.publicationStatus !== 'Published' && (
              <button
                type="button"
                onClick={() => setConfirmPublishOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] transition-colors whitespace-nowrap"
              >
                <Send className="w-4 h-4" />
                Publish Monthly Plan
              </button>
            )}
            {(capabilities.canAppointMonthlyLeader || canManageActivePlan) && (
              <button
                type="button"
                onClick={() => {
                  setAddServiceError('');
                  setSvcDate(`${monthPrefix}-01`);
                  setAddServiceOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 whitespace-nowrap"
              >
                <Plus className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                Add Service
              </button>
            )}
          </div>
        }
      />

      {/* Month Selector & Publication Status Strip */}
      <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            aria-label="Previous month"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2">
            <select
              aria-label="Select month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-2 text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]"
            >
              {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                <option key={m} value={m}>
                  {getMonthName(m, selectedYear).split(' ')[0]}
                </option>
              ))}
            </select>
            <select
              aria-label="Select year"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-2 text-sm font-semibold tabular-nums text-[#111318] dark:text-[#FFFFFF]"
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            aria-label="Next month"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
            Services scheduled: <strong className="text-[#111318] dark:text-[#FFFFFF]">{monthServices.length}</strong>
          </span>
          <span aria-hidden="true" className="text-[#E2E5E8] dark:text-[#2A303C]">|</span>
          <span
            className={`font-semibold inline-flex items-center gap-1.5 ${
              activePlan?.publicationStatus === 'Published'
                ? 'text-[#218653]'
                : 'text-[#D99521]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            Plan Status: {activePlan ? activePlan.publicationStatus : 'Not Initialized'}
          </span>
          {activePlan?.publishedAt && (
            <span className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
              Published {activePlan.publishedAt}
            </span>
          )}
        </div>
      </div>

      {/* Monthly Leader Appointment Card */}
      <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/20 text-[#075B78] dark:text-[#4BA7C5] flex items-center justify-center shrink-0">
              <CalendarClock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                Monthly Service Leader · {getMonthName(selectedMonth, selectedYear)}
              </p>
              {monthlyLeader ? (
                <div className="mt-2 flex items-center gap-3">
                  <Avatar name={monthlyLeader.fullName} src={monthlyLeader.avatarUrl} size="md" />
                  <div>
                    <h2 className="font-heading text-lg font-bold text-[#111318] dark:text-[#FFFFFF]">
                      {monthlyLeader.fullName}
                    </h2>
                    <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                      Permanent Office: {monthlyLeader.permanentPosition} · Appointed by {overseer?.fullName || 'Church Overseer'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mt-1">
                  <h2 className="font-heading text-lg font-bold text-[#111318] dark:text-[#FFFFFF]">
                    No monthly leader has been appointed.
                  </h2>
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                    Appoint the Church Overseer, an Assistant Pastor, or an eligible Minister to oversee {getMonthName(selectedMonth, selectedYear)}.
                  </p>
                </div>
              )}

              {activePlan && (
                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  <span className="inline-flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />
                    Weekly appointment authority:{' '}
                    <strong className="text-[#111318] dark:text-[#FFFFFF]">
                      {activePlan.delegatedWeeklyAuthority ? 'Delegated to Monthly Leader' : 'Retained by Overseer'}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Guest leader permission:{' '}
                    <strong className="text-[#111318] dark:text-[#FFFFFF]">
                      {activePlan.allowGuestAppointmentByMonthlyLeader ? 'Permitted' : 'Overseer Approval Required'}
                    </strong>
                  </span>
                </div>
              )}
            </div>
          </div>

          {capabilities.canAppointMonthlyLeader && (
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {overseer && activePlan?.monthlyLeaderId !== overseer.id && (
                <button
                  type="button"
                  onClick={() => {
                    const plan = ensureMonthlyPlan(selectedMonth, selectedYear, undefined, { deferPersist: true });
                    appointMonthlyLeader(
                      plan.id,
                      overseer.id,
                      true,
                      activeChurch.settings.allowMonthlyLeaderGuestAppointment,
                      {
                        month: plan.month,
                        year: plan.year,
                        theme: plan.theme,
                      }
                    );
                  }}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 whitespace-nowrap"
                >
                  Appoint Self (Overseer)
                </button>
              )}
              <button
                type="button"
                onClick={() => setQuickAction('appoint-monthly')}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-xs font-semibold hover:bg-[#043B50] whitespace-nowrap"
              >
                {monthlyLeader ? 'Change / Edit Appointment' : 'Appoint Monthly Leader'}
              </button>
              {capabilities.canRevokeDelegations &&
                activePlan &&
                (activePlan.monthlyLeaderId ||
                  activePlan.delegatedWeeklyAuthority ||
                  activePlan.allowGuestAppointmentByMonthlyLeader) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRevokeReason('');
                      setRevokeModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[#C74343]/40 text-[#C74343] text-xs font-semibold hover:bg-[#C74343]/10 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Manage / Revoke Delegation
                  </button>
                )}
            </div>
          )}
        </div>
      </section>

      {/* Weekly Appointment Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
            Weekly Service Schedule & Appointments
          </h2>
          <span className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
            {monthServices.filter((s) => !!s.weeklyLeaderId).length}/{monthServices.length} assigned
          </span>
        </div>

        {monthServices.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title={`No services scheduled for ${getMonthName(selectedMonth, selectedYear)} yet.`}
            description="Add a Sunday or midweek service to begin appointing weekly service leaders and readiness checklists."
            actionLabel={
              capabilities.canAppointMonthlyLeader || canManageActivePlan
                ? 'Schedule Service'
                : undefined
            }
            onAction={() => {
              setSvcDate(`${monthPrefix}-06`);
              setAddServiceOpen(true);
            }}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {monthServices.map((svc) => {
              const weeklyLead = getLeaderById(svc.weeklyLeaderId);
              const doneChecklist = svc.checklist.filter((c) => c.completed).length;
              return (
                <div
                  key={svc.id}
                  className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                        {formatDayMonth(svc.date)} · {svc.startTime}–{svc.endTime}
                      </span>
                      <span
                        className={`font-semibold ${
                          svc.appointmentStatus === 'Confirmed'
                            ? 'text-[#218653]'
                            : svc.appointmentStatus === 'Pending Confirmation'
                            ? 'text-[#D99521]'
                            : 'text-[#C74343]'
                        }`}
                      >
                        {svc.appointmentStatus}
                      </span>
                    </div>

                    <h3 className="mt-1.5 font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                      {svc.title}
                    </h3>
                    <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                      {svc.category} · {svc.venue}
                    </p>

                    <div className="mt-4 pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between gap-3">
                      {weeklyLead ? (
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar name={weeklyLead.fullName} src={weeklyLead.avatarUrl} size="sm" />
                          <div className="min-w-0">
                            <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                              Weekly Service Leader
                            </p>
                            <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                              {weeklyLead.fullName}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                            Weekly Service Leader
                          </p>
                          <p className="text-xs font-semibold text-[#D99521]">
                            Unassigned
                          </p>
                        </div>
                      )}

                      <span className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums shrink-0">
                        Checklist {doneChecklist}/{svc.checklist.length}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C]">
                    <button
                      type="button"
                      onClick={() => navigate('services', svc.id)}
                      className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
                    >
                      Open Service Workspace →
                    </button>
                    {canAppointWeeklyHere && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setWeeklyAssignError('');
                            setEditingServiceId(svc.id);
                            setChosenWeeklyLeaderId(
                              svc.weeklyLeaderId || eligiblePermanentLeaders[0]?.id || ''
                            );
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-1.5 text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                        >
                          <UserCheck className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />
                          {weeklyLead ? 'Replace Lead' : 'Appoint Weekly Lead'}
                        </button>
                        {weeklyLead && (
                          <button
                            type="button"
                            onClick={() =>
                              revokeServiceAppointment(
                                svc.id,
                                'weekly',
                                undefined,
                                'Revoked from Monthly Service Planner'
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#C74343]/40 px-2.5 py-1.5 text-xs font-semibold text-[#C74343] hover:bg-[#C74343]/10"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Appointment History Log */}
      <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
        <div className="flex items-center gap-2 mb-3">
          <History className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
          <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
            Appointment & Publication History
          </h2>
        </div>
        {!activePlan || activePlan.history.length === 0 ? (
          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
            No appointment events recorded for {getMonthName(selectedMonth, selectedYear)} yet.
          </p>
        ) : (
          <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
            {activePlan.history.map((item) => (
              <div key={item.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                <div>
                  <span className="font-semibold text-[#111318] dark:text-[#FFFFFF]">
                    {item.action}:
                  </span>{' '}
                  <span className="text-[#075B78] dark:text-[#4BA7C5] font-medium">
                    {item.targetName}
                  </span>
                  {item.note && (
                    <span className="text-[#68727D] dark:text-[#9BA3AE]"> — {item.note}</span>
                  )}
                </div>
                <div className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums shrink-0">
                  By {item.actorName} · {item.timestamp}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Appoint Weekly Leader Modal for Selected Service */}
      <Modal
        open={!!editingServiceId}
        onClose={() => {
          setWeeklyAssignError('');
          setEditingServiceId(null);
        }}
        title="Appoint Weekly Service Leader"
        subtitle="Select an eligible leader for this scheduled service"
        size="sm"
        footer={
          eligiblePermanentLeaders.length > 0 ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setWeeklyAssignError('');
                  setEditingServiceId(null);
                }}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (editingServiceId && chosenWeeklyLeaderId) {
                    const res = appointWeeklyLeader(editingServiceId, chosenWeeklyLeaderId);
                    if (!res.ok) {
                      setWeeklyAssignError(
                        res.error || 'Unable to appoint Weekly Service Leader.'
                      );
                      return;
                    }
                    setWeeklyAssignError('');
                    setEditingServiceId(null);
                  }
                }}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
              >
                Save Appointment
              </button>
            </>
          ) : null
        }
      >
        {eligiblePermanentLeaders.length === 0 ? (
          <div className="rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/15 border border-[#E2E5E8] dark:border-[#075B78]/30 p-4 space-y-3">
            <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
              No leaders have been added yet.
            </p>
            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Add at least one leader in the Leadership Directory before assigning Weekly Service Leadership.
            </p>
            <button
              type="button"
              onClick={() => {
                setWeeklyAssignError('');
                setEditingServiceId(null);
                setQuickAction('add-leader');
              }}
              className="px-3.5 py-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] text-white text-xs font-semibold"
            >
              Add First Leader
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {weeklyAssignError && (
              <p className="text-xs font-semibold text-[#C74343]">{weeklyAssignError}</p>
            )}
            <div>
              <label className="block text-xs font-semibold mb-1.5">Weekly Service Leader</label>
              <select
                value={chosenWeeklyLeaderId}
                onChange={(e) => {
                  setWeeklyAssignError('');
                  setChosenWeeklyLeaderId(e.target.value);
                }}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              >
                {eligiblePermanentLeaders.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.fullName} — {l.permanentPosition}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </Modal>

      {/* Add Service Modal */}
      <Modal
        open={addServiceOpen}
        onClose={() => {
          setAddServiceError('');
          setAddServiceOpen(false);
        }}
        title={`Add Service to ${getMonthName(selectedMonth, selectedYear)}`}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setAddServiceError('');
                setAddServiceOpen(false);
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="add-monthly-service-form"
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
            >
              Create Service
            </button>
          </>
        }
      >
        <form
          id="add-monthly-service-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!svcTitle.trim()) {
              setAddServiceError('Service title is required.');
              return;
            }
            if (!isDateInMonthYear(svcDate, selectedMonth, selectedYear)) {
              setAddServiceError(
                `Service date must fall within ${getMonthName(selectedMonth, selectedYear)}.`
              );
              return;
            }
            const plan = ensureMonthlyPlan(selectedMonth, selectedYear);
            const created = createWeeklyService({
              monthlyPlanId: plan.id,
              weekNumber: monthServices.length + 1,
              title: svcTitle.trim(),
              category: svcCategory,
              date: svcDate,
              startTime: svcStart,
              endTime: svcEnd,
              venue: svcVenue.trim() || activeChurch.primaryVenue || 'Main Venue',
              monthlyLeaderId: plan.monthlyLeaderId || '',
              monthlyLeaderUid: plan.monthlyLeaderUid || '',
              guestLeaderIds: [],
              assignedGroupIds: [],
              description: `${svcCategory} scheduled under ${getMonthName(selectedMonth, selectedYear)} plan.`,
              checklist: [],
              status: 'Scheduled',
              appointmentStatus: 'Unassigned',
            });
            if (!created) {
              setAddServiceError(
                'Unable to schedule service. Check month bounds, time order, and authorization.'
              );
              return;
            }
            setAddServiceError('');
            setSvcTitle('');
            setAddServiceOpen(false);
          }}
        >
          {addServiceError && (
            <p className="text-xs font-semibold text-[#C74343]">{addServiceError}</p>
          )}
          <div>
            <span className="block text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE] mb-1.5">
              Quick Service Presets
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SERVICE_TYPE_PRESETS.slice(0, 5).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setSvcTitle(preset);
                    setSvcCategory(preset);
                  }}
                  className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1 text-[11px] font-medium hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Service Title *</label>
            <input
              required
              value={svcTitle}
              onChange={(e) => {
                setAddServiceError('');
                setSvcTitle(e.target.value);
              }}
              placeholder="Enter service title"
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Service Category</label>
              <select
                value={svcCategory}
                onChange={(e) => setSvcCategory(e.target.value)}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              >
                {activeChurch.settings.serviceCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Date</label>
              <input
                type="date"
                required
                value={svcDate}
                onChange={(e) => setSvcDate(e.target.value)}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Start</label>
              <input
                type="time"
                value={svcStart}
                onChange={(e) => setSvcStart(e.target.value)}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">End</label>
              <input
                type="time"
                value={svcEnd}
                onChange={(e) => setSvcEnd(e.target.value)}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-semibold mb-1.5">Venue</label>
              <input
                value={svcVenue}
                onChange={(e) => setSvcVenue(e.target.value)}
                placeholder="Venue"
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Revoke Delegation / Monthly Appointment Modal */}
      <Modal
        open={revokeModalOpen}
        onClose={() => setRevokeModalOpen(false)}
        title="Revoke Monthly Delegation or Appointment"
        subtitle={`Update delegated authority for ${getMonthName(selectedMonth, selectedYear)}`}
        size="sm"
        footer={
          <button
            type="button"
            onClick={() => setRevokeModalOpen(false)}
            className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
          >
            Close
          </button>
        }
      >
        {activePlan && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Reason / Audit Note (Optional)
              </label>
              <input
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Reason for updating or revoking authority"
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>

            <div className="space-y-2.5">
              {activePlan.delegatedWeeklyAuthority && (
                <button
                  type="button"
                  onClick={() => {
                    revokeMonthlyPlanDelegation(activePlan.id, {
                      revokeWeeklyAuthority: true,
                      reason:
                        revokeReason.trim() ||
                        'Weekly leader appointment delegation revoked by Church Overseer.',
                    });
                    setRevokeModalOpen(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-lg border border-[#D99521]/50 hover:bg-[#D99521]/10 text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]"
                >
                  Revoke Weekly Appointment Authority
                  <span className="block font-normal text-[#68727D] dark:text-[#9BA3AE] mt-0.5">
                    Monthly Leader keeps coordination role; Weekly Leader appointments return exclusively to Overseer.
                  </span>
                </button>
              )}

              {activePlan.allowGuestAppointmentByMonthlyLeader && (
                <button
                  type="button"
                  onClick={() => {
                    revokeMonthlyPlanDelegation(activePlan.id, {
                      revokeGuestAuthority: true,
                      reason:
                        revokeReason.trim() ||
                        'Guest leader appointment permission revoked by Church Overseer.',
                    });
                    setRevokeModalOpen(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-lg border border-[#D99521]/50 hover:bg-[#D99521]/10 text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]"
                >
                  Revoke Guest Leader Appointment Permission
                  <span className="block font-normal text-[#68727D] dark:text-[#9BA3AE] mt-0.5">
                    Requires direct Church Overseer approval for guest engagements.
                  </span>
                </button>
              )}

              {activePlan.monthlyLeaderId && (
                <button
                  type="button"
                  onClick={() => {
                    revokeMonthlyPlanDelegation(activePlan.id, {
                      clearMonthlyLeader: true,
                      reason:
                        revokeReason.trim() ||
                        'Monthly Service Leader appointment revoked by Church Overseer.',
                    });
                    setRevokeModalOpen(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-lg border border-[#C74343]/50 hover:bg-[#C74343]/10 text-xs font-semibold text-[#C74343]"
                >
                  Revoke Entire Monthly Leader Appointment
                  <span className="block font-normal text-[#68727D] dark:text-[#9BA3AE] mt-0.5">
                    Clears current Monthly Service Leader and revokes all delegated plan permissions.
                  </span>
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmPublishOpen}
        title={`Publish ${getMonthName(selectedMonth, selectedYear)} Service Plan?`}
        description="Publishing makes all weekly service schedules, assigned Weekly Service Leaders, and preparation responsibilities visible across every ministry workspace."
        confirmLabel="Publish Plan"
        onConfirm={() => {
          if (activePlan) publishMonthlyPlan(activePlan.id);
        }}
        onCancel={() => setConfirmPublishOpen(false)}
      />

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
        defaultMonth={selectedMonth}
        defaultYear={selectedYear}
      />
    </div>
  );
};
