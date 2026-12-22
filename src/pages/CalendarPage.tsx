import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Plus,
} from 'lucide-react';
import { QuickActionModals, QuickActionType } from '../components/modals/QuickActionModals';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { CalendarEntryType, CalendarEvent } from '../types/domain';
import { canEditCalendarEventInScope, formatDayMonth, getMonthName } from '../utils/permissions';

type CalendarViewMode = 'month' | 'week' | 'day' | 'agenda';

const ENTRY_TYPES: CalendarEntryType[] = [
  'Regular Service',
  'Midweek Service',
  'Special Service',
  'Conference',
  'Meeting',
  'Rehearsal',
  'Group Activity',
  'Leadership Appointment',
  'Task Deadline',
  'Guest Engagement',
];

export const CalendarPage: React.FC = () => {
  const {
    activeChurch,
    calendarEvents,
    delegations,
    capabilities,
    actorUid,
    currentDemoLeader,
    effectivePermanentPosition,
    getLeaderById,
    getGroupById,
    updateCalendarEvent,
    selectedRecordId,
    clearSelectedRecord,
    navigate,
  } = useShepherdDesk();

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [cursorDate, setCursorDate] = useState<string>(todayStr);
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editVenue, setEditVenue] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [quickAction, setQuickAction] = useState<QuickActionType>(null);

  useEffect(() => {
    setTypeFilter('ALL');
    setSelectedEvent(null);
    setEditing(false);
    setEditTitle('');
    setEditVenue('');
    setEditDesc('');
    setQuickAction(null);
  }, [activeChurch.id]);

  useEffect(() => {
    if (selectedRecordId) {
      const found = calendarEvents.find((e) => e.id === selectedRecordId);
      if (found) {
        setSelectedEvent(found);
        setCursorDate(found.date);
      }
      clearSelectedRecord();
    }
  }, [selectedRecordId, calendarEvents, clearSelectedRecord]);

  const parsedCursor = useMemo(() => {
    const [y, m, d] = cursorDate.split('-').map(Number);
    const now = new Date();
    return {
      year: y || now.getFullYear(),
      month: m || now.getMonth() + 1,
      day: d || now.getDate(),
    };
  }, [cursorDate]);

  const filteredEvents = useMemo(
    () =>
      calendarEvents.filter((e) =>
        typeFilter === 'ALL' ? true : e.type === typeFilter
      ),
    [calendarEvents, typeFilter]
  );

  // Build Month Grid
  const monthDays = useMemo(() => {
    const first = new Date(parsedCursor.year, parsedCursor.month - 1, 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(parsedCursor.year, parsedCursor.month, 0).getDate();
    const cells: Array<{ dateStr: string; dayNum: number; inMonth: boolean }> = [];

    for (let i = 0; i < startOffset; i++) {
      const prevDate = new Date(parsedCursor.year, parsedCursor.month - 1, 1 - (startOffset - i));
      const y = prevDate.getFullYear();
      const m = String(prevDate.getMonth() + 1).padStart(2, '0');
      const day = String(prevDate.getDate()).padStart(2, '0');
      cells.push({
        dateStr: `${y}-${m}-${day}`,
        dayNum: prevDate.getDate(),
        inMonth: false,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(parsedCursor.year, parsedCursor.month - 1, d);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const day = String(dt.getDate()).padStart(2, '0');
      cells.push({ dateStr: `${y}-${m}-${day}`, dayNum: d, inMonth: true });
    }
    while (cells.length % 7 !== 0) {
      const nextOffset = cells.length - (startOffset + daysInMonth) + 1;
      const dt = new Date(parsedCursor.year, parsedCursor.month, nextOffset);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const day = String(dt.getDate()).padStart(2, '0');
      cells.push({
        dateStr: `${y}-${m}-${day}`,
        dayNum: dt.getDate(),
        inMonth: false,
      });
    }
    return cells;
  }, [parsedCursor]);

  // Build Week Dates
  const weekDates = useMemo(() => {
    const base = new Date(parsedCursor.year, parsedCursor.month - 1, parsedCursor.day);
    const sun = new Date(base);
    sun.setDate(base.getDate() - base.getDay());
    return Array.from({ length: 7 }, (_, idx) => {
      const dt = new Date(sun);
      dt.setDate(sun.getDate() + idx);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const d = String(dt.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    });
  }, [parsedCursor]);

  const shiftPeriod = (dir: -1 | 1) => {
    const dt = new Date(parsedCursor.year, parsedCursor.month - 1, parsedCursor.day);
    if (viewMode === 'month') {
      dt.setMonth(dt.getMonth() + dir);
    } else if (viewMode === 'week') {
      dt.setDate(dt.getDate() + dir * 7);
    } else {
      dt.setDate(dt.getDate() + dir);
    }
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    setCursorDate(`${y}-${m}-${d}`);
  };

  const openEventDetail = (evt: CalendarEvent) => {
    setSelectedEvent(evt);
    setEditTitle(evt.title);
    setEditVenue(evt.venue);
    setEditDesc(evt.description);
    setEditing(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Unified Schedule`}
        title="Church Calendar & Events"
        description="View regular and special services, conferences, rehearsals, meetings, group activities, and task deadlines."
        actions={
          capabilities.canCreateEvents ? (
            <button
              type="button"
              onClick={() => setQuickAction('create-event')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Schedule Activity
            </button>
          ) : null
        }
      />

      {/* Toolbar: View Modes, Period Navigator, Category Filter */}
      <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EAF3F6] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C]">
            {(
              [
                { id: 'month', label: 'Monthly' },
                { id: 'week', label: 'Weekly' },
                { id: 'day', label: 'Daily' },
                { id: 'agenda', label: 'Agenda' },
              ] as const
            ).map((vm) => (
              <button
                key={vm.id}
                type="button"
                onClick={() => setViewMode(vm.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  viewMode === vm.id
                    ? 'bg-white dark:bg-[#075B78] text-[#075B78] dark:text-white shadow-sm'
                    : 'text-[#68727D] dark:text-[#9BA3AE] hover:text-[#111318] dark:hover:text-white'
                }`}
              >
                {vm.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftPeriod(-1)}
              aria-label="Previous period"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF] tabular-nums">
              {viewMode === 'day'
                ? formatDayMonth(cursorDate)
                : getMonthName(parsedCursor.month, parsedCursor.year)}
            </span>
            <button
              type="button"
              onClick={() => shiftPeriod(1)}
              aria-label="Next period"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <select
          aria-label="Filter calendar by entry type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-xs font-medium text-[#111318] dark:text-[#FFFFFF]"
        >
          <option value="ALL">All Calendar Categories</option>
          {ENTRY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      {/* Empty prompt banner when calendar has zero activities */}
      {calendarEvents.length === 0 && (viewMode === 'month' || viewMode === 'week') && (
        <div className="rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/15 border border-[#E2E5E8] dark:border-[#075B78]/30 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
              No activities scheduled yet.
            </p>
            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Schedule services, meetings, rehearsals, or group events to populate the calendar.
            </p>
          </div>
          {capabilities.canCreateEvents && (
            <button
              type="button"
              onClick={() => setQuickAction('create-event')}
              className="shrink-0 px-3.5 py-2 rounded-lg bg-[#075B78] text-white text-xs font-semibold hover:bg-[#043B50] whitespace-nowrap"
            >
              Schedule First Activity
            </button>
          )}
        </div>
      )}

      {/* View 1: Monthly Grid */}
      {viewMode === 'month' && (
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] overflow-hidden">
          <div className="grid grid-cols-7 border-b border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318]">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div
                key={d}
                className="py-2.5 text-center text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE]"
              >
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 divide-x divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
            {monthDays.map((cell) => {
              const dayEvents = filteredEvents.filter((e) => e.date === cell.dateStr);
              const isSelected = cell.dateStr === cursorDate;
              return (
                <div
                  key={cell.dateStr}
                  onClick={() => setCursorDate(cell.dateStr)}
                  className={`min-h-[92px] sm:min-h-[112px] p-1.5 sm:p-2 cursor-pointer transition-colors ${
                    !cell.inMonth
                      ? 'bg-[#F5F6F7] dark:bg-[#111318]/60 text-[#68727D]/60 dark:text-[#9BA3AE]/40'
                      : isSelected
                      ? 'bg-[#EAF3F6] dark:bg-[#075B78]/20'
                      : 'hover:bg-[#F5F6F7] dark:hover:bg-[#075B78]/10'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-xs font-semibold tabular-nums ${
                        cell.dateStr === todayStr
                          ? 'px-1.5 py-0.5 rounded bg-[#075B78] text-white'
                          : ''
                      }`}
                    >
                      {cell.dayNum}
                    </span>
                  </div>
                  <div className="mt-1 space-y-1">
                    {dayEvents.slice(0, 3).map((evt) => (
                      <button
                        key={evt.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEventDetail(evt);
                        }}
                        className="w-full text-left rounded px-1.5 py-0.5 text-[11px] font-medium bg-[#EAF3F6] dark:bg-[#075B78]/30 text-[#075B78] dark:text-[#4BA7C5] hover:bg-[#075B78] hover:text-white truncate block transition-colors"
                      >
                        <span className="tabular-nums">{evt.startTime}</span> {evt.title}
                      </button>
                    ))}
                    {dayEvents.length > 3 && (
                      <span className="block text-[10px] font-semibold text-[#075B78] dark:text-[#4BA7C5] px-1">
                        +{dayEvents.length - 3} more
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* View 2: Weekly Columns */}
      {viewMode === 'week' && (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
          {weekDates.map((dStr) => {
            const dayEvts = filteredEvents.filter((e) => e.date === dStr);
            return (
              <div
                key={dStr}
                className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-3 flex flex-col gap-2 min-h-[200px]"
              >
                <div className="pb-2 border-b border-[#E2E5E8] dark:border-[#2A303C] text-xs font-bold text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                  {formatDayMonth(dStr)}
                </div>
                {dayEvts.length === 0 ? (
                  <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                    No activities
                  </p>
                ) : (
                  dayEvts.map((evt) => (
                    <button
                      key={evt.id}
                      type="button"
                      onClick={() => openEventDetail(evt)}
                      className="text-left rounded-lg bg-[#F5F6F7] dark:bg-[#111318] p-2 text-xs hover:border-[#075B78] border border-[#E2E5E8] dark:border-[#2A303C]"
                    >
                      <p className="font-semibold text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                        {evt.startTime}
                      </p>
                      <p className="font-semibold text-[#111318] dark:text-[#FFFFFF] line-clamp-2">
                        {evt.title}
                      </p>
                      <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
                        {evt.type}
                      </p>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* View 3: Daily View */}
      {viewMode === 'day' && (
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
              Schedule for {formatDayMonth(cursorDate)}
            </h2>
            <input
              type="date"
              value={cursorDate}
              onChange={(e) => setCursorDate(e.target.value)}
              className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-1.5 text-xs"
            />
          </div>
          {filteredEvents.filter((e) => e.date === cursorDate).length === 0 ? (
            <EmptyState
              icon={CalendarIcon}
              title={calendarEvents.length === 0 ? 'No activities scheduled yet.' : 'No activities scheduled for this day.'}
              description="Select another date or schedule a new service, meeting, or group activity."
              actionLabel={capabilities.canCreateEvents ? 'Schedule First Activity' : undefined}
              onAction={capabilities.canCreateEvents ? () => setQuickAction('create-event') : undefined}
            />
          ) : (
            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C]">
              {filteredEvents
                .filter((e) => e.date === cursorDate)
                .map((evt) => (
                  <button
                    key={evt.id}
                    type="button"
                    onClick={() => openEventDetail(evt)}
                    className="w-full text-left py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#EAF3F6]/50 dark:hover:bg-[#075B78]/15 px-3 rounded-lg"
                  >
                    <div>
                      <p className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] tabular-nums">
                        {evt.startTime} – {evt.endTime} · {evt.type}
                      </p>
                      <p className="mt-1 font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                        {evt.title}
                      </p>
                      <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                        {evt.description}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-[#68727D] dark:text-[#9BA3AE] shrink-0">
                      {evt.venue}
                    </span>
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {/* View 4: Agenda List */}
      {viewMode === 'agenda' && (
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] divide-y divide-[#E2E5E8] dark:divide-[#2A303C] overflow-hidden">
          {filteredEvents.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={CalendarIcon}
                title={calendarEvents.length === 0 ? 'No activities scheduled yet.' : 'No matching calendar entries'}
                description={
                  calendarEvents.length === 0
                    ? 'Schedule your first service, rehearsal, council meeting, or ministry activity.'
                    : 'Try clearing the category filter or adding a new activity.'
                }
                actionLabel={capabilities.canCreateEvents ? 'Schedule First Activity' : undefined}
                onAction={capabilities.canCreateEvents ? () => setQuickAction('create-event') : undefined}
              />
            </div>
          ) : (
            filteredEvents.map((evt) => {
              const org = getLeaderById(evt.organizerId);
              return (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => openEventDetail(evt)}
                  className="w-full text-left px-5 py-4 hover:bg-[#EAF3F6]/60 dark:hover:bg-[#075B78]/15 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#075B78] dark:text-[#4BA7C5] font-semibold tabular-nums">
                      <span>{formatDayMonth(evt.date)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {evt.startTime}–{evt.endTime}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{evt.type}</span>
                    </div>
                    <h3 className="mt-1 font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                      {evt.title}
                    </h3>
                    <p className="mt-0.5 text-xs text-[#68727D] dark:text-[#9BA3AE] line-clamp-1">
                      {evt.description}
                    </p>
                  </div>
                  <div className="text-xs text-[#68727D] dark:text-[#9BA3AE] sm:text-right shrink-0">
                    <p className="font-medium text-[#111318] dark:text-[#E2E5E8]">{evt.venue}</p>
                    <p>Coordinator: {org?.fullName || 'Church Office'}</p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Event Detail & Edit Modal */}
      <Modal
        open={!!selectedEvent}
        onClose={() => setSelectedEvent(null)}
        title={selectedEvent?.title || 'Event Details'}
        subtitle={
          selectedEvent
            ? `${selectedEvent.type} · ${formatDayMonth(selectedEvent.date)}`
            : ''
        }
        size="md"
        footer={
          selectedEvent &&
          canEditCalendarEventInScope({
            permanentPosition: effectivePermanentPosition,
            uid: actorUid || undefined,
            leaderId: currentDemoLeader?.id,
            event: selectedEvent,
            delegations,
          }) ? (
            editing ? (
              <>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateCalendarEvent(selectedEvent.id, {
                      title: editTitle.trim() || selectedEvent.title,
                      venue: editVenue.trim() || selectedEvent.venue,
                      description: editDesc,
                    });
                    setSelectedEvent({
                      ...selectedEvent,
                      title: editTitle.trim() || selectedEvent.title,
                      venue: editVenue.trim() || selectedEvent.venue,
                      description: editDesc,
                    });
                    setEditing(false);
                  }}
                  className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
                >
                  Save Changes
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20"
              >
                Edit Event
              </button>
            )
          ) : null
        }
      >
        {selectedEvent && (
          <div className="space-y-4 text-sm">
            {editing ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Title</label>
                  <input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Venue</label>
                  <input
                    value={editVenue}
                    onChange={(e) => setEditVenue(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Description</label>
                  <textarea
                    rows={3}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm"
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 text-xs bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-3.5 rounded-lg">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                    <span className="tabular-nums font-medium">
                      {selectedEvent.startTime} – {selectedEvent.endTime}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                    <span className="font-medium">{selectedEvent.venue}</span>
                  </div>
                </div>
                <p className="text-sm text-[#111318] dark:text-[#E2E5E8] leading-relaxed">
                  {selectedEvent.description}
                </p>
                <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] text-xs text-[#68727D] dark:text-[#9BA3AE] space-y-1">
                  <p>
                    Coordinator: <strong className="text-[#111318] dark:text-[#FFFFFF]">{getLeaderById(selectedEvent.organizerId)?.fullName || 'Church Office'}</strong>
                  </p>
                  {selectedEvent.relatedGroupId && (
                    <p>
                      Ministry Group:{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEvent(null);
                          navigate('groups', selectedEvent.relatedGroupId);
                        }}
                        className="font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
                      >
                        {getGroupById(selectedEvent.relatedGroupId)?.name}
                      </button>
                    </p>
                  )}
                  {selectedEvent.relatedServiceId && (
                    <p>
                      Linked Service:{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEvent(null);
                          navigate('services', selectedEvent.relatedServiceId);
                        }}
                        className="font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline"
                      >
                        Open Service Workspace →
                      </button>
                    </p>
                  )}
                </div>
              </>
            )}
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
