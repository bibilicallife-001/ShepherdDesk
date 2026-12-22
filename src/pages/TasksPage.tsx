import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  History,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { Avatar } from '../components/ui/Avatar';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { MinistryTask, PermanentPosition, TaskPriority, TaskStatus } from '../types/domain';
import { canUpdateTaskInScope, formatDayMonth } from '../utils/permissions';

const BOARD_STATUSES: TaskStatus[] = [
  TaskStatus.AcknowledgementPending,
  TaskStatus.NotStarted,
  TaskStatus.InProgress,
  TaskStatus.Overdue,
  TaskStatus.Completed,
];

export const TasksPage: React.FC = () => {
  const {
    activeChurch,
    tasks,
    leaders,
    capabilities,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    isGuestUser,
    getLeaderById,
    getGroupById,
    acknowledgeTask,
    updateTaskStatus,
    updateTask,
    deleteTask,
    selectedRecordId,
    clearSelectedRecord,
  } = useShepherdDesk();

  const [viewMode, setViewMode] = useState<'list' | 'kanban' | 'calendar'>('list');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('ALL');
  const [selectedTask, setSelectedTask] = useState<MinistryTask | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);
  const [taskPendingDelete, setTaskPendingDelete] = useState<MinistryTask | null>(null);

  useEffect(() => {
    setSelectedTask(null);
    setTaskPendingDelete(null);
    setNoteInput('');
  }, [activeChurch.id]);

  useEffect(() => {
    if (selectedRecordId) {
      const found = tasks.find((t) => t.id === selectedRecordId);
      if (found) {
        setSelectedTask(found);
        setNoteInput(found.notes);
      }
      clearSelectedRecord();
    }
  }, [selectedRecordId, tasks, clearSelectedRecord]);

  const currentTask = useMemo(
    () => (selectedTask ? tasks.find((t) => t.id === selectedTask.id) || null : null),
    [selectedTask, tasks]
  );

  const canUpdateTask = (task: MinistryTask) =>
    canUpdateTaskInScope({
      permanentPosition: effectivePermanentPosition,
      uid: actorUid || undefined,
      leaderId: currentDemoLeader?.id,
      task,
    });

  const canUpdateCurrentTask = currentTask ? canUpdateTask(currentTask) : false;

  const canDeleteTask = (task: MinistryTask) => {
    if (isGuestUser) return false;
    const isSenior =
      effectivePermanentPosition === PermanentPosition.ChurchOverseer ||
      effectivePermanentPosition === PermanentPosition.AssistantPastor ||
      effectivePermanentPosition === PermanentPosition.Minister;
    return (
      isSenior ||
      Boolean(actorUid && task.createdByUid === actorUid) ||
      Boolean(actorUid && task.assigningLeaderUid === actorUid) ||
      Boolean(currentDemoLeader?.id && task.assigningLeaderId === currentDemoLeader.id)
    );
  };

  const canDeleteCurrentTask = currentTask ? canDeleteTask(currentTask) : false;

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      const mStatus = statusFilter === 'ALL' || t.status === statusFilter;
      const mAssignee = assigneeFilter === 'ALL' || t.assigneeId === assigneeFilter;
      const mQ =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q);
      return mStatus && mAssignee && mQ;
    });
  }, [tasks, search, statusFilter, assigneeFilter]);

  const getStatusColor = (status: TaskStatus) => {
    switch (status) {
      case TaskStatus.Completed:
        return 'text-[#218653]';
      case TaskStatus.Overdue:
        return 'text-[#C74343]';
      case TaskStatus.AcknowledgementPending:
        return 'text-[#D99521]';
      case TaskStatus.InProgress:
        return 'text-[#075B78] dark:text-[#4BA7C5]';
      default:
        return 'text-[#68727D] dark:text-[#9BA3AE]';
    }
  };

  const getPriorityLabel = (p: TaskPriority) =>
    p === TaskPriority.Urgent ? 'text-[#C74343] font-bold' : '';

  const groupedByDeadline = useMemo(() => {
    const map = new Map<string, MinistryTask[]>();
    [...filteredTasks]
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .forEach((t) => {
        const list = map.get(t.deadline) || [];
        list.push(t);
        map.set(t.deadline, list);
      });
    return Array.from(map.entries());
  }, [filteredTasks]);

  const renderEmpty = () => {
    if (tasks.length === 0) {
      return (
        <EmptyState
          icon={CheckSquare}
          title="No tasks have been assigned yet."
          description="Delegate ministry duties to leaders or team members with clear deadlines and acknowledgement tracking."
          actionLabel={capabilities.canAssignTasks ? 'Create First Task' : undefined}
          onAction={capabilities.canAssignTasks ? () => setQuickAction('assign-task') : undefined}
        />
      );
    }
    return (
      <EmptyState
        icon={CheckSquare}
        title="No tasks matched your filters"
        description="Assign a new ministry duty or reset the filters above."
        actionLabel={capabilities.canAssignTasks ? 'Create Task' : undefined}
        onAction={capabilities.canAssignTasks ? () => setQuickAction('assign-task') : undefined}
      />
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Duty Delegation & Tracking`}
        title="Task & Duty Management"
        description="Assign responsibilities, track acknowledgement receipts, monitor deadlines, and update execution progress."
        actions={
          capabilities.canAssignTasks ? (
            <button
              type="button"
              onClick={() => setQuickAction('assign-task')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Create Task
            </button>
          ) : null
        }
      />

      {/* Controls Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EAF3F6] dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] self-start">
          {(
            [
              { id: 'list', label: 'List View' },
              { id: 'kanban', label: 'Kanban Board' },
              { id: 'calendar', label: 'Deadlines Calendar' },
            ] as const
          ).map((vm) => (
            <button
              key={vm.id}
              type="button"
              onClick={() => setViewMode(vm.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                viewMode === vm.id
                  ? 'bg-white dark:bg-[#075B78] text-[#075B78] dark:text-white shadow-sm'
                  : 'text-[#68727D] dark:text-[#9BA3AE] hover:text-[#111318] dark:hover:text-white'
              }`}
            >
              {vm.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-[#68727D] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks..."
              className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] pl-9 pr-3 py-2 text-xs text-[#111318] dark:text-[#FFFFFF]"
            />
          </div>
          <select
            aria-label="Filter by task status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-2 text-xs font-medium"
          >
            <option value="ALL">All Statuses</option>
            {Object.values(TaskStatus).map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by assignee"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-2 text-xs font-medium"
          >
            <option value="ALL">All Assignees</option>
            {leaders.map((l) => (
              <option key={l.id} value={l.id}>
                {l.fullName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* View 1: List View */}
      {viewMode === 'list' && (
        <>
          {filteredTasks.length === 0 ? (
            renderEmpty()
          ) : (
            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F5F6F7] dark:bg-[#111318] text-[#68727D] dark:text-[#9BA3AE]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Task / Duty</th>
                      <th className="px-4 py-3 font-semibold">Assignee</th>
                      <th className="px-4 py-3 font-semibold">Group</th>
                      <th className="px-4 py-3 font-semibold">Deadline</th>
                      <th className="px-4 py-3 font-semibold">Priority</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
                    {filteredTasks.map((task) => {
                      const assignee = getLeaderById(task.assigneeId);
                      const group = getGroupById(task.groupId);
                      return (
                        <tr
                          key={task.id}
                          className="hover:bg-[#EAF3F6]/45 dark:hover:bg-[#075B78]/10 transition-colors"
                        >
                          <td className="px-4 py-3.5 max-w-[300px]">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTask(task);
                                setNoteInput(task.notes);
                              }}
                              className="text-left font-semibold text-sm text-[#111318] dark:text-[#FFFFFF] hover:text-[#075B78] dark:hover:text-[#4BA7C5]"
                            >
                              {task.title}
                            </button>
                            <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
                              By {getLeaderById(task.assigningLeaderId)?.fullName || 'Leader'}
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            {assignee ? (
                              <div className="flex items-center gap-2">
                                <Avatar name={assignee.fullName} src={assignee.avatarUrl} size="xs" />
                                <span className="font-medium whitespace-nowrap">{assignee.fullName}</span>
                              </div>
                            ) : (
                              'Unassigned'
                            )}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap text-[#68727D] dark:text-[#9BA3AE]">
                            {group?.name || 'General'}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap tabular-nums">
                            {task.deadline}
                          </td>
                          <td className={`px-4 py-3.5 whitespace-nowrap ${getPriorityLabel(task.priority)}`}>
                            {task.priority}
                          </td>
                          <td className={`px-4 py-3.5 whitespace-nowrap font-semibold ${getStatusColor(task.status)}`}>
                            {task.status}
                          </td>
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            {task.status === TaskStatus.AcknowledgementPending ? (
                              canUpdateTask(task) ? (
                                <button
                                  type="button"
                                  onClick={() => acknowledgeTask(task.id)}
                                  className="rounded-md border border-[#D99521]/45 px-2.5 py-1 text-xs font-semibold text-[#D99521] hover:bg-[#D99521]/10"
                                >
                                  Acknowledge
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                                  Pending Ack
                                </span>
                              )
                            ) : task.status !== TaskStatus.Completed ? (
                              canUpdateTask(task) ? (
                                <button
                                  type="button"
                                  onClick={() => updateTaskStatus(task.id, TaskStatus.Completed)}
                                  className="rounded-md border border-[#E2E5E8] dark:border-[#2A303C] px-2.5 py-1 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
                                >
                                  Mark Done
                                </button>
                              ) : null
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[#218653] font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Done
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* View 2: Kanban Board */}
      {viewMode === 'kanban' && (
        <>
          {filteredTasks.length === 0 ? (
            renderEmpty()
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
              {BOARD_STATUSES.map((colStatus) => {
                const colTasks = filteredTasks.filter((t) => t.status === colStatus);
                return (
                  <div
                    key={colStatus}
                    className="rounded-xl bg-[#EAF3F6]/55 dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-3 flex flex-col gap-3 min-h-[300px]"
                  >
                    <div className="flex items-center justify-between px-1">
                      <h3 className={`text-xs font-bold ${getStatusColor(colStatus)}`}>
                        {colStatus}
                      </h3>
                      <span className="text-xs font-semibold tabular-nums text-[#68727D] dark:text-[#9BA3AE]">
                        {colTasks.length}
                      </span>
                    </div>
                    <div className="space-y-2.5">
                      {colTasks.map((t) => {
                        const assignee = getLeaderById(t.assigneeId);
                        return (
                          <div
                            key={t.id}
                            className="rounded-lg bg-white dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-3 space-y-2"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTask(t);
                                setNoteInput(t.notes);
                              }}
                              className="text-left text-xs font-bold text-[#111318] dark:text-[#FFFFFF] hover:text-[#075B78] dark:hover:text-[#4BA7C5] line-clamp-2"
                            >
                              {t.title}
                            </button>
                            <div className="flex items-center justify-between text-[11px] text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                              <span>{t.priority}</span>
                              <span>Due {t.deadline}</span>
                            </div>
                            <div className="pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium truncate">
                                {assignee?.fullName || 'Unassigned'}
                              </span>
                              {t.status === TaskStatus.AcknowledgementPending ? (
                                canUpdateTask(t) && (
                                  <button
                                    type="button"
                                    onClick={() => acknowledgeTask(t.id)}
                                    className="text-[11px] font-semibold text-[#D99521] hover:underline shrink-0"
                                  >
                                    Ack
                                  </button>
                                )
                              ) : t.status !== TaskStatus.Completed ? (
                                canUpdateTask(t) && (
                                  <button
                                    type="button"
                                    onClick={() => updateTaskStatus(t.id, TaskStatus.Completed)}
                                    className="text-[11px] font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline shrink-0"
                                  >
                                    Complete
                                  </button>
                                )
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* View 3: Calendar Deadlines View */}
      {viewMode === 'calendar' && (
        <>
          {groupedByDeadline.length === 0 ? (
            renderEmpty()
          ) : (
            <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
              {groupedByDeadline.map(([deadline, items]) => (
                <div key={deadline} className="p-4 flex flex-col sm:flex-row gap-4">
                  <div className="sm:w-44 shrink-0">
                    <p className="font-heading text-sm font-bold text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                      {formatDayMonth(deadline)}
                    </p>
                    <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                      {items.length} task{items.length > 1 ? 's' : ''} due
                    </p>
                  </div>
                  <div className="flex-1 space-y-2">
                    {items.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSelectedTask(t);
                          setNoteInput(t.notes);
                        }}
                        className="w-full text-left rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3.5 py-2.5 flex items-center justify-between gap-3 hover:border-[#075B78] hover:bg-[#EAF3F6]/40 dark:hover:bg-[#075B78]/10"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                            {t.title}
                          </p>
                          <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                            {getLeaderById(t.assigneeId)?.fullName || 'Unassigned'} · {t.priority} priority
                          </p>
                        </div>
                        <span className={`text-xs font-semibold shrink-0 ${getStatusColor(t.status)}`}>
                          {t.status}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Task Detail Modal */}
      <Modal
        open={!!currentTask}
        onClose={() => setSelectedTask(null)}
        title={currentTask?.title || 'Task Details'}
        subtitle={
          currentTask
            ? `Assigned by ${getLeaderById(currentTask.assigningLeaderId)?.fullName || 'Leader'} · Created ${currentTask.createdAt}`
            : ''
        }
        size="lg"
      >
        {currentTask && (
          <div className="space-y-5">
            <p className="text-sm text-[#111318] dark:text-[#E2E5E8]">
              {currentTask.description}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-4 rounded-xl">
              <div>
                <span className="text-[#68727D] dark:text-[#9BA3AE] block">Assigned To</span>
                <span className="mt-0.5 font-semibold text-[#111318] dark:text-[#FFFFFF] block">
                  {getLeaderById(currentTask.assigneeId)?.fullName || 'Unassigned'}
                </span>
              </div>
              <div>
                <span className="text-[#68727D] dark:text-[#9BA3AE] block">Deadline & Priority</span>
                <span className="mt-0.5 font-semibold tabular-nums block">
                  {currentTask.deadline} · {currentTask.priority}
                </span>
              </div>
              <div>
                <span className="text-[#68727D] dark:text-[#9BA3AE] block">Update Status</span>
                <select
                  disabled={!canUpdateCurrentTask}
                  value={currentTask.status}
                  onChange={(e) =>
                    updateTaskStatus(currentTask.id, e.target.value as TaskStatus, noteInput)
                  }
                  className="mt-1 w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-2.5 py-1.5 text-xs font-semibold disabled:opacity-60"
                >
                  {(isGuestUser
                    ? [
                        TaskStatus.AcknowledgementPending,
                        TaskStatus.InProgress,
                        TaskStatus.Completed,
                      ]
                    : Object.values(TaskStatus)
                  ).map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {currentTask.status === TaskStatus.AcknowledgementPending && canUpdateCurrentTask && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#D99521]/40 bg-[#D99521]/10 px-4 py-3">
                <p className="text-xs font-medium text-[#111318] dark:text-[#FFFFFF]">
                  This assignment is awaiting recipient acknowledgement.
                </p>
                <button
                  type="button"
                  onClick={() => acknowledgeTask(currentTask.id)}
                  className="rounded-lg bg-[#075B78] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
                >
                  Acknowledge Receipt
                </button>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1.5">Supporting Progress Notes</label>
              <div className="flex flex-col sm:flex-row gap-2">
                <textarea
                  rows={2}
                  readOnly={!canUpdateCurrentTask}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  className="flex-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-xs read-only:opacity-75"
                  placeholder="Add progress updates or coordination notes..."
                />
                {canUpdateCurrentTask && (
                  <button
                    type="button"
                    onClick={() => updateTask(currentTask.id, { notes: noteInput })}
                    className="self-end px-4 py-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 whitespace-nowrap"
                  >
                    Save Note
                  </button>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C]">
              <h3 className="font-heading text-xs font-bold text-[#111318] dark:text-[#FFFFFF] mb-2 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />
                Assignment & Progress History
              </h3>
              {currentTask.history.length === 0 ? (
                <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">No history entries yet.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {currentTask.history.map((h) => (
                    <li key={h.id} className="flex justify-between gap-4">
                      <span>
                        <strong>{h.actorName}:</strong> {h.action}
                      </span>
                      <span className="text-[#68727D] dark:text-[#9BA3AE] tabular-nums shrink-0">
                        {h.timestamp}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {canDeleteCurrentTask && (
              <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between gap-3">
                <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                  Removing a task records an audit entry and requires confirmation.
                </p>
                <button
                  type="button"
                  onClick={() => setTaskPendingDelete(currentTask)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#C74343]/40 px-3 py-1.5 text-xs font-semibold text-[#C74343] hover:bg-[#C74343]/10 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Task
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(taskPendingDelete)}
        title="Delete Ministry Task"
        description={
          taskPendingDelete
            ? `Are you sure you want to permanently remove "${taskPendingDelete.title}"? If the server rejects or fails to persist this action, the task will be restored automatically.`
            : ''
        }
        confirmLabel="Delete Task"
        variant="danger"
        onCancel={() => setTaskPendingDelete(null)}
        onConfirm={() => {
          const target = taskPendingDelete;
          setTaskPendingDelete(null);
          if (!target) return;
          if (selectedTask?.id === target.id) {
            setSelectedTask(null);
          }
          void deleteTask(target.id);
        }}
      />

      <QuickActionModals
        activeAction={quickAction}
        onClose={() => setQuickAction(null)}
        onSwitchAction={setQuickAction}
      />
    </div>
  );
};
