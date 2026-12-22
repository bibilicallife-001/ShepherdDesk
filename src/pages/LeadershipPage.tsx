import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  GitBranch,
  History,
  KeyRound,
  Mail,
  Phone,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { JoinRequestsPanel } from '../components/leadership/JoinRequestsPanel';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import {
  DELEGATED_AUTHORITY_METADATA,
  DelegatedAuthority,
  DelegationRecord,
  DelegationScopeType,
  LeaderProfile,
  LeadershipAppointment,
  PERMANENT_HIERARCHY_TIERS,
  PermanentPosition,
  TemporaryAppointmentType,
} from '../types/domain';
import {
  formatShortDate,
  getEffectiveDelegationStatus,
  getLeadershipAuthorityMatrix,
  getMonthName,
} from '../utils/permissions';

const inputCls =
  'w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-xs text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]';

export const LeadershipPage: React.FC = () => {
  const {
    activeChurch,
    leaders,
    groups,
    services,
    tasks,
    monthlyPlans,
    appointments,
    delegations,
    capabilities,
    effectivePermanentPosition,
    currentDemoLeader,
    getLeaderById,
    getGroupById,
    updateLeader,
    updateLeaderPermanentPosition,
    cancelOrRevokeAppointment,
    createDelegation,
    revokeDelegation,
    selectedRecordId,
    clearSelectedRecord,
    navigate,
  } = useShepherdDesk();

  const isOverseer = effectivePermanentPosition === PermanentPosition.ChurchOverseer;

  const [tab, setTab] = useState<
    'directory' | 'hierarchy' | 'delegations' | 'appointments' | 'positions' | 'requests'
  >('directory');

  useEffect(() => {
    if (!isOverseer && tab === 'requests') {
      setTab('directory');
    }
  }, [isOverseer, tab]);
  const [search, setSearch] = useState('');
  const [posFilter, setPosFilter] = useState<string>('ALL');
  const [selectedLeader, setSelectedLeader] = useState<LeaderProfile | null>(null);
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);

  // Leader permanent position editing state (Overseer only)
  const [editPosValue, setEditPosValue] = useState<PermanentPosition>(PermanentPosition.TeamMember);
  const [editTitleValue, setEditTitleValue] = useState('');
  const [editReportsToValue, setEditReportsToValue] = useState('');
  const [editPosError, setEditPosError] = useState('');
  const [confirmPosChangeOpen, setConfirmPosChangeOpen] = useState(false);

  // Delegation modal state
  const [delegateModalOpen, setDelegateModalOpen] = useState(false);
  const [delegateeId, setDelegateeId] = useState('');
  const [selectedAuthorities, setSelectedAuthorities] = useState<DelegatedAuthority[]>([
    'APPOINT_WEEKLY_LEADERS',
  ]);
  const [scopeType, setScopeType] = useState<DelegationScopeType>('Monthly Cycle');
  const [scopeId, setScopeId] = useState('');
  const [scopeLabel, setScopeLabel] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expiryDate, setExpiryDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [delegationNotes, setDelegationNotes] = useState('');
  const [allowSubdelegate, setAllowSubdelegate] = useState(false);
  const [delegationError, setDelegationError] = useState('');

  // Revoke delegation modal state
  const [revokingDelegation, setRevokingDelegation] = useState<DelegationRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  // Appointment filter & cancellation state
  const [apptTypeFilter, setApptTypeFilter] = useState<string>('ALL');
  const [apptStatusFilter, setApptStatusFilter] = useState<string>('ALL');
  const [revokingAppt, setRevokingAppt] = useState<LeadershipAppointment | null>(null);
  const [apptCancelReason, setApptCancelReason] = useState('');

  useEffect(() => {
    setSearch('');
    setPosFilter('ALL');
    setSelectedLeader(null);
    setQuickAction(null);
    setEditPosValue(PermanentPosition.TeamMember);
    setEditTitleValue('');
    setEditReportsToValue('');
    setEditPosError('');
    setConfirmPosChangeOpen(false);
    setDelegateModalOpen(false);
    setDelegateeId('');
    setScopeId('');
    setScopeLabel('');
    setDelegationNotes('');
    setAllowSubdelegate(false);
    setDelegationError('');
    setRevokingDelegation(null);
    setRevokeReason('');
    setApptTypeFilter('ALL');
    setApptStatusFilter('ALL');
    setRevokingAppt(null);
    setApptCancelReason('');
  }, [activeChurch.id]);

  useEffect(() => {
    if (selectedRecordId) {
      const match = leaders.find((l) => l.id === selectedRecordId);
      if (match) setSelectedLeader(match);
      clearSelectedRecord();
    }
  }, [selectedRecordId, leaders, clearSelectedRecord]);

  const filteredLeaders = useMemo(() => {
    return leaders.filter((l) => {
      const matchesPos = posFilter === 'ALL' || l.permanentPosition === posFilter;
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        l.fullName.toLowerCase().includes(q) ||
        l.permanentPosition.toLowerCase().includes(q) ||
        (l.customPositionTitle || '').toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q);
      return matchesPos && matchesSearch;
    });
  }, [leaders, posFilter, search]);

  const hierarchyTree = useMemo(() => {
    const permanent = leaders.filter((l) => !l.isGuest);
    const overseers = permanent.filter(
      (l) => l.permanentPosition === PermanentPosition.ChurchOverseer || !l.reportsToId
    );
    const getDirectReports = (managerId: string) =>
      permanent.filter((l) => l.reportsToId === managerId);
    return { overseers, getDirectReports, guests: leaders.filter((l) => l.isGuest) };
  }, [leaders]);

  useEffect(() => {
    if (selectedLeader) {
      setEditPosValue(selectedLeader.permanentPosition);
      setEditTitleValue(selectedLeader.customPositionTitle || '');
      setEditReportsToValue(selectedLeader.reportsToId || '');
      setEditPosError('');
    }
  }, [selectedLeader]);

  const nonGuestLeaders = useMemo(() => leaders.filter((l) => !l.isGuest), [leaders]);
  const eligibleDelegatees = useMemo(
    () => nonGuestLeaders.filter((l) => l.id !== currentDemoLeader?.id),
    [nonGuestLeaders, currentDemoLeader?.id]
  );

  const filteredAppointments = useMemo(() => {
    return appointments.filter((a) => {
      const matchType = apptTypeFilter === 'ALL' || a.appointmentType === apptTypeFilter;
      const matchStatus = apptStatusFilter === 'ALL' || a.status === apptStatusFilter;
      return matchType && matchStatus;
    });
  }, [appointments, apptTypeFilter, apptStatusFilter]);

  const authorityMatrix = useMemo(() => getLeadershipAuthorityMatrix(), []);

  const canCreateDelegationsHere =
    capabilities.canEditChurchSettings ||
    capabilities.canRevokeDelegations ||
    effectivePermanentPosition === PermanentPosition.AssistantPastor;

  const getLeaderActiveAppointments = (leaderId: string) => {
    const items: Array<{ label: string; period: string }> = [];
    monthlyPlans.forEach((p) => {
      if (p.monthlyLeaderId === leaderId) {
        items.push({
          label: `Monthly Service Leader (${p.theme})`,
          period: `${p.month}/${p.year}`,
        });
      }
    });
    services.forEach((s) => {
      if (s.weeklyLeaderId === leaderId && s.status !== 'Completed') {
        items.push({ label: `Weekly Leader · ${s.title}`, period: s.date });
      }
      if (s.guestLeaderIds.includes(leaderId)) {
        items.push({ label: `Guest Minister · ${s.title}`, period: s.date });
      }
    });
    return items;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Leadership Governance`}
        title="Leadership Directory & Hierarchy"
        description="Permanent leadership positions remain distinct from temporary monthly, weekly, and guest service appointments."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canCreateDelegationsHere && (
              <button
                type="button"
                onClick={() => {
                  setDelegationError('');
                  setDelegateeId(eligibleDelegatees[0]?.id || '');
                  setScopeLabel(`${activeChurch.shortName} Operational Scope`);
                  setTab('delegations');
                  setDelegateModalOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 transition-colors whitespace-nowrap"
              >
                <KeyRound className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                Delegate Authority
              </button>
            )}
            {capabilities.canCreateLeader ? (
              <button
                type="button"
                onClick={() => setQuickAction('add-leader')}
                className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                Add Leader
              </button>
            ) : null}
          </div>
        }
      />

      {/* Segmented View Switch */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#EAF3F6] dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] self-start">
          {(
            [
              { id: 'directory', label: 'Directory' },
              { id: 'hierarchy', label: 'Org Hierarchy' },
              { id: 'delegations', label: 'Delegations & Authority' },
              { id: 'appointments', label: 'Appointment History' },
              { id: 'positions', label: 'Authority Matrix' },
              ...(isOverseer ? ([{ id: 'requests', label: 'Join Requests' }] as const) : []),
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white dark:bg-[#075B78] text-[#075B78] dark:text-white shadow-sm'
                  : 'text-[#68727D] dark:text-[#9BA3AE] hover:text-[#111318] dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'directory' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-[#68727D] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by name or title..."
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] pl-9 pr-3 py-2 text-xs text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]"
              />
            </div>
            <select
              value={posFilter}
              onChange={(e) => setPosFilter(e.target.value)}
              aria-label="Filter by permanent position"
              className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-2 text-xs font-medium text-[#111318] dark:text-[#FFFFFF]"
            >
              <option value="ALL">All Positions</option>
              {Object.values(PermanentPosition).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Tab 1: Directory */}
      {tab === 'directory' && (
        <>
          {leaders.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No leaders have been added yet."
              description="Add permanent leadership profiles (Church Overseer, Assistant Pastors, Ministers, Group Leaders) or visiting Guest Leaders to organize this workspace."
              actionLabel={capabilities.canCreateLeader ? 'Add First Leader' : undefined}
              onAction={capabilities.canCreateLeader ? () => setQuickAction('add-leader') : undefined}
            />
          ) : filteredLeaders.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No matching leaders found"
              description="Adjust your search filter or add a new leader profile to this church workspace."
              actionLabel={capabilities.canCreateLeader ? 'Add Leader' : undefined}
              onAction={capabilities.canCreateLeader ? () => setQuickAction('add-leader') : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredLeaders.map((leader) => {
                const manager = getLeaderById(leader.reportsToId);
                const activeAppts = getLeaderActiveAppointments(leader.id);
                const leaderGroups = leader.groupIds
                  .map((gid) => getGroupById(gid)?.name)
                  .filter(Boolean);

                return (
                  <button
                    key={leader.id}
                    type="button"
                    onClick={() => setSelectedLeader(leader)}
                    className="text-left rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 hover:border-[#075B78] hover:bg-[#EAF3F6]/25 dark:hover:bg-[#075B78]/10 transition-colors flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-start gap-3.5">
                        <Avatar name={leader.fullName} src={leader.avatarUrl} size="lg" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                              {leader.permanentPosition}
                            </span>
                            <span
                              className={`text-[11px] font-medium ${
                                leader.activeStatus === 'Active'
                                  ? 'text-[#218653]'
                                  : leader.activeStatus === 'Visiting'
                                  ? 'text-[#D99521]'
                                  : 'text-[#68727D] dark:text-[#9BA3AE]'
                              }`}
                            >
                              {leader.activeStatus}
                            </span>
                          </div>
                          <h3 className="mt-0.5 font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF] truncate">
                            {leader.fullName}
                          </h3>
                          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] truncate">
                            {leader.customPositionTitle || leader.guestOrganization || 'Ministry Leadership'}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 pt-3.5 border-t border-[#E2E5E8] dark:border-[#2A303C] space-y-1.5 text-xs text-[#111318] dark:text-[#E2E5E8]">
                        <p className="truncate">
                          <span className="text-[#68727D] dark:text-[#9BA3AE]">Groups: </span>
                          {leaderGroups.length > 0 ? leaderGroups.join(' · ') : leader.isGuest ? 'Visiting Minister' : 'Unassigned'}
                        </p>
                        <p className="truncate">
                          <span className="text-[#68727D] dark:text-[#9BA3AE]">Reports to: </span>
                          {manager ? manager.fullName : leader.isGuest ? 'Overseer Invitation' : 'Top-Level Oversight'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C]">
                      <span className="font-medium text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                        {activeAppts.length > 0
                          ? `${activeAppts.length} active appointment${activeAppts.length > 1 ? 's' : ''}`
                          : 'No temporary appointment'}
                      </span>
                      <span className="text-[#68727D] dark:text-[#9BA3AE]">View profile →</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Tab 2: Organizational Hierarchy */}
      {tab === 'hierarchy' && (
        <div className="space-y-6">
          {/* Canonical Six-Tier Permanent Structure */}
          <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                  Six-Tier Church Leadership Hierarchy
                </h2>
                <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  Reporting lines organize ministry coordination and do not grant administrative privileges without explicit authority or delegation.
                </p>
              </div>
              <span className="text-[11px] font-semibold text-[#075B78] dark:text-[#E5C158] shrink-0">
                Church Overseer Apex
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {PERMANENT_HIERARCHY_TIERS.map((tier) => {
                const count = leaders.filter(
                  (l) => !l.isGuest && l.permanentPosition === tier.position
                ).length;
                return (
                  <div
                    key={tier.level}
                    className={`rounded-lg border p-3.5 ${
                      tier.level === 1
                        ? 'bg-[#EAF3F6]/70 dark:bg-[#075B78]/20 border-[#D4AF37]/60'
                        : 'bg-[#F5F6F7] dark:bg-[#111318] border-[#E2E5E8] dark:border-[#2A303C]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-[#075B78] dark:text-[#4BA7C5]">
                        Tier {tier.level}
                      </span>
                      <span className="tabular-nums font-semibold text-[#68727D] dark:text-[#9BA3AE]">
                        {count} assigned
                      </span>
                    </div>
                    <p className="mt-1 font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                      {tier.pluralTitle}
                    </p>
                    <p className="mt-1 text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                      {tier.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {leaders.length === 0 ? (
            <EmptyState
              icon={GitBranch}
              title="No leaders have been added yet."
              description="Once you add leadership profiles and reporting lines, the church organizational tree will appear here automatically."
              actionLabel={capabilities.canCreateLeader ? 'Add First Leader' : undefined}
              onAction={capabilities.canCreateLeader ? () => setQuickAction('add-leader') : undefined}
            />
          ) : (
            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
              <div className="flex items-center gap-2 mb-4">
                <GitBranch className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                  Reporting Relationships ({activeChurch.shortName})
                </h2>
              </div>

              <div className="space-y-5">
                {hierarchyTree.overseers.map((overseer) => {
                  const directTier2 = hierarchyTree.getDirectReports(overseer.id);
                  return (
                    <div key={overseer.id} className="space-y-3">
                      <button
                        type="button"
                        onClick={() => setSelectedLeader(overseer)}
                        className="w-full sm:w-auto flex items-center gap-3 rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/20 border border-[#075B78]/30 px-4 py-3 text-left hover:border-[#075B78] transition-colors"
                      >
                        <Avatar name={overseer.fullName} src={overseer.avatarUrl} size="md" />
                        <div>
                          <p className="text-[11px] font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                            {overseer.permanentPosition}
                          </p>
                          <p className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                            {overseer.fullName}
                          </p>
                        </div>
                      </button>

                      {directTier2.length > 0 && (
                        <div className="pl-4 sm:pl-8 border-l border-[#E2E5E8] dark:border-[#2A303C] space-y-4">
                          {directTier2.map((tier2) => {
                            const directTier3 = hierarchyTree.getDirectReports(tier2.id);
                            return (
                              <div key={tier2.id} className="space-y-2.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedLeader(tier2)}
                                  className="flex items-center gap-3 rounded-xl bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-2.5 text-left hover:border-[#075B78] transition-colors"
                                >
                                  <Avatar name={tier2.fullName} src={tier2.avatarUrl} size="sm" />
                                  <div>
                                    <p className="text-[11px] font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                                      {tier2.permanentPosition}
                                    </p>
                                    <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
                                      {tier2.fullName}
                                    </p>
                                  </div>
                                </button>

                                {directTier3.length > 0 && (
                                  <div className="pl-4 sm:pl-8 border-l border-[#E2E5E8] dark:border-[#2A303C] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                    {directTier3.map((tier3) => {
                                      const tier4 = hierarchyTree.getDirectReports(tier3.id);
                                      return (
                                        <div key={tier3.id} className="space-y-2">
                                          <button
                                            type="button"
                                            onClick={() => setSelectedLeader(tier3)}
                                            className="w-full flex items-center gap-2.5 rounded-lg bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 text-left hover:border-[#075B78]"
                                          >
                                            <Avatar name={tier3.fullName} src={tier3.avatarUrl} size="xs" />
                                            <div className="min-w-0">
                                              <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
                                                {tier3.permanentPosition}
                                              </p>
                                              <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                                                {tier3.fullName}
                                              </p>
                                            </div>
                                          </button>
                                          {tier4.map((t4) => (
                                            <button
                                              key={t4.id}
                                              type="button"
                                              onClick={() => setSelectedLeader(t4)}
                                              className="ml-4 w-[calc(100%-1rem)] flex items-center gap-2 rounded-lg bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-1.5 text-left hover:border-[#075B78]"
                                            >
                                              <Avatar name={t4.fullName} size="xs" />
                                              <div className="min-w-0">
                                                <p className="text-[10px] text-[#68727D] dark:text-[#9BA3AE]">
                                                  {t4.permanentPosition}
                                                </p>
                                                <p className="text-xs font-medium text-[#111318] dark:text-[#FFFFFF] truncate">
                                                  {t4.fullName}
                                                </p>
                                              </div>
                                            </button>
                                          ))}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {hierarchyTree.guests.length > 0 && (
            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
              <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                Visiting & Guest Leaders (Temporary Service Engagements)
              </h3>
              <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                Guest leaders receive temporary service appointments without altering permanent church hierarchy.
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                {hierarchyTree.guests.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedLeader(g)}
                    className="flex items-center gap-2.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3.5 py-2 text-left hover:border-[#075B78]"
                  >
                    <Avatar name={g.fullName} size="sm" />
                    <div>
                      <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]">
                        {g.fullName}
                      </p>
                      <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                        {g.guestOrganization || 'Visiting Minister'}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Delegations & Authority */}
      {tab === 'delegations' && (
        <div className="space-y-5">
          <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Scoped Authority Delegations
              </h2>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                Every delegation specifies the delegator, delegatee, scope, validity window, and revocation state. Subdelegation is blocked unless approved by the Church Overseer.
              </p>
            </div>
            {canCreateDelegationsHere && (
              <button
                type="button"
                onClick={() => {
                  setDelegationError('');
                  setDelegateeId(eligibleDelegatees[0]?.id || '');
                  setScopeLabel(`${activeChurch.shortName} Operational Scope`);
                  setDelegateModalOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] shrink-0"
              >
                <Plus className="w-4 h-4" />
                Create Delegation
              </button>
            )}
          </div>

          {delegations.length === 0 ? (
            <EmptyState
              icon={KeyRound}
              title="No active or historical delegations recorded."
              description="Delegate scoped operational authority—such as weekly service appointments or ministry coordination—with explicit expiry dates and immediate revocation control."
              actionLabel={canCreateDelegationsHere ? 'Delegate Authority' : undefined}
              onAction={
                canCreateDelegationsHere
                  ? () => {
                      setDelegationError('');
                      setDelegateeId(eligibleDelegatees[0]?.id || '');
                      setScopeLabel(`${activeChurch.shortName} Operational Scope`);
                      setDelegateModalOpen(true);
                    }
                  : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {delegations.map((del) => {
                const liveStatus = getEffectiveDelegationStatus(del);
                const statusColor =
                  liveStatus === 'Active'
                    ? 'text-[#218653]'
                    : liveStatus === 'Expired'
                    ? 'text-[#D99521]'
                    : 'text-[#C74343]';
                return (
                  <div
                    key={del.id}
                    className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                          {del.scopeType} · {del.scopeLabel}
                        </span>
                        <span className={`font-semibold ${statusColor}`}>{liveStatus}</span>
                      </div>

                      <div>
                        <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                          {del.delegateeName}
                        </h3>
                        <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                          Delegated by {del.delegatorName}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {del.authorities.map((auth) => {
                          const meta = DELEGATED_AUTHORITY_METADATA.find(
                            (m) => m.authority === auth
                          );
                          return (
                            <span
                              key={auth}
                              className="rounded-md border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-2 py-1 text-[11px] font-medium text-[#111318] dark:text-[#E2E5E8]"
                            >
                              {meta?.label || auth}
                            </span>
                          );
                        })}
                      </div>

                      <div className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums space-y-0.5 pt-1">
                        <p>
                          Validity: {formatShortDate(del.startDate)} – {formatShortDate(del.expiryDate)}
                        </p>
                        <p>
                          Subdelegation:{' '}
                          <strong className="text-[#111318] dark:text-[#FFFFFF]">
                            {del.overseerApprovedSubdelegation
                              ? 'Approved by Church Overseer'
                              : 'Blocked (Non-Transferable)'}
                          </strong>
                        </p>
                        {del.notes && <p className="pt-1 italic">{del.notes}</p>}
                        {del.revocationReason && (
                          <p className="text-[#C74343] pt-1">
                            Revoked: {del.revocationReason}
                          </p>
                        )}
                      </div>
                    </div>

                    {liveStatus === 'Active' &&
                      (capabilities.canRevokeDelegations ||
                        del.delegatorLeaderId === currentDemoLeader?.id) && (
                        <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeReason('');
                              setRevokingDelegation(del);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#C74343]/40 px-3 py-1.5 text-xs font-semibold text-[#C74343] hover:bg-[#C74343]/10"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Revoke Delegation
                          </button>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Temporary Appointments Ledger */}
      {tab === 'appointments' && (
        <div className="space-y-5">
          <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Temporary Appointments Ledger
              </h2>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                Monthly, Weekly, and Guest service appointments tracked with explicit validity windows and lifecycle states.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter appointments by type"
                value={apptTypeFilter}
                onChange={(e) => setApptTypeFilter(e.target.value)}
                className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-1.5 text-xs font-medium"
              >
                <option value="ALL">All Types</option>
                {Object.values(TemporaryAppointmentType).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter appointments by status"
                value={apptStatusFilter}
                onChange={(e) => setApptStatusFilter(e.target.value)}
                className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-1.5 text-xs font-medium"
              >
                <option value="ALL">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
                <option value="Revoked">Revoked</option>
                <option value="Replaced">Replaced</option>
              </select>
            </div>
          </div>

          {filteredAppointments.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="No matching temporary appointments found."
              description="Monthly Service Leader, Weekly Service Leader, and Guest Leader appointments appear here as schedules are assigned."
              actionLabel={
                capabilities.canAppointMonthlyLeader ? 'Open Monthly Planner' : undefined
              }
              onAction={
                capabilities.canAppointMonthlyLeader
                  ? () => navigate('monthly-planning')
                  : undefined
              }
            />
          ) : (
            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
              {filteredAppointments.map((appt) => {
                const canManageAppt =
                  appt.status === 'Active' &&
                  (capabilities.canAppointMonthlyLeader ||
                    (appt.appointmentType !== TemporaryAppointmentType.MonthlyServiceLeader &&
                      capabilities.canAppointWeeklyLeader));
                const statusColor =
                  appt.status === 'Active'
                    ? 'text-[#218653]'
                    : appt.status === 'Completed'
                    ? 'text-[#075B78] dark:text-[#4BA7C5]'
                    : appt.status === 'Cancelled' || appt.status === 'Revoked'
                    ? 'text-[#C74343]'
                    : 'text-[#68727D] dark:text-[#9BA3AE]';

                return (
                  <div
                    key={appt.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                          {appt.appointmentType}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${statusColor}`}>{appt.status}</span>
                        {appt.scopeLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#68727D] dark:text-[#9BA3AE]">
                              {appt.scopeLabel}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                        {appt.targetLeaderName}
                      </p>
                      <p className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                        Valid: {formatShortDate(appt.validFrom)}
                        {appt.validUntil ? ` – ${formatShortDate(appt.validUntil)}` : ''} · Appointed by {appt.appointedByName}
                      </p>
                      {appt.responsibilities && appt.responsibilities.length > 0 && (
                        <p className="text-[#68727D] dark:text-[#9BA3AE]">
                          Duties: {appt.responsibilities.join(' · ')}
                        </p>
                      )}
                      {(appt.revocationReason || appt.cancellationReason) && (
                        <p className="text-[#C74343]">
                          Note: {appt.cancellationReason || appt.revocationReason}
                        </p>
                      )}
                    </div>

                    {canManageAppt && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            cancelOrRevokeAppointment(
                              appt.id,
                              'Completed',
                              'Marked completed from Appointment Ledger'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1.5 font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#218653]" />
                          Complete
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setApptCancelReason('');
                            setRevokingAppt(appt);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#C74343]/40 px-2.5 py-1.5 font-semibold text-[#C74343] hover:bg-[#C74343]/10"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Revoke / Cancel
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Authority & Permission Matrix */}
      {tab === 'positions' && (
        <div className="space-y-6">
          <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#075B78] dark:text-[#4BA7C5]" />
                <div>
                  <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                    Leadership Authority & Permission Matrix
                  </h2>
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                    Permanent hierarchy positions, temporary appointments, and Guest access boundaries maintained consistently across your church workspace.
                  </p>
                </div>
              </div>
              {capabilities.canEditChurchSettings && (
                <button
                  type="button"
                  onClick={() => navigate('settings')}
                  className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline shrink-0"
                >
                  Configure Workspace Settings
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F5F6F7] dark:bg-[#111318] text-[#68727D] dark:text-[#9BA3AE]">
                  <tr>
                    <th className="px-3.5 py-3 font-semibold">Role / Tier</th>
                    <th className="px-3.5 py-3 font-semibold">Type</th>
                    <th className="px-3.5 py-3 font-semibold">Leadership Admin</th>
                    <th className="px-3.5 py-3 font-semibold">Monthly Planning</th>
                    <th className="px-3.5 py-3 font-semibold">Weekly Appointments</th>
                    <th className="px-3.5 py-3 font-semibold">Delegation Rights</th>
                    <th className="px-3.5 py-3 font-semibold">Groups & Tasks</th>
                    <th className="px-3.5 py-3 font-semibold">Reports & Settings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                  {authorityMatrix.map((row) => (
                    <tr key={row.roleLabel} className="align-top">
                      <td className="px-3.5 py-3 font-semibold text-[#111318] dark:text-[#FFFFFF] whitespace-nowrap">
                        {row.roleLabel}
                      </td>
                      <td className="px-3.5 py-3 text-[#075B78] dark:text-[#4BA7C5] font-medium whitespace-nowrap">
                        {row.tierType}
                      </td>
                      <td className="px-3.5 py-3 text-[#68727D] dark:text-[#9BA3AE]">
                        {row.permanentLeadershipAdmin}
                      </td>
                      <td className="px-3.5 py-3 text-[#68727D] dark:text-[#9BA3AE]">
                        {row.monthlyPlanning}
                      </td>
                      <td className="px-3.5 py-3 text-[#68727D] dark:text-[#9BA3AE]">
                        {row.weeklyAppointments}
                      </td>
                      <td className="px-3.5 py-3 text-[#68727D] dark:text-[#9BA3AE]">
                        {row.delegationRights}
                      </td>
                      <td className="px-3.5 py-3 text-[#68727D] dark:text-[#9BA3AE]">
                        {row.groupsAndTasks}
                      </td>
                      <td className="px-3.5 py-3 text-[#68727D] dark:text-[#9BA3AE]">
                        {row.reportsAndSettings}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
              <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                Your Current Effective Workspace Authority ({effectivePermanentPosition})
              </h3>
              <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                {capabilities.roleSummary}
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                {(
                  [
                    ['Appoint Monthly Leaders', capabilities.canAppointMonthlyLeader],
                    ['Appoint Weekly Leaders', capabilities.canAppointWeeklyLeader],
                    ['Publish Monthly Plan', capabilities.canPublishMonthlyPlan],
                    ['Manage Leader Profiles', capabilities.canCreateLeader],
                    ['Manage Ministry Groups', capabilities.canManageGroups],
                    ['Assign & Track Tasks', capabilities.canAssignTasks],
                    ['View Operational Reports', capabilities.canViewReports],
                    ['Edit Church Settings', capabilities.canEditChurchSettings],
                  ] as const
                ).map(([label, enabled]) => (
                  <div
                    key={label}
                    className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="text-[#111318] dark:text-[#E2E5E8]">{label}</span>
                    <span
                      className={`font-semibold ${
                        enabled ? 'text-[#218653]' : 'text-[#68727D] dark:text-[#9BA3AE]'
                      }`}
                    >
                      {enabled ? 'Granted' : 'Restricted'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                  Separation of Roles & Temporary Appointments
                </h3>
              </div>
              <div className="space-y-2.5 text-xs leading-relaxed text-[#68727D] dark:text-[#9BA3AE]">
                <p>
                  <strong className="text-[#111318] dark:text-[#FFFFFF]">Permanent Leadership Positions</strong> establish durable church governance across the six tiers led by the Church Overseer.
                </p>
                <p>
                  <strong className="text-[#111318] dark:text-[#FFFFFF]">Temporary Service Appointments</strong> designate Monthly Service Leaders, Weekly Service Leaders, and Guest Leaders for specific dates without altering permanent hierarchy tiers.
                </p>
                <p>
                  <strong className="text-[#111318] dark:text-[#FFFFFF]">Scoped Delegations</strong> grant time-bound, revocable authority without allowing unauthorized subdelegation.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'requests' && isOverseer && <JoinRequestsPanel />}

      {/* Leader Profile Detail Modal */}
      <Modal
        open={!!selectedLeader}
        onClose={() => setSelectedLeader(null)}
        title={selectedLeader?.fullName || 'Leader Profile'}
        subtitle={
          selectedLeader
            ? `${selectedLeader.permanentPosition}${
                selectedLeader.customPositionTitle ? ` · ${selectedLeader.customPositionTitle}` : ''
              }`
            : ''
        }
        size="lg"
      >
        {selectedLeader && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-[#E2E5E8] dark:border-[#2A303C]">
              <Avatar name={selectedLeader.fullName} src={selectedLeader.avatarUrl} size="xl" />
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                    {selectedLeader.permanentPosition}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Status: {selectedLeader.activeStatus}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Joined {formatShortDate(selectedLeader.joinedDate)}</span>
                </div>
                {selectedLeader.bio && (
                  <p className="text-sm text-[#111318] dark:text-[#E2E5E8]">
                    {selectedLeader.bio}
                  </p>
                )}
                <div className="flex flex-wrap gap-4 pt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />
                    {selectedLeader.email}
                  </span>
                  {selectedLeader.phone && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Phone className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />
                      {selectedLeader.phone}
                    </span>
                  )}
                </div>
              </div>

              {capabilities.canCreateLeader && (
                <select
                  aria-label="Update leader status"
                  value={selectedLeader.activeStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as LeaderProfile['activeStatus'];
                    updateLeader(selectedLeader.id, { activeStatus: nextStatus });
                    setSelectedLeader({ ...selectedLeader, activeStatus: nextStatus });
                  }}
                  className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="Active">Active</option>
                  <option value="On Leave">On Leave</option>
                  <option value="Visiting">Visiting</option>
                </select>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] mb-2">
                  Core Responsibilities
                </h3>
                <ul className="space-y-1.5 text-xs text-[#68727D] dark:text-[#9BA3AE] list-disc list-inside">
                  {selectedLeader.responsibilities.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>

                <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] mt-5 mb-2">
                  Church Groups & Ministries
                </h3>
                <div className="flex flex-wrap gap-2">
                  {groups
                    .filter(
                      (g) =>
                        g.leaderId === selectedLeader.id ||
                        g.assistantLeaderId === selectedLeader.id ||
                        g.memberIds.includes(selectedLeader.id)
                    )
                    .map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setSelectedLeader(null);
                          navigate('groups', g.id);
                        }}
                        className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1.5 text-xs font-medium hover:border-[#075B78] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                      >
                        {g.name}
                        {g.leaderId === selectedLeader.id ? ' (Leader)' : ''}
                      </button>
                    ))}
                  {groups.filter(
                    (g) =>
                      g.leaderId === selectedLeader.id ||
                      g.assistantLeaderId === selectedLeader.id ||
                      g.memberIds.includes(selectedLeader.id)
                  ).length === 0 && (
                    <span className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                      No group memberships recorded.
                    </span>
                  )}
                </div>
              </div>

              <div>
                <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] mb-2">
                  Upcoming Appointments & Assigned Tasks
                </h3>
                <div className="space-y-2">
                  {getLeaderActiveAppointments(selectedLeader.id).map((a, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#EAF3F6] dark:bg-[#075B78]/20 px-3 py-2 text-xs"
                    >
                      <p className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">{a.label}</p>
                      <p className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">{a.period}</p>
                    </div>
                  ))}
                  {tasks
                    .filter((t) => t.assigneeId === selectedLeader.id)
                    .slice(0, 4)
                    .map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSelectedLeader(null);
                          navigate('tasks', t.id);
                        }}
                        className="w-full text-left rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 text-xs hover:border-[#075B78]"
                      >
                        <p className="font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                          {t.title}
                        </p>
                        <p className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                          {t.status} · Due {t.deadline}
                        </p>
                      </button>
                    ))}
                  {getLeaderActiveAppointments(selectedLeader.id).length === 0 &&
                    tasks.filter((t) => t.assigneeId === selectedLeader.id).length === 0 && (
                      <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                        No upcoming appointments or tasks assigned yet.
                      </p>
                    )}
                </div>
              </div>
            </div>

            {/* Overseer Permanent Hierarchy Assignment Controls */}
            {capabilities.canEditChurchSettings && (
              <div className="rounded-xl bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                    Permanent Hierarchy & Reporting Line
                  </h3>
                  <span className="text-[11px] font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                    Overseer Governance
                  </span>
                </div>
                {editPosError && (
                  <p className="text-xs font-semibold text-[#C74343]">{editPosError}</p>
                )}
                {selectedLeader.permanentPosition === PermanentPosition.ChurchOverseer ? (
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                    The Church Overseer holds Tier 1 apex authority and cannot be demoted or placed beneath another role.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">
                        Permanent Position
                      </label>
                      <select
                        value={editPosValue}
                        onChange={(e) => {
                          setEditPosError('');
                          setEditPosValue(e.target.value as PermanentPosition);
                        }}
                        className={inputCls}
                      >
                        {Object.values(PermanentPosition)
                          .filter((p) => p !== PermanentPosition.ChurchOverseer)
                          .map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">
                        Functional Title
                      </label>
                      <input
                        value={editTitleValue}
                        onChange={(e) => setEditTitleValue(e.target.value)}
                        placeholder="Optional functional title"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">
                        Reports To
                      </label>
                      <select
                        value={editReportsToValue}
                        onChange={(e) => setEditReportsToValue(e.target.value)}
                        className={inputCls}
                      >
                        <option value="">None (Top-level)</option>
                        {nonGuestLeaders
                          .filter((l) => l.id !== selectedLeader.id)
                          .map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.fullName} ({l.permanentPosition})
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                )}
                {selectedLeader.permanentPosition !== PermanentPosition.ChurchOverseer && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setConfirmPosChangeOpen(true)}
                      className="rounded-lg bg-[#075B78] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
                    >
                      Save Hierarchy Assignment
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Assignment History */}
            <div className="pt-4 border-t border-[#E2E5E8] dark:border-[#2A303C]">
              <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] mb-2.5 flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                Assignment & Appointment History
              </h3>
              {selectedLeader.assignmentHistory.length === 0 ? (
                <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  No historical appointments logged yet.
                </p>
              ) : (
                <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                  {selectedLeader.assignmentHistory.map((h) => (
                    <div key={h.id} className="py-2 flex items-center justify-between gap-4 text-xs">
                      <div>
                        <p className="font-semibold text-[#111318] dark:text-[#FFFFFF]">
                          {h.title}
                        </p>
                        <p className="text-[#68727D] dark:text-[#9BA3AE]">
                          {h.type} · Appointed by {h.appointedByName}
                        </p>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <p className="font-medium text-[#075B78] dark:text-[#4BA7C5]">{h.status}</p>
                        <p className="text-[#68727D] dark:text-[#9BA3AE]">{h.periodLabel}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Create Delegation Modal */}
      <Modal
        open={delegateModalOpen}
        onClose={() => {
          setDelegationError('');
          setDelegateModalOpen(false);
        }}
        title="Delegate Scoped Authority"
        subtitle="Grant time-bound, revocable operational authority within a defined church scope"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setDelegationError('');
                setDelegateModalOpen(false);
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="create-delegation-form"
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
            >
              Grant Delegation
            </button>
          </>
        }
      >
        {eligibleDelegatees.length === 0 ? (
          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
            Add at least one permanent leader before creating a delegation record.
          </p>
        ) : (
          <form
            id="create-delegation-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!delegateeId || selectedAuthorities.length === 0) {
                setDelegationError('Select a delegatee and at least one delegated authority.');
                return;
              }
              const res = createDelegation({
                delegateeLeaderId: delegateeId,
                authorities: selectedAuthorities,
                scopeType,
                scopeId: scopeId || undefined,
                scopeLabel: scopeLabel.trim() || `${scopeType} Delegation`,
                startDate,
                expiryDate,
                canSubdelegate: allowSubdelegate,
                overseerApprovedSubdelegation:
                  capabilities.canEditChurchSettings && allowSubdelegate,
                notes: delegationNotes.trim(),
              });
              if (!res.ok) {
                setDelegationError(res.error || 'Unable to grant delegation.');
                return;
              }
              setDelegationError('');
              setDelegationNotes('');
              setAllowSubdelegate(false);
              setDelegateModalOpen(false);
            }}
          >
            {delegationError && (
              <p className="text-xs font-semibold text-[#C74343]">{delegationError}</p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Delegate To *</label>
                <select
                  value={delegateeId}
                  onChange={(e) => setDelegateeId(e.target.value)}
                  className={inputCls}
                >
                  {eligibleDelegatees.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.fullName} — {l.permanentPosition}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Scope Type *</label>
                <select
                  value={scopeType}
                  onChange={(e) => {
                    const nextType = e.target.value as DelegationScopeType;
                    setScopeType(nextType);
                    setScopeId('');
                    if (nextType === 'Church-wide') {
                      setScopeLabel(`${activeChurch.shortName} (Church-wide)`);
                    }
                  }}
                  className={inputCls}
                >
                  <option value="Monthly Cycle">Monthly Cycle</option>
                  <option value="Service">Specific Service</option>
                  <option value="Ministry Group">Ministry Group</option>
                  {capabilities.canEditChurchSettings && (
                    <option value="Church-wide">Church-wide</option>
                  )}
                </select>
              </div>
            </div>

            {scopeType === 'Monthly Cycle' && monthlyPlans.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1.5">Target Monthly Plan</label>
                <select
                  value={scopeId}
                  onChange={(e) => {
                    const p = monthlyPlans.find((item) => item.id === e.target.value);
                    setScopeId(e.target.value);
                    if (p) setScopeLabel(getMonthName(p.month, p.year));
                  }}
                  className={inputCls}
                >
                  <option value="">Any Assigned Monthly Cycle</option>
                  {monthlyPlans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getMonthName(p.month, p.year)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {scopeType === 'Service' && services.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1.5">Target Service</label>
                <select
                  value={scopeId}
                  onChange={(e) => {
                    const s = services.find((item) => item.id === e.target.value);
                    setScopeId(e.target.value);
                    if (s) setScopeLabel(`${s.date} · ${s.title}`);
                  }}
                  className={inputCls}
                >
                  <option value="">Select Service</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.date} · {s.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {scopeType === 'Ministry Group' && groups.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1.5">Target Ministry Group</label>
                <select
                  value={scopeId}
                  onChange={(e) => {
                    const g = groups.find((item) => item.id === e.target.value);
                    setScopeId(e.target.value);
                    if (g) setScopeLabel(g.name);
                  }}
                  className={inputCls}
                >
                  <option value="">Select Ministry Group</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1.5">Scope Label *</label>
              <input
                value={scopeLabel}
                onChange={(e) => setScopeLabel(e.target.value)}
                placeholder="Describe scope boundary"
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-2">Delegated Authorities *</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                {DELEGATED_AUTHORITY_METADATA.map((item) => {
                  const checked = selectedAuthorities.includes(item.authority);
                  return (
                    <label
                      key={item.authority}
                      className="flex items-start gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] p-2.5 text-xs cursor-pointer hover:bg-[#F5F6F7] dark:hover:bg-[#111318]"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedAuthorities((prev) => [...prev, item.authority]);
                          } else {
                            setSelectedAuthorities((prev) =>
                              prev.filter((a) => a !== item.authority)
                            );
                          }
                        }}
                        className="mt-0.5 rounded border-[#E2E5E8] text-[#075B78]"
                      />
                      <span>
                        <strong className="block text-[#111318] dark:text-[#FFFFFF]">
                          {item.label}
                        </strong>
                        <span className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                          {item.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">Start Date *</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1.5">Expiry Date *</label>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            {capabilities.canEditChurchSettings ? (
              <label className="flex items-start gap-2 rounded-lg bg-[#EAF3F6]/60 dark:bg-[#075B78]/15 border border-[#075B78]/20 p-3 text-xs">
                <input
                  type="checkbox"
                  checked={allowSubdelegate}
                  onChange={(e) => setAllowSubdelegate(e.target.checked)}
                  className="mt-0.5 rounded border-[#E2E5E8] text-[#075B78]"
                />
                <span>
                  <strong>Approve Subdelegation (Overseer Exception)</strong> — By default, delegated leaders cannot pass authority further. Check only when explicitly permitting re-delegation.
                </span>
              </label>
            ) : (
              <div className="flex items-center gap-2 text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                <AlertTriangle className="w-3.5 h-3.5 text-[#D99521] shrink-0" />
                <span>Subdelegation is disabled by policy unless approved by the Church Overseer.</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1.5">Mandate / Audit Note</label>
              <input
                value={delegationNotes}
                onChange={(e) => setDelegationNotes(e.target.value)}
                placeholder="Optional mandate instructions"
                className={inputCls}
              />
            </div>
          </form>
        )}
      </Modal>

      {/* Revoke Delegation Modal */}
      <Modal
        open={!!revokingDelegation}
        onClose={() => setRevokingDelegation(null)}
        title="Revoke Delegated Authority"
        subtitle={
          revokingDelegation
            ? `Immediately withdraw authority from ${revokingDelegation.delegateeName}`
            : ''
        }
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRevokingDelegation(null)}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (revokingDelegation) {
                  revokeDelegation(
                    revokingDelegation.id,
                    revokeReason.trim() || 'Revoked by Church Overseer.'
                  );
                  setRevokingDelegation(null);
                }
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#C74343] text-white text-sm font-semibold hover:bg-[#B91C1C]"
            >
              Revoke Immediately
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
            Revoking takes effect immediately and removes delegated capabilities across the church workspace.
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Revocation Reason</label>
            <input
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Audit reason for revocation"
              className={inputCls}
            />
          </div>
        </div>
      </Modal>

      {/* Cancel / Revoke Temporary Appointment Modal */}
      <Modal
        open={!!revokingAppt}
        onClose={() => setRevokingAppt(null)}
        title="Revoke or Cancel Appointment"
        subtitle={
          revokingAppt
            ? `${revokingAppt.appointmentType} · ${revokingAppt.targetLeaderName}`
            : ''
        }
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRevokingAppt(null)}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                if (revokingAppt) {
                  cancelOrRevokeAppointment(
                    revokingAppt.id,
                    'Cancelled',
                    apptCancelReason.trim() || 'Cancelled by authorized leadership.'
                  );
                  setRevokingAppt(null);
                }
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#D99521]/50 text-[#D99521] text-sm font-semibold hover:bg-[#D99521]/10"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (revokingAppt) {
                  cancelOrRevokeAppointment(
                    revokingAppt.id,
                    'Revoked',
                    apptCancelReason.trim() || 'Revoked by authorized leadership.'
                  );
                  setRevokingAppt(null);
                }
              }}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#C74343] text-white text-sm font-semibold hover:bg-[#B91C1C]"
            >
              Revoke
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
            Revoking or cancelling ends this temporary appointment immediately without modifying permanent church hierarchy positions.
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Reason (Optional)</label>
            <input
              value={apptCancelReason}
              onChange={(e) => setApptCancelReason(e.target.value)}
              placeholder="Reason for revoking or cancelling appointment"
              className={inputCls}
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmPosChangeOpen}
        title="Confirm Permanent Hierarchy Update?"
        description={
          selectedLeader
            ? `Update ${selectedLeader.fullName}'s permanent church position to ${editPosValue}?`
            : 'Update permanent leadership position?'
        }
        confirmLabel="Update Position"
        onConfirm={() => {
          if (!selectedLeader) return;
          const res = updateLeaderPermanentPosition(selectedLeader.id, editPosValue, {
            customPositionTitle: editTitleValue.trim() || undefined,
            reportsToId: editReportsToValue || undefined,
          });
          if (!res.ok) {
            setEditPosError(res.error || 'Unable to update permanent position.');
            return;
          }
          setSelectedLeader({
            ...selectedLeader,
            permanentPosition: editPosValue,
            isGuest: editPosValue === PermanentPosition.Guest,
            customPositionTitle: editTitleValue.trim() || undefined,
            reportsToId: editReportsToValue || undefined,
          });
        }}
        onCancel={() => setConfirmPosChangeOpen(false)}
      />

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
      />
    </div>
  );
};
