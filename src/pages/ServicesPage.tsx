import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckSquare,
  ClipboardList,
  Clock,
  MapPin,
  Plus,
  Square,
  UserCheck,
  UsersRound,
  X,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import {
  PermanentPosition,
  SERVICE_TYPE_PRESETS,
  WeeklyService,
} from '../types/domain';
import {
  canAppointGuestLeaderInScope,
  canAppointWeeklyLeaderInScope,
  canEditServiceInScope,
  canManageMonthlyPlanInScope,
  formatDayMonth,
} from '../utils/permissions';

export const ServicesPage: React.FC = () => {
  const {
    activeChurch,
    services,
    monthlyPlans,
    appointments,
    delegations,
    leaders,
    groups,
    tasks,
    capabilities,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    isGuestUser,
    getLeaderById,
    getGroupById,
    ensureMonthlyPlan,
    createWeeklyService,
    appointGuestLeader,
    revokeServiceAppointment,
    updateService,
    toggleServiceChecklistItem,
    addServiceChecklistItem,
    selectedRecordId,
    clearSelectedRecord,
    navigate,
  } = useShepherdDesk();

  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    services.find((s) => s.status !== 'Completed')?.id || services[0]?.id || ''
  );
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [newCheckLabel, setNewCheckLabel] = useState('');
  const [newCheckGroupId, setNewCheckGroupId] = useState('');
  const [guestToAddId, setGuestToAddId] = useState('');
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);

  // Schedule Service modal state
  const [createServiceOpen, setCreateServiceOpen] = useState(false);
  const [createServiceError, setCreateServiceError] = useState('');
  const [svcTitle, setSvcTitle] = useState('');
  const [svcCategory, setSvcCategory] = useState(
    activeChurch.settings.serviceCategories[0] || SERVICE_TYPE_PRESETS[0]
  );
  const [svcDate, setSvcDate] = useState(new Date().toISOString().slice(0, 10));
  const [svcStart, setSvcStart] = useState('09:30');
  const [svcEnd, setSvcEnd] = useState('11:30');
  const [svcVenue, setSvcVenue] = useState(activeChurch.primaryVenue || '');

  useEffect(() => {
    setSelectedServiceId('');
    setStatusFilter('ALL');
    setNewCheckLabel('');
    setNewCheckGroupId('');
    setGuestToAddId('');
    setQuickAction(null);
    setCreateServiceOpen(false);
    setCreateServiceError('');
    setSvcTitle('');
    setSvcCategory(activeChurch.settings.serviceCategories[0] || SERVICE_TYPE_PRESETS[0]);
    setSvcVenue(activeChurch.primaryVenue || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChurch.id]);

  useEffect(() => {
    if (selectedRecordId) {
      const found = services.find((s) => s.id === selectedRecordId);
      if (found) setSelectedServiceId(found.id);
      clearSelectedRecord();
    }
  }, [selectedRecordId, services, clearSelectedRecord]);

  const filteredServices = useMemo(
    () =>
      services.filter((s) =>
        statusFilter === 'ALL' ? true : s.status === statusFilter
      ),
    [services, statusFilter]
  );

  const activeService = useMemo(
    () =>
      services.find((s) => s.id === selectedServiceId) ||
      filteredServices[0] ||
      services[0],
    [services, filteredServices, selectedServiceId]
  );

  const serviceTasks = useMemo(
    () => (activeService ? tasks.filter((t) => t.serviceId === activeService.id) : []),
    [tasks, activeService]
  );

  const monthlyLead = getLeaderById(activeService?.monthlyLeaderId);
  const weeklyLead = getLeaderById(activeService?.weeklyLeaderId);
  const guestLeads = (activeService?.guestLeaderIds || [])
    .map((id) => getLeaderById(id))
    .filter(Boolean);
  const availableGuestLeaders = leaders.filter(
    (l) => l.isGuest && !(activeService?.guestLeaderIds || []).includes(l.id)
  );
  const activePlanForService = monthlyPlans.find((p) => p.id === activeService?.monthlyPlanId);

  const canCreateServiceHere =
    !isGuestUser &&
    (capabilities.canAppointMonthlyLeader ||
      canManageMonthlyPlanInScope({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        plan:
          activePlanForService ||
          monthlyPlans.find((p) =>
            canManageMonthlyPlanInScope({
              permanentPosition: effectivePermanentPosition,
              uid: actorUid || undefined,
              leaderId: currentDemoLeader?.id,
              plan: p,
              appointments,
              delegations,
            })
          ),
        appointments,
        delegations,
      }));

  const canEditActiveService = canEditServiceInScope({
    permanentPosition: effectivePermanentPosition,
    uid: actorUid || undefined,
    leaderId: currentDemoLeader?.id,
    service: activeService,
    plan: activePlanForService,
    appointments,
    delegations,
  });

  const canAppointWeeklyHere =
    !isGuestUser &&
    (capabilities.canAppointMonthlyLeader ||
      canAppointWeeklyLeaderInScope({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        plan: activePlanForService,
        appointments,
        delegations,
      }));

  const canAppointGuestHere =
    !isGuestUser &&
    canAppointGuestLeaderInScope({
      permanentPosition: effectivePermanentPosition,
      uid: actorUid || undefined,
      leaderId: currentDemoLeader?.id,
      plan: activePlanForService,
      appointments,
      delegations,
    });

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Weekly Service Operations`}
        title="Weekly Service Workspace"
        description="Inspect service leadership, assigned ministry teams, guest leaders, preparation checklists, and linked duties."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canCreateServiceHere && (
              <button
                type="button"
                onClick={() => setCreateServiceOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 whitespace-nowrap"
              >
                <Calendar className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                Schedule Service
              </button>
            )}
            {canAppointWeeklyHere && activeService && (
              <button
                type="button"
                onClick={() => setQuickAction('appoint-weekly')}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 whitespace-nowrap"
              >
                <UserCheck className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                Appoint Weekly Lead
              </button>
            )}
            {capabilities.canAssignTasks && (
              <button
                type="button"
                onClick={() => setQuickAction('assign-task')}
                className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Assign Service Duty
              </button>
            )}
          </div>
        }
      />

      {services.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No weekly services have been scheduled yet."
          description="Schedule your first Sunday, midweek, or special service to assign weekly leaders, ministry teams, and readiness checklists."
          actionLabel={canCreateServiceHere ? 'Schedule First Service' : undefined}
          onAction={canCreateServiceHere ? () => setCreateServiceOpen(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Service List */}
          <aside className="lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                Scheduled Services ({filteredServices.length})
              </h2>
              <select
                aria-label="Filter services by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="ALL">All Statuses</option>
                <option value="Draft">Draft</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Confirmed">Confirmed</option>
                <option value="Completed">Completed</option>
              </select>
            </div>

            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] divide-y divide-[#E2E5E8] dark:divide-[#2A303C] overflow-hidden">
              {filteredServices.length === 0 ? (
                <div className="p-4 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  No services match the selected status filter.
                </div>
              ) : (
                filteredServices.map((svc) => {
                  const isSelected = svc.id === activeService?.id;
                  const lead = getLeaderById(svc.weeklyLeaderId);
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => setSelectedServiceId(svc.id)}
                      className={`w-full text-left px-4 py-3.5 transition-colors ${
                        isSelected
                          ? 'bg-[#EAF3F6] dark:bg-[#075B78]/20'
                          : 'hover:bg-[#F5F6F7] dark:hover:bg-[#075B78]/10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                          {formatDayMonth(svc.date)}
                        </span>
                        <span className="text-[#68727D] dark:text-[#9BA3AE]">{svc.status}</span>
                      </div>
                      <p className="mt-1 font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] truncate">
                        {svc.title}
                      </p>
                      <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE] truncate">
                        {lead ? `Lead: ${lead.fullName}` : 'Unassigned Weekly Leader'}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Detailed Service Workspace */}
          <div className="lg:col-span-8 space-y-5">
            {activeService ? (
              <>
                <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#075B78] dark:text-[#4BA7C5] font-semibold">
                        <span>{activeService.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>Week {activeService.weekNumber}</span>
                      </div>
                      <h2 className="mt-1 font-heading text-xl font-bold text-[#111318] dark:text-[#FFFFFF]">
                        {activeService.title}
                      </h2>
                      <p className="mt-1.5 text-sm text-[#68727D] dark:text-[#9BA3AE]">
                        {activeService.description}
                      </p>
                    </div>

                    <div className="shrink-0">
                      <label className="block text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE] mb-1">
                        Service Status
                      </label>
                      <select
                        disabled={!canEditActiveService}
                        value={activeService.status}
                        onChange={(e) =>
                          updateService(activeService.id, {
                            status: e.target.value as WeeklyService['status'],
                          })
                        }
                        className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
                      >
                        <option value="Draft">Draft</option>
                        <option value="Scheduled">Scheduled</option>
                        <option value="Confirmed">Confirmed</option>
                        <option value="Completed">Completed</option>
                      </select>
                    </div>
                  </div>

                  {/* Metadata Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] text-xs">
                    <div className="flex items-center gap-2 text-[#111318] dark:text-[#E2E5E8]">
                      <Calendar className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] shrink-0" />
                      <span className="tabular-nums font-medium">{formatDayMonth(activeService.date)}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[#111318] dark:text-[#E2E5E8]">
                      <Clock className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] shrink-0" />
                      <span className="tabular-nums font-medium">
                        {activeService.startTime} – {activeService.endTime}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[#111318] dark:text-[#E2E5E8]">
                      <MapPin className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5] shrink-0" />
                      <span className="font-medium truncate">{activeService.venue}</span>
                    </div>
                  </div>

                  {/* Leadership Assignment Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C]">
                    <div className="rounded-lg bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-3.5">
                      <p className="text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE] mb-2">
                        Monthly Service Leader
                      </p>
                      {monthlyLead ? (
                        <div className="flex items-center gap-2.5">
                          <Avatar name={monthlyLead.fullName} src={monthlyLead.avatarUrl} size="sm" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#111318] dark:text-[#FFFFFF] truncate">
                              {monthlyLead.fullName}
                            </p>
                            <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
                              {monthlyLead.permanentPosition}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">Unassigned</p>
                      )}
                    </div>

                    <div className="rounded-lg bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-3.5">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <p className="text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE]">
                          Weekly Service Leader
                        </p>
                        {weeklyLead && canAppointWeeklyHere && (
                          <button
                            type="button"
                            onClick={() =>
                              revokeServiceAppointment(
                                activeService.id,
                                'weekly',
                                undefined,
                                'Revoked from Weekly Service Workspace'
                              )
                            }
                            className="text-[11px] font-semibold text-[#C74343] hover:underline"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                      {weeklyLead ? (
                        <div className="flex items-center gap-2.5">
                          <Avatar name={weeklyLead.fullName} src={weeklyLead.avatarUrl} size="sm" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#111318] dark:text-[#FFFFFF] truncate">
                              {weeklyLead.fullName}
                            </p>
                            <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
                              {weeklyLead.permanentPosition} · {activeService.appointmentStatus}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs font-semibold text-[#D99521]">
                          Not yet appointed
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Guest Leaders & Assigned Teams */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                    <div>
                      {isGuestUser ? (
                        <div className="rounded-lg bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-3.5 space-y-1.5">
                          <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]">
                            Guest Engagement Scope
                          </p>
                          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                            Your workspace access is limited strictly to this assigned service and your designated duties. Internal ministry directories and church governance remain restricted.
                          </p>
                        </div>
                      ) : (
                        <>
                          <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] mb-2">
                            Assigned Ministry Teams
                          </p>
                          {groups.length === 0 ? (
                            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                              No ministry groups created yet.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {groups.map((g) => {
                                const assigned = activeService.assignedGroupIds.includes(g.id);
                                return (
                                  <button
                                    key={g.id}
                                    type="button"
                                    disabled={!canEditActiveService}
                                    onClick={() => {
                                      const nextIds = assigned
                                        ? activeService.assignedGroupIds.filter((id) => id !== g.id)
                                        : [...activeService.assignedGroupIds, g.id];
                                      updateService(activeService.id, { assignedGroupIds: nextIds });
                                    }}
                                    className={`rounded-lg px-2.5 py-1 text-xs font-medium border transition-colors disabled:opacity-60 ${
                                      assigned
                                        ? 'bg-[#075B78] text-white border-[#075B78]'
                                        : 'bg-transparent text-[#68727D] dark:text-[#9BA3AE] border-[#E2E5E8] dark:border-[#2A303C] hover:border-[#075B78]'
                                    }`}
                                  >
                                    {g.name}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    <div>
                      <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] mb-2">
                        Guest Leaders & Visiting Speakers
                      </p>
                      {guestLeads.length === 0 ? (
                        <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                          No guest leaders assigned to this service.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {guestLeads.map((gl) =>
                            gl ? (
                              <div
                                key={gl.id}
                                className="flex items-center justify-between gap-2.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#EAF3F6]/50 dark:bg-[#075B78]/15 px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Avatar name={gl.fullName} size="xs" />
                                  <div className="min-w-0">
                                    <p className="font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                                      {gl.fullName}
                                    </p>
                                    <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
                                      {gl.guestOrganization || 'Visiting Minister'}
                                    </p>
                                  </div>
                                </div>
                                {canAppointGuestHere && (
                                  <button
                                    type="button"
                                    aria-label={`Remove guest leader ${gl.fullName}`}
                                    onClick={() =>
                                      revokeServiceAppointment(
                                        activeService.id,
                                        'guest',
                                        gl.id,
                                        'Removed from service guest roster'
                                      )
                                    }
                                    className="p-1 rounded hover:bg-[#C74343]/10 text-[#C74343] shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ) : null
                          )}
                        </div>
                      )}
                      {canAppointGuestHere && availableGuestLeaders.length > 0 && (
                        <div className="mt-2.5 flex items-center gap-2">
                          <select
                            aria-label="Select guest leader to assign"
                            value={guestToAddId || availableGuestLeaders[0]?.id || ''}
                            onChange={(e) => setGuestToAddId(e.target.value)}
                            className="flex-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                          >
                            {availableGuestLeaders.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.fullName}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const id = guestToAddId || availableGuestLeaders[0]?.id;
                              if (id) {
                                appointGuestLeader(activeService.id, id);
                                setGuestToAddId('');
                              }
                            }}
                            className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1.5 text-xs font-semibold text-[#075B78] hover:bg-[#EAF3F6] shrink-0"
                          >
                            Assign Guest
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Preparation Checklist */}
                <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                        Service Preparation Checklist
                      </h3>
                      <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                        {activeService.checklist.filter((c) => c.completed).length} of{' '}
                        {activeService.checklist.length} readiness items complete
                      </p>
                    </div>
                  </div>

                  {activeService.checklist.length === 0 ? (
                    <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                      No preparation items added yet. Use the form below to build the readiness checklist.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                      {activeService.checklist.map((item) => {
                        const grp = getGroupById(item.assignedGroupId);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={!canEditActiveService}
                            onClick={() => toggleServiceChecklistItem(activeService.id, item.id)}
                            className={`w-full text-left py-2.5 flex items-center justify-between gap-3 px-2 rounded-lg transition-colors ${
                              canEditActiveService
                                ? 'hover:bg-[#EAF3F6]/60 dark:hover:bg-[#075B78]/15'
                                : 'opacity-75 cursor-default'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              {item.completed ? (
                                <CheckSquare className="w-4 h-4 text-[#218653] shrink-0" />
                              ) : (
                                <Square className="w-4 h-4 text-[#68727D] shrink-0" />
                              )}
                              <span
                                className={`text-sm ${
                                  item.completed
                                    ? 'line-through text-[#68727D] dark:text-[#9BA3AE]'
                                    : 'text-[#111318] dark:text-[#FFFFFF]'
                                }`}
                              >
                                {item.label}
                              </span>
                            </span>
                            {grp && (
                              <span className="text-xs text-[#68727D] dark:text-[#9BA3AE] shrink-0">
                                {grp.name}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {canEditActiveService && (
                    <form
                      className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C]"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newCheckLabel.trim()) return;
                        addServiceChecklistItem(
                          activeService.id,
                          newCheckLabel.trim(),
                          newCheckGroupId || undefined
                        );
                        setNewCheckLabel('');
                      }}
                    >
                      <input
                        value={newCheckLabel}
                        onChange={(e) => setNewCheckLabel(e.target.value)}
                        placeholder="Add preparation checklist item..."
                        className="flex-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-2 text-xs"
                      />
                      <select
                        value={newCheckGroupId}
                        onChange={(e) => setNewCheckGroupId(e.target.value)}
                        className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-xs"
                      >
                        <option value="">Any Group</option>
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        className="rounded-lg bg-[#075B78] px-4 py-2 text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
                      >
                        Add Item
                      </button>
                    </form>
                  )}
                </div>

                {/* Linked Duties */}
                <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF] flex items-center gap-2">
                      <UsersRound className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                      Linked Service Duties ({serviceTasks.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => navigate('tasks')}
                      className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
                    >
                      Open Task Board
                    </button>
                  </div>
                  {serviceTasks.length === 0 ? (
                    <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                      No tasks specifically linked to this service yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                      {serviceTasks.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => navigate('tasks', t.id)}
                          className="w-full text-left py-2.5 flex items-center justify-between gap-3 hover:bg-[#EAF3F6]/60 dark:hover:bg-[#075B78]/15 px-2 rounded-lg"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                              {t.title}
                            </p>
                            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                              Assigned to {getLeaderById(t.assigneeId)?.fullName || 'Member'} · Due {t.deadline}
                            </p>
                          </div>
                          <span className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] shrink-0">
                            {t.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Schedule Service Modal */}
      <Modal
        open={createServiceOpen}
        onClose={() => {
          setCreateServiceError('');
          setCreateServiceOpen(false);
        }}
        title="Schedule Weekly Service"
        subtitle="Creates a service entry and syncs with the Monthly Plan & Calendar"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setCreateServiceError('');
                setCreateServiceOpen(false);
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="services-page-create-form"
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
            >
              Create Service
            </button>
          </>
        }
      >
        <form
          id="services-page-create-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!svcTitle.trim() || !svcDate) {
              setCreateServiceError('Service title and date are required.');
              return;
            }
            const [yStr, mStr] = svcDate.split('-');
            const fallbackNow = new Date();
            const plan = ensureMonthlyPlan(
              Number(mStr) || fallbackNow.getMonth() + 1,
              Number(yStr) || fallbackNow.getFullYear()
            );
            const created = createWeeklyService({
              monthlyPlanId: plan.id,
              weekNumber: services.length + 1,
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
              description: `${svcCategory} service coordination.`,
              checklist: [],
              status: 'Scheduled',
              appointmentStatus: 'Unassigned',
            });
            if (!created) {
              setCreateServiceError(
                'Unable to schedule service. Verify date falls inside the monthly cycle and time order is valid.'
              );
              return;
            }
            setSelectedServiceId(created.id);
            setCreateServiceError('');
            setSvcTitle('');
            setCreateServiceOpen(false);
          }}
        >
          {createServiceError && (
            <p className="text-xs font-semibold text-[#C74343]">{createServiceError}</p>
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
                setCreateServiceError('');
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
              <label className="block text-xs font-semibold mb-1.5">Date *</label>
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

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
        defaultServiceId={activeService?.id}
      />
    </div>
  );
};
