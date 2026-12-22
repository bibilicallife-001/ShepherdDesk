import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Clock,
  MapPin,
  Plus,
  Square,
  Users,
  Video,
} from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { Meeting, TaskPriority, TaskStatus } from '../types/domain';
import { canEditMeetingInScope, formatDayMonth } from '../utils/permissions';

export const MeetingsPage: React.FC = () => {
  const {
    activeChurch,
    meetings,
    leaders,
    delegations,
    capabilities,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    getLeaderById,
    createMeeting,
    updateMeeting,
    createTask,
    selectedRecordId,
    clearSelectedRecord,
  } = useShepherdDesk();

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string>(meetings[0]?.id || '');
  const [createOpen, setCreateOpen] = useState(false);

  // Create meeting form
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [date, setDate] = useState(todayStr);
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('11:00');
  const [venue, setVenue] = useState(activeChurch.primaryVenue || '');
  const [agendaInput, setAgendaInput] = useState('');

  // Active meeting editing
  const [minutesDraft, setMinutesDraft] = useState('');
  const [newAgendaItem, setNewAgendaItem] = useState('');
  const [newActionTitle, setNewActionTitle] = useState('');
  const [newActionOwner, setNewActionOwner] = useState(leaders[0]?.id || '');
  const [newActionDue, setNewActionDue] = useState(todayStr);

  useEffect(() => {
    setSelectedMeetingId('');
    setCreateOpen(false);
    setTitle('');
    setDesc('');
    setVenue(activeChurch.primaryVenue || '');
    setAgendaInput('');
    setMinutesDraft('');
    setNewAgendaItem('');
    setNewActionTitle('');
    setNewActionOwner('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChurch.id]);

  useEffect(() => {
    if (!newActionOwner && leaders[0]?.id) {
      setNewActionOwner(leaders[0].id);
    }
  }, [leaders, newActionOwner]);

  useEffect(() => {
    if (selectedRecordId) {
      const found = meetings.find((m) => m.id === selectedRecordId);
      if (found) setSelectedMeetingId(found.id);
      clearSelectedRecord();
    }
  }, [selectedRecordId, meetings, clearSelectedRecord]);

  const activeMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedMeetingId) || meetings[0] || null,
    [meetings, selectedMeetingId]
  );

  useEffect(() => {
    if (activeMeeting) {
      setMinutesDraft(activeMeeting.minutes);
    }
  }, [activeMeeting]);

  const canEditActiveMeeting = activeMeeting
    ? canEditMeetingInScope({
        permanentPosition: effectivePermanentPosition,
        uid: actorUid || undefined,
        leaderId: currentDemoLeader?.id,
        meeting: activeMeeting,
        delegations,
      })
    : false;

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Councils & Briefings`}
        title="Meetings & Action Items"
        description="Schedule leadership councils, manage agendas, record minutes, and assign follow-up action items."
        actions={
          capabilities.canManageMeetings ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Schedule Meeting
            </button>
          ) : null
        }
      />

      {meetings.length === 0 ? (
        <EmptyState
          icon={Video}
          title="No meetings have been scheduled."
          description="Schedule a leadership council or ministry briefing. Meetings automatically appear on the church calendar."
          actionLabel={capabilities.canManageMeetings ? 'Schedule Meeting' : undefined}
          onAction={capabilities.canManageMeetings ? () => setCreateOpen(true) : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Meeting List */}
          <aside className="lg:col-span-4 rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] divide-y divide-[#E2E5E8] dark:divide-[#2A303C] overflow-hidden self-start">
            {meetings.map((m) => {
              const isSelected = m.id === activeMeeting?.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMeetingId(m.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    isSelected
                      ? 'bg-[#EAF3F6] dark:bg-[#075B78]/20'
                      : 'hover:bg-[#F5F6F7] dark:hover:bg-[#075B78]/10'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                      {formatDayMonth(m.date)} · {m.startTime}
                    </span>
                    <span className="text-[#68727D] dark:text-[#9BA3AE]">{m.status}</span>
                  </div>
                  <p className="mt-1 font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                    {m.title}
                  </p>
                  <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE] truncate">
                    {m.venue} · {m.participantIds.length} participants
                  </p>
                </button>
              );
            })}
          </aside>

          {/* Right Meeting Workspace */}
          {activeMeeting && (
            <div className="lg:col-span-8 space-y-5">
              <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div>
                    <h2 className="font-heading text-xl font-bold text-[#111318] dark:text-[#FFFFFF]">
                      {activeMeeting.title}
                    </h2>
                    <p className="mt-1 text-sm text-[#68727D] dark:text-[#9BA3AE]">
                      {activeMeeting.description}
                    </p>
                  </div>
                  <select
                    aria-label="Meeting status"
                    disabled={!canEditActiveMeeting}
                    value={activeMeeting.status}
                    onChange={(e) =>
                      updateMeeting(activeMeeting.id, {
                        status: e.target.value as Meeting['status'],
                      })
                    }
                    className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-1.5 text-xs font-semibold shrink-0 disabled:opacity-60"
                  >
                    <option value="Scheduled">Scheduled</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Completed">Completed</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>

                <div className="flex flex-wrap gap-4 pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] text-xs text-[#111318] dark:text-[#E2E5E8]">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Clock className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                    {formatDayMonth(activeMeeting.date)} · {activeMeeting.startTime}–{activeMeeting.endTime}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                    {activeMeeting.venue}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                    Organizer: {getLeaderById(activeMeeting.organizerId)?.fullName || 'Church Office'}
                  </span>
                </div>

                {/* Participants */}
                {activeMeeting.participantIds.length > 0 && (
                  <div className="pt-2">
                    <p className="text-xs font-semibold mb-2">Participants</p>
                    <div className="flex flex-wrap gap-2">
                      {activeMeeting.participantIds.map((pid) => {
                        const p = getLeaderById(pid);
                        if (!p) return null;
                        return (
                          <div
                            key={pid}
                            className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1 text-xs"
                          >
                            <Avatar name={p.fullName} src={p.avatarUrl} size="xs" />
                            <span>{p.fullName}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Agenda & Minutes */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
                  <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                    Agenda Items
                  </h3>
                  {activeMeeting.agenda.length === 0 ? (
                    <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                      No agenda items added yet.
                    </p>
                  ) : (
                    <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#111318] dark:text-[#E2E5E8]">
                      {activeMeeting.agenda.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ol>
                  )}
                  {canEditActiveMeeting && (
                    <form
                      className="flex gap-2 pt-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newAgendaItem.trim()) return;
                        updateMeeting(activeMeeting.id, {
                          agenda: [...activeMeeting.agenda, newAgendaItem.trim()],
                        });
                        setNewAgendaItem('');
                      }}
                    >
                      <input
                        value={newAgendaItem}
                        onChange={(e) => setNewAgendaItem(e.target.value)}
                        placeholder="Add agenda point..."
                        className="flex-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-[#075B78] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
                      >
                        Add
                      </button>
                    </form>
                  )}
                </div>

                <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
                  <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                    Meeting Minutes
                  </h3>
                  <textarea
                    rows={5}
                    readOnly={!canEditActiveMeeting}
                    value={minutesDraft}
                    onChange={(e) => setMinutesDraft(e.target.value)}
                    placeholder="Record key decisions and pastoral coordination notes..."
                    className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3 py-2 text-xs read-only:opacity-75"
                  />
                  {canEditActiveMeeting && (
                    <button
                      type="button"
                      onClick={() => updateMeeting(activeMeeting.id, { minutes: minutesDraft })}
                      className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-1.5 text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                    >
                      Save Minutes
                    </button>
                  )}
                </div>
              </div>

              {/* Action Items */}
              <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
                <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                  Meeting Action Items ({activeMeeting.actionItems.length})
                </h3>
                {activeMeeting.actionItems.length === 0 ? (
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                    No action items logged yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                    {activeMeeting.actionItems.map((ai) => (
                      <div key={ai.id} className="py-2.5 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={!canEditActiveMeeting}
                          onClick={() =>
                            updateMeeting(activeMeeting.id, {
                              actionItems: activeMeeting.actionItems.map((x) =>
                                x.id === ai.id ? { ...x, completed: !x.completed } : x
                              ),
                            })
                          }
                          className="flex items-center gap-2.5 text-left min-w-0 disabled:opacity-75"
                        >
                          {ai.completed ? (
                            <CheckSquare className="w-4 h-4 text-[#218653] shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-[#68727D] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-medium truncate ${
                                ai.completed ? 'line-through text-[#68727D]' : ''
                              }`}
                            >
                              {ai.title}
                            </p>
                            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                              Owner: {getLeaderById(ai.ownerId)?.fullName || 'Unassigned'} · Due {ai.dueDate}
                            </p>
                          </div>
                        </button>
                        {!ai.linkedTaskId && capabilities.canAssignTasks && ai.ownerId && (
                          <button
                            type="button"
                            onClick={() => {
                              const created = createTask({
                                title: ai.title,
                                description: `Action item from meeting: ${activeMeeting.title}`,
                                assigneeId: ai.ownerId,
                                assigningLeaderId: currentDemoLeader?.id || activeChurch.overseerId || '',
                                deadline: ai.dueDate,
                                priority: TaskPriority.Medium,
                                status: TaskStatus.AcknowledgementPending,
                                notes: '',
                              });
                              updateMeeting(activeMeeting.id, {
                                actionItems: activeMeeting.actionItems.map((x) =>
                                  x.id === ai.id ? { ...x, linkedTaskId: created.id } : x
                                ),
                              });
                            }}
                            className="shrink-0 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
                          >
                            Convert to Task
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {canEditActiveMeeting && (
                  <form
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C]"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newActionTitle.trim()) return;
                      updateMeeting(activeMeeting.id, {
                        actionItems: [
                          ...activeMeeting.actionItems,
                          {
                            id: `mai-${Date.now()}`,
                            title: newActionTitle.trim(),
                            ownerId: newActionOwner,
                            dueDate: newActionDue,
                            completed: false,
                          },
                        ],
                      });
                      setNewActionTitle('');
                    }}
                  >
                    <input
                      value={newActionTitle}
                      onChange={(e) => setNewActionTitle(e.target.value)}
                      placeholder="New action item..."
                      className="sm:col-span-5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                    />
                    <select
                      value={newActionOwner}
                      onChange={(e) => setNewActionOwner(e.target.value)}
                      className="sm:col-span-3 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                    >
                      {leaders.length === 0 ? (
                        <option value="">Unassigned</option>
                      ) : (
                        leaders.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.fullName}
                          </option>
                        ))
                      )}
                    </select>
                    <input
                      type="date"
                      value={newActionDue}
                      onChange={(e) => setNewActionDue(e.target.value)}
                      className="sm:col-span-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="sm:col-span-2 rounded-lg bg-[#075B78] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
                    >
                      Add Item
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create Meeting Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Schedule Leadership Meeting"
        subtitle="Automatically syncs with the Church Calendar"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="create-meeting-form"
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
            >
              Schedule Meeting
            </button>
          </>
        }
      >
        <form
          id="create-meeting-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            const created = createMeeting({
              title: title.trim(),
              description: desc.trim() || 'Ministry leadership coordination meeting.',
              date,
              startTime,
              endTime,
              venue: venue.trim() || activeChurch.primaryVenue || 'Main Venue',
              organizerId: currentDemoLeader?.id || activeChurch.overseerId || '',
              participantIds: leaders.slice(0, 5).map((l) => l.id),
              agenda: agendaInput
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean),
              minutes: '',
              actionItems: [],
              status: 'Scheduled',
            });
            setSelectedMeetingId(created.id);
            setTitle('');
            setDesc('');
            setAgendaInput('');
            setCreateOpen(false);
          }}
        >
          <div>
            <label className="block text-xs font-semibold mb-1.5">Meeting Title *</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Enter meeting title"
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">Start</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">End</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Venue</label>
            <input
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="Meeting venue"
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Description</label>
            <textarea
              rows={2}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Outline meeting objectives..."
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Agenda Points (one per line)</label>
            <textarea
              rows={3}
              value={agendaInput}
              onChange={(e) => setAgendaInput(e.target.value)}
              placeholder="Enter one agenda point per line..."
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
