import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  GitBranch,
  Mail,
  Phone,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { LeaderProfile, PermanentPosition } from '../types/domain';
import { formatShortDate } from '../utils/permissions';

export const LeadershipPage: React.FC = () => {
  const {
    activeChurch,
    leaders,
    groups,
    services,
    tasks,
    monthlyPlans,
    capabilities,
    getLeaderById,
    getGroupById,
    updateLeader,
    selectedRecordId,
    clearSelectedRecord,
    navigate,
  } = useShepherdDesk();

  const [tab, setTab] = useState<'directory' | 'hierarchy' | 'positions'>('directory');
  const [search, setSearch] = useState('');
  const [posFilter, setPosFilter] = useState<string>('ALL');
  const [selectedLeader, setSelectedLeader] = useState<LeaderProfile | null>(null);
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);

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
          capabilities.canCreateLeader ? (
            <button
              type="button"
              onClick={() => setQuickAction('add-leader')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#245BDB] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1D4BB8] transition-colors whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              Add Leader
            </button>
          ) : null
        }
      />

      {/* Segmented View Switch */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EAF2FF] dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] self-start">
          {(
            [
              { id: 'directory', label: 'Directory' },
              { id: 'hierarchy', label: 'Org Hierarchy' },
              { id: 'positions', label: 'Positions & Authority' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white dark:bg-[#245BDB] text-[#245BDB] dark:text-white shadow-sm'
                  : 'text-[#64748B] dark:text-[#94A3B8] hover:text-[#26364A] dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'directory' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by name or title..."
                className="w-full rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] pl-9 pr-3 py-2 text-xs text-[#26364A] dark:text-[#F1F5F9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#245BDB]"
              />
            </div>
            <select
              value={posFilter}
              onChange={(e) => setPosFilter(e.target.value)}
              aria-label="Filter by permanent position"
              className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3 py-2 text-xs font-medium text-[#26364A] dark:text-[#F1F5F9]"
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
                    className="text-left rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 hover:border-[#245BDB] hover:bg-[#EAF2FF]/25 dark:hover:bg-[#245BDB]/10 transition-colors flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-start gap-3.5">
                        <Avatar name={leader.fullName} src={leader.avatarUrl} size="lg" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                              {leader.permanentPosition}
                            </span>
                            <span
                              className={`text-[11px] font-medium ${
                                leader.activeStatus === 'Active'
                                  ? 'text-[#16A36A]'
                                  : leader.activeStatus === 'Visiting'
                                  ? 'text-[#E9A23B]'
                                  : 'text-[#64748B] dark:text-[#94A3B8]'
                              }`}
                            >
                              {leader.activeStatus}
                            </span>
                          </div>
                          <h3 className="mt-0.5 font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9] truncate">
                            {leader.fullName}
                          </h3>
                          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] truncate">
                            {leader.customPositionTitle || leader.guestOrganization || 'Ministry Leadership'}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 pt-3.5 border-t border-[#DCE6F5] dark:border-[#27354D] space-y-1.5 text-xs text-[#26364A] dark:text-[#CBD5E1]">
                        <p className="truncate">
                          <span className="text-[#64748B] dark:text-[#94A3B8]">Groups: </span>
                          {leaderGroups.length > 0 ? leaderGroups.join(' · ') : leader.isGuest ? 'Visiting Minister' : 'Unassigned'}
                        </p>
                        <p className="truncate">
                          <span className="text-[#64748B] dark:text-[#94A3B8]">Reports to: </span>
                          {manager ? manager.fullName : leader.isGuest ? 'Overseer Invitation' : 'Top-Level Oversight'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-2 border-t border-[#DCE6F5] dark:border-[#27354D]">
                      <span className="font-medium text-[#245BDB] dark:text-[#60A5FA] tabular-nums">
                        {activeAppts.length > 0
                          ? `${activeAppts.length} active appointment${activeAppts.length > 1 ? 's' : ''}`
                          : 'No temporary appointment'}
                      </span>
                      <span className="text-[#64748B] dark:text-[#94A3B8]">View profile →</span>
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
          {leaders.length === 0 ? (
            <EmptyState
              icon={GitBranch}
              title="No leaders have been added yet."
              description="Once you add leadership profiles and reporting lines, the church organizational tree will appear here automatically."
              actionLabel={capabilities.canCreateLeader ? 'Add First Leader' : undefined}
              onAction={capabilities.canCreateLeader ? () => setQuickAction('add-leader') : undefined}
            />
          ) : (
            <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5">
              <div className="flex items-center gap-2 mb-4">
                <GitBranch className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
                <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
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
                        className="w-full sm:w-auto flex items-center gap-3 rounded-xl bg-[#EAF2FF] dark:bg-[#245BDB]/20 border border-[#245BDB]/30 px-4 py-3 text-left hover:border-[#245BDB] transition-colors"
                      >
                        <Avatar name={overseer.fullName} src={overseer.avatarUrl} size="md" />
                        <div>
                          <p className="text-[11px] font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                            {overseer.permanentPosition}
                          </p>
                          <p className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                            {overseer.fullName}
                          </p>
                        </div>
                      </button>

                      {directTier2.length > 0 && (
                        <div className="pl-4 sm:pl-8 border-l border-[#DCE6F5] dark:border-[#27354D] space-y-4">
                          {directTier2.map((tier2) => {
                            const directTier3 = hierarchyTree.getDirectReports(tier2.id);
                            return (
                              <div key={tier2.id} className="space-y-2.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedLeader(tier2)}
                                  className="flex items-center gap-3 rounded-xl bg-[#F5F8FC] dark:bg-[#0F172A] border border-[#DCE6F5] dark:border-[#27354D] px-4 py-2.5 text-left hover:border-[#245BDB] transition-colors"
                                >
                                  <Avatar name={tier2.fullName} src={tier2.avatarUrl} size="sm" />
                                  <div>
                                    <p className="text-[11px] font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                                      {tier2.permanentPosition}
                                    </p>
                                    <p className="text-sm font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                                      {tier2.fullName}
                                    </p>
                                  </div>
                                </button>

                                {directTier3.length > 0 && (
                                  <div className="pl-4 sm:pl-8 border-l border-[#DCE6F5] dark:border-[#27354D] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                    {directTier3.map((tier3) => {
                                      const tier4 = hierarchyTree.getDirectReports(tier3.id);
                                      return (
                                        <div key={tier3.id} className="space-y-2">
                                          <button
                                            type="button"
                                            onClick={() => setSelectedLeader(tier3)}
                                            className="w-full flex items-center gap-2.5 rounded-lg bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] px-3 py-2 text-left hover:border-[#245BDB]"
                                          >
                                            <Avatar name={tier3.fullName} src={tier3.avatarUrl} size="xs" />
                                            <div className="min-w-0">
                                              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate">
                                                {tier3.permanentPosition}
                                              </p>
                                              <p className="text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9] truncate">
                                                {tier3.fullName}
                                              </p>
                                            </div>
                                          </button>
                                          {tier4.map((t4) => (
                                            <button
                                              key={t4.id}
                                              type="button"
                                              onClick={() => setSelectedLeader(t4)}
                                              className="ml-4 w-[calc(100%-1rem)] flex items-center gap-2 rounded-lg bg-[#F5F8FC] dark:bg-[#0F172A] border border-[#DCE6F5] dark:border-[#27354D] px-3 py-1.5 text-left hover:border-[#245BDB]"
                                            >
                                              <Avatar name={t4.fullName} size="xs" />
                                              <div className="min-w-0">
                                                <p className="text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                                                  {t4.permanentPosition}
                                                </p>
                                                <p className="text-xs font-medium text-[#26364A] dark:text-[#F1F5F9] truncate">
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
            <div className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5">
              <h3 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Visiting & Guest Leaders (Temporary Service Engagements)
              </h3>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Guest leaders receive temporary service appointments without altering permanent church hierarchy.
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                {hierarchyTree.guests.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedLeader(g)}
                    className="flex items-center gap-2.5 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-[#F5F8FC] dark:bg-[#0F172A] px-3.5 py-2 text-left hover:border-[#245BDB]"
                  >
                    <Avatar name={g.fullName} size="sm" />
                    <div>
                      <p className="text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                        {g.fullName}
                      </p>
                      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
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

      {/* Tab 3: Position Management & Hierarchy Configuration */}
      {tab === 'positions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#DCE6F5] dark:border-[#27354D] flex items-center justify-between">
              <div>
                <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                  Configured Hierarchy Tiers
                </h2>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Each church workspace defines its own permanent leadership levels
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('settings')}
                className="text-xs font-semibold text-[#245BDB] dark:text-[#60A5FA] hover:underline"
              >
                Configure in Settings
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F5F8FC] dark:bg-[#0F172A] text-[#64748B] dark:text-[#94A3B8]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Tier</th>
                    <th className="px-4 py-3 font-semibold">Position Title</th>
                    <th className="px-4 py-3 font-semibold">Monthly Lead</th>
                    <th className="px-4 py-3 font-semibold">Weekly Lead</th>
                    <th className="px-4 py-3 font-semibold">Delegate Tasks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
                  {activeChurch.settings.hierarchyTiers.map((tier) => (
                    <tr key={tier.id}>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">L{tier.level}</td>
                      <td className="px-4 py-3 font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                        {tier.title}
                      </td>
                      <td className="px-4 py-3">{tier.canLeadMonthlyService ? 'Eligible' : '—'}</td>
                      <td className="px-4 py-3">{tier.canLeadWeeklyService ? 'Eligible' : '—'}</td>
                      <td className="px-4 py-3">{tier.canDelegateTasks ? 'Authorized' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#245BDB] dark:text-[#60A5FA]" />
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Separation of Roles & Appointments
              </h2>
            </div>
            <div className="space-y-3 text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              <p>
                <strong className="text-[#26364A] dark:text-[#F1F5F9]">Permanent Leadership Positions</strong> represent ordained or appointed office within {activeChurch.shortName} (e.g., Church Overseer, Assistant Pastor, Minister, Group Leader).
              </p>
              <p>
                <strong className="text-[#26364A] dark:text-[#F1F5F9]">Temporary Service Appointments</strong> assign operational oversight for a specific month or Sunday without changing a leader’s permanent status. For example, an Assistant Pastor may serve temporarily as a Monthly Service Leader.
              </p>
              <p>
                <strong className="text-[#26364A] dark:text-[#F1F5F9]">Guest Leaders</strong> may be appointed to lead or speak during specific services while remaining outside permanent church governance.
              </p>
            </div>
          </div>
        </div>
      )}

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
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-[#DCE6F5] dark:border-[#27354D]">
              <Avatar name={selectedLeader.fullName} src={selectedLeader.avatarUrl} size="xl" />
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  <span className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                    {selectedLeader.permanentPosition}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Status: {selectedLeader.activeStatus}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Joined {formatShortDate(selectedLeader.joinedDate)}</span>
                </div>
                {selectedLeader.bio && (
                  <p className="text-sm text-[#26364A] dark:text-[#CBD5E1]">
                    {selectedLeader.bio}
                  </p>
                )}
                <div className="flex flex-wrap gap-4 pt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-[#245BDB] dark:text-[#60A5FA]" />
                    {selectedLeader.email}
                  </span>
                  {selectedLeader.phone && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Phone className="w-3.5 h-3.5 text-[#245BDB] dark:text-[#60A5FA]" />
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
                  className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-[#F5F8FC] dark:bg-[#0F172A] px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="Active">Active</option>
                  <option value="On Leave">On Leave</option>
                  <option value="Visiting">Visiting</option>
                </select>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9] mb-2">
                  Core Responsibilities
                </h3>
                <ul className="space-y-1.5 text-xs text-[#64748B] dark:text-[#94A3B8] list-disc list-inside">
                  {selectedLeader.responsibilities.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>

                <h3 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9] mt-5 mb-2">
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
                        className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-2.5 py-1.5 text-xs font-medium hover:border-[#245BDB] hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20"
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
                    <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                      No group memberships recorded.
                    </span>
                  )}
                </div>
              </div>

              <div>
                <h3 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9] mb-2">
                  Upcoming Appointments & Assigned Tasks
                </h3>
                <div className="space-y-2">
                  {getLeaderActiveAppointments(selectedLeader.id).map((a, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#EAF2FF] dark:bg-[#245BDB]/20 px-3 py-2 text-xs"
                    >
                      <p className="font-semibold text-[#245BDB] dark:text-[#60A5FA]">{a.label}</p>
                      <p className="text-[#64748B] dark:text-[#94A3B8] tabular-nums">{a.period}</p>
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
                        className="w-full text-left rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-3 py-2 text-xs hover:border-[#245BDB]"
                      >
                        <p className="font-semibold text-[#26364A] dark:text-[#F1F5F9] truncate">
                          {t.title}
                        </p>
                        <p className="text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                          {t.status} · Due {t.deadline}
                        </p>
                      </button>
                    ))}
                  {getLeaderActiveAppointments(selectedLeader.id).length === 0 &&
                    tasks.filter((t) => t.assigneeId === selectedLeader.id).length === 0 && (
                      <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                        No upcoming appointments or tasks assigned yet.
                      </p>
                    )}
                </div>
              </div>
            </div>

            {/* Assignment History */}
            <div className="pt-4 border-t border-[#DCE6F5] dark:border-[#27354D]">
              <h3 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9] mb-2.5 flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
                Assignment & Appointment History
              </h3>
              {selectedLeader.assignmentHistory.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  No historical appointments logged yet.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D]">
                  {selectedLeader.assignmentHistory.map((h) => (
                    <div key={h.id} className="py-2 flex items-center justify-between gap-4 text-xs">
                      <div>
                        <p className="font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                          {h.title}
                        </p>
                        <p className="text-[#64748B] dark:text-[#94A3B8]">
                          {h.type} · Appointed by {h.appointedByName}
                        </p>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <p className="font-medium text-[#245BDB] dark:text-[#60A5FA]">{h.status}</p>
                        <p className="text-[#64748B] dark:text-[#94A3B8]">{h.periodLabel}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
      />
    </div>
  );
};
