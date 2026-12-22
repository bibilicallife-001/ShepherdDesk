import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Edit3,
  Plus,
  Search,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { ChurchGroup, PermanentPosition } from '../types/domain';
import { canManageGroupInScope, formatDayMonth } from '../utils/permissions';

export const GroupsPage: React.FC = () => {
  const {
    activeChurch,
    groups,
    leaders,
    delegations,
    tasks,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    getLeaderById,
    updateGroup,
    addGroupActivity,
    selectedRecordId,
    clearSelectedRecord,
    navigate,
  } = useShepherdDesk();

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [selectedGroup, setSelectedGroup] = useState<ChurchGroup | null>(null);
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);

  // Edit group leadership / schedule modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editLeaderId, setEditLeaderId] = useState('');
  const [editAsstId, setEditAsstId] = useState('');
  const [editSchedule, setEditSchedule] = useState('');

  // Add member
  const [addMemberId, setAddMemberId] = useState('');

  // Schedule group activity
  const [actTitle, setActTitle] = useState('');
  const [actDate, setActDate] = useState(new Date().toISOString().slice(0, 10));
  const [actTime, setActTime] = useState('10:00');
  const [actVenue, setActVenue] = useState('');
  const [actNotes, setActNotes] = useState('');

  useEffect(() => {
    setSearch('');
    setCatFilter('ALL');
    setSelectedGroup(null);
    setQuickAction(null);
    setEditOpen(false);
    setEditLeaderId('');
    setEditAsstId('');
    setEditSchedule('');
    setAddMemberId('');
    setActTitle('');
    setActVenue('');
    setActNotes('');
  }, [activeChurch.id]);

  useEffect(() => {
    if (selectedRecordId) {
      const found = groups.find((g) => g.id === selectedRecordId);
      if (found) setSelectedGroup(found);
      clearSelectedRecord();
    }
  }, [selectedRecordId, groups, clearSelectedRecord]);

  const currentSelectedGroup = useMemo(
    () => (selectedGroup ? groups.find((g) => g.id === selectedGroup.id) || null : null),
    [selectedGroup, groups]
  );

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      const matchesCat = catFilter === 'ALL' || g.category === catFilter;
      const matchesQ =
        !q ||
        g.name.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q);
      return matchesCat && matchesQ;
    });
  }, [groups, search, catFilter]);

  const isSeniorGroupAdmin =
    effectivePermanentPosition === PermanentPosition.ChurchOverseer ||
    effectivePermanentPosition === PermanentPosition.AssistantPastor;

  const canEditSelectedGroup = currentSelectedGroup
    ? canManageGroupInScope({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        group: currentSelectedGroup,
        delegations,
      })
    : false;

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Ministry Departments & Teams`}
        title="Church Groups & Ministries"
        description="Manage ministry groups, appoint group and assistant leaders, organize memberships, and schedule group activities."
        actions={
          isSeniorGroupAdmin ? (
            <button
              type="button"
              onClick={() => setQuickAction('create-group')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create Group
            </button>
          ) : null
        }
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative sm:w-72">
          <Search className="w-4 h-4 text-[#68727D] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search groups..."
            className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] pl-9 pr-3 py-2 text-xs text-[#111318] dark:text-[#FFFFFF]"
          />
        </div>
        <select
          aria-label="Filter by group category"
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-2 text-xs font-medium text-[#111318] dark:text-[#FFFFFF]"
        >
          <option value="ALL">All Categories</option>
          {activeChurch.settings.groupCategories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={UsersRound}
          title="No groups or ministries have been created yet."
          description="Establish operational ministry teams, assign a Group Leader and Assistant Leader, and coordinate group schedules."
          actionLabel={isSeniorGroupAdmin ? 'Create First Group' : undefined}
          onAction={isSeniorGroupAdmin ? () => setQuickAction('create-group') : undefined}
        />
      ) : filteredGroups.length === 0 ? (
        <EmptyState
          icon={UsersRound}
          title="No groups matched your filter"
          description="Create a new church ministry group or clear the current filter."
          actionLabel={isSeniorGroupAdmin ? 'Create Group' : undefined}
          onAction={isSeniorGroupAdmin ? () => setQuickAction('create-group') : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredGroups.map((group) => {
            const lead = getLeaderById(group.leaderId);
            const asst = getLeaderById(group.assistantLeaderId);
            const groupTasksCount = tasks.filter((t) => t.groupId === group.id).length;

            return (
              <button
                key={group.id}
                type="button"
                onClick={() => setSelectedGroup(group)}
                className="text-left rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 hover:border-[#075B78] hover:bg-[#EAF3F6]/25 dark:hover:bg-[#075B78]/10 transition-colors flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                      {group.category}
                    </span>
                    <span className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                      {group.memberIds.length} member{group.memberIds.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <h3 className="mt-1 font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                    {group.name}
                  </h3>
                  <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE] line-clamp-2">
                    {group.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] space-y-2 text-xs">
                  <div className="flex items-center gap-2">
                    {lead && <Avatar name={lead.fullName} src={lead.avatarUrl} size="xs" />}
                    <div className="min-w-0">
                      <p className="font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                        Lead: {lead?.fullName || 'Unassigned'}
                      </p>
                      {asst && (
                        <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
                          Assistant: {asst.fullName}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#68727D] dark:text-[#9BA3AE] pt-1">
                    <span className="truncate">{group.meetingSchedule}</span>
                    <span className="shrink-0 tabular-nums">{groupTasksCount} tasks</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Group Workspace Modal */}
      <Modal
        open={!!currentSelectedGroup}
        onClose={() => {
          setSelectedGroup(null);
          setEditOpen(false);
        }}
        title={currentSelectedGroup?.name || 'Group'}
        subtitle={
          currentSelectedGroup
            ? `${currentSelectedGroup.category} · ${currentSelectedGroup.meetingSchedule}`
            : ''
        }
        size="lg"
      >
        {currentSelectedGroup && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-[#E2E5E8] dark:border-[#2A303C]">
              <p className="text-sm text-[#111318] dark:text-[#E2E5E8]">
                {currentSelectedGroup.description}
              </p>
              {canEditSelectedGroup && (
                <button
                  type="button"
                  onClick={() => {
                    setEditLeaderId(currentSelectedGroup.leaderId);
                    setEditAsstId(currentSelectedGroup.assistantLeaderId || '');
                    setEditSchedule(currentSelectedGroup.meetingSchedule);
                    setEditOpen((v) => !v);
                  }}
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-1.5 text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  {isSeniorGroupAdmin ? 'Edit Leadership' : 'Edit Schedule'}
                </button>
              )}
            </div>

            {editOpen && canEditSelectedGroup && (
              <form
                className="rounded-xl bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-4 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  updateGroup(
                    currentSelectedGroup.id,
                    isSeniorGroupAdmin
                      ? {
                          leaderId: editLeaderId,
                          assistantLeaderId: editAsstId || undefined,
                          meetingSchedule: editSchedule,
                        }
                      : {
                          meetingSchedule: editSchedule,
                        }
                  );
                  setEditOpen(false);
                }}
              >
                {isSeniorGroupAdmin && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Group Leader</label>
                      <select
                        value={editLeaderId}
                        onChange={(e) => setEditLeaderId(e.target.value)}
                        className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-1.5 text-xs"
                      >
                        {leaders
                          .filter((l) => !l.isGuest)
                          .map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.fullName}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Assistant Leader</label>
                      <select
                        value={editAsstId}
                        onChange={(e) => setEditAsstId(e.target.value)}
                        className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-1.5 text-xs"
                      >
                        <option value="">None</option>
                        {leaders
                          .filter((l) => !l.isGuest && l.id !== editLeaderId)
                          .map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.fullName}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold mb-1">Meeting Schedule</label>
                  <input
                    value={editSchedule}
                    onChange={(e) => setEditSchedule(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditOpen(false)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E5E8] dark:border-[#2A303C]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#075B78] text-white hover:bg-[#043B50]"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            )}

            {/* Membership Management */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] mb-2.5">
                  Group Roster ({currentSelectedGroup.memberIds.length})
                </h3>
                <div className="space-y-2 mb-3">
                  {currentSelectedGroup.memberIds.map((mid) => {
                    const member = getLeaderById(mid);
                    if (!member) return null;
                    const roleTag =
                      mid === currentSelectedGroup.leaderId
                        ? 'Group Leader'
                        : mid === currentSelectedGroup.assistantLeaderId
                        ? 'Assistant Leader'
                        : 'Member';
                    return (
                      <div
                        key={mid}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar name={member.fullName} src={member.avatarUrl} size="xs" />
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{member.fullName}</p>
                            <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                              {roleTag}
                            </p>
                          </div>
                        </div>
                        {canEditSelectedGroup && mid !== currentSelectedGroup.leaderId && (
                          <button
                            type="button"
                            onClick={() =>
                              updateGroup(currentSelectedGroup.id, {
                                memberIds: currentSelectedGroup.memberIds.filter((id) => id !== mid),
                              })
                            }
                            className="text-[11px] text-[#C74343] hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {canEditSelectedGroup && (
                  <div className="flex gap-2">
                    <select
                      value={addMemberId}
                      onChange={(e) => setAddMemberId(e.target.value)}
                      className="flex-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Add leader/member...</option>
                      {leaders
                        .filter((l) => !l.isGuest && !currentSelectedGroup.memberIds.includes(l.id))
                        .map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.fullName}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!addMemberId}
                      onClick={() => {
                        if (!addMemberId) return;
                        updateGroup(currentSelectedGroup.id, {
                          memberIds: [...currentSelectedGroup.memberIds, addMemberId],
                        });
                        setAddMemberId('');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#075B78] disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                )}
              </div>

              {/* Group Activities & Duties */}
              <div>
                <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] mb-2.5">
                  Scheduled Group Activities
                </h3>
                <div className="space-y-2 mb-4">
                  {currentSelectedGroup.activities.length === 0 ? (
                    <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                      No upcoming activities logged for this group yet.
                    </p>
                  ) : (
                    currentSelectedGroup.activities.map((act) => (
                      <div
                        key={act.id}
                        className="rounded-lg bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2.5 text-xs"
                      >
                        <div className="flex justify-between font-semibold text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                          <span>{formatDayMonth(act.date)} · {act.time}</span>
                          <span>{act.status}</span>
                        </div>
                        <p className="mt-0.5 font-semibold text-[#111318] dark:text-[#FFFFFF]">
                          {act.title}
                        </p>
                        <p className="text-[#68727D] dark:text-[#9BA3AE]">
                          {act.venue} — {act.notes}
                        </p>
                      </div>
                    ))
                  )}
                </div>

                {canEditSelectedGroup && (
                  <form
                    className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] p-3 space-y-2.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!actTitle.trim()) return;
                      addGroupActivity(currentSelectedGroup.id, {
                        title: actTitle.trim(),
                        date: actDate,
                        time: actTime,
                        venue: actVenue.trim() || activeChurch.primaryVenue || 'Main Venue',
                        coordinatorId: currentSelectedGroup.leaderId,
                        notes: actNotes.trim() || 'Group operational activity.',
                        status: 'Scheduled',
                      });
                      setActTitle('');
                      setActNotes('');
                    }}
                  >
                    <p className="text-xs font-semibold flex items-center gap-1.5">
                      <CalendarPlus className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />
                      Schedule Group Activity
                    </p>
                    <input
                      value={actTitle}
                      onChange={(e) => setActTitle(e.target.value)}
                      placeholder="Activity title..."
                      className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="date"
                        value={actDate}
                        onChange={(e) => setActDate(e.target.value)}
                        className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2 py-1.5 text-xs"
                      />
                      <input
                        type="time"
                        value={actTime}
                        onChange={(e) => setActTime(e.target.value)}
                        className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2 py-1.5 text-xs"
                      />
                      <input
                        value={actVenue}
                        onChange={(e) => setActVenue(e.target.value)}
                        placeholder="Venue"
                        className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2 py-1.5 text-xs"
                      />
                    </div>
                    <input
                      value={actNotes}
                      onChange={(e) => setActNotes(e.target.value)}
                      placeholder="Notes or preparation details"
                      className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="w-full rounded-lg bg-[#075B78] py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
                    >
                      Add Activity to Group & Calendar
                    </button>
                  </form>
                )}

                <div className="mt-4 pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between">
                  <span className="text-xs font-semibold">Group Tasks</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGroup(null);
                      navigate('tasks');
                    }}
                    className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
                  >
                    Assign / View Duties →
                  </button>
                </div>
              </div>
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
