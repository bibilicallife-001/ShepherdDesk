import React, { useEffect, useState } from 'react';
import { useShepherdDesk } from '../../state/ShepherdDeskContext';
import {
  AnnouncementAudience,
  CalendarEntryType,
  PermanentPosition,
  TaskPriority,
  TaskStatus,
} from '../../types/domain';
import {
  canManageGroupInScope,
  getMonthName,
  getPermittedAnnouncementAudiences,
  hasActiveDelegationFor,
} from '../../utils/permissions';
import { Modal } from '../ui/Modal';

export type QuickActionType =
  | 'add-leader'
  | 'create-group'
  | 'appoint-monthly'
  | 'appoint-weekly'
  | 'create-event'
  | 'assign-task'
  | 'publish-announcement'
  | null;

interface QuickActionModalsProps {
  activeAction: QuickActionType;
  onClose: () => void;
  onSwitchAction?: (next: QuickActionType) => void;
  defaultMonth?: number;
  defaultYear?: number;
  defaultServiceId?: string;
}

const inputCls =
  'w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]';
const labelCls = 'block text-xs font-semibold text-[#111318] dark:text-[#CBD5E1] mb-1.5';

export const QuickActionModals: React.FC<QuickActionModalsProps> = ({
  activeAction,
  onClose,
  onSwitchAction,
  defaultMonth,
  defaultYear,
  defaultServiceId,
}) => {
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();
  const todayIso = now.toISOString().slice(0, 10);
  const resolvedDefaultMonth = defaultMonth ?? currentMonth;
  const resolvedDefaultYear = defaultYear ?? currentYear;
  const yearOptions = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2];
  const {
    leaders,
    groups,
    services,
    delegations,
    activeChurch,
    addLeader,
    createGroup,
    ensureMonthlyPlan,
    appointMonthlyLeader,
    appointWeeklyLeader,
    createCalendarEvent,
    createTask,
    createAnnouncement,
    capabilities,
    currentDemoLeader,
    effectivePermanentPosition,
    actorUid,
    userEmail,
    navigate,
  } = useShepherdDesk();

  const [error, setError] = useState('');

  // Add Leader state
  const [leaderName, setLeaderName] = useState('');
  const [leaderEmail, setLeaderEmail] = useState('');
  const [leaderPhone, setLeaderPhone] = useState('');
  const [leaderPos, setLeaderPos] = useState<PermanentPosition>(PermanentPosition.TeamMember);
  const [leaderTitle, setLeaderTitle] = useState('');
  const [leaderReportsTo, setLeaderReportsTo] = useState('');
  const [leaderIsGuest, setLeaderIsGuest] = useState(false);
  const [leaderGuestOrg, setLeaderGuestOrg] = useState('');
  const [linkToMyUid, setLinkToMyUid] = useState(false);

  // Create Group state
  const [groupName, setGroupName] = useState('');
  const [groupCategory, setGroupCategory] = useState(
    activeChurch.settings.groupCategories[0] || 'Worship & Music'
  );
  const [groupLeaderId, setGroupLeaderId] = useState('');
  const [groupAssistantId, setGroupAssistantId] = useState('');
  const [groupSchedule, setGroupSchedule] = useState('Weekly');
  const [groupDesc, setGroupDesc] = useState('');

  // Appoint Monthly Leader state
  const [planMonth, setPlanMonth] = useState(resolvedDefaultMonth);
  const [planYear, setPlanYear] = useState(resolvedDefaultYear);
  const [monthlyLeaderId, setMonthlyLeaderId] = useState('');
  const [delegateWeekly, setDelegateWeekly] = useState(true);
  const [allowGuestByMonthly, setAllowGuestByMonthly] = useState(
    activeChurch.settings.allowMonthlyLeaderGuestAppointment
  );

  // Appoint Weekly Leader state
  const [weeklyServiceId, setWeeklyServiceId] = useState('');
  const [weeklyLeaderId, setWeeklyLeaderId] = useState('');

  // Create Event state
  const [evtTitle, setEvtTitle] = useState('');
  const [evtType, setEvtType] = useState<CalendarEntryType>('Meeting');
  const [evtDate, setEvtDate] = useState(todayIso);
  const [evtStart, setEvtStart] = useState('10:00');
  const [evtEnd, setEvtEnd] = useState('12:00');
  const [evtVenue, setEvtVenue] = useState(activeChurch.primaryVenue || '');
  const [evtDesc, setEvtDesc] = useState('');

  // Assign Task state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskAssigneeId, setTaskAssigneeId] = useState('');
  const [taskGroupId, setTaskGroupId] = useState('');
  const [taskServiceId, setTaskServiceId] = useState('');
  const [taskDeadline, setTaskDeadline] = useState(todayIso);
  const [taskPriority, setTaskPriority] = useState<TaskPriority>(TaskPriority.Medium);

  // Announcement state
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annAudience, setAnnAudience] = useState<AnnouncementAudience>('All Church Leadership');
  const [annTargetGroupIds, setAnnTargetGroupIds] = useState<string[]>([]);
  const [annPinned, setAnnPinned] = useState(false);
  const [annScheduled, setAnnScheduled] = useState(false);
  const [annPublishDate, setAnnPublishDate] = useState(todayIso);
  const [annExpiryDate, setAnnExpiryDate] = useState('');

  const permittedAudiences = getPermittedAnnouncementAudiences({
    permanentPosition: effectivePermanentPosition,
    uid: actorUid || undefined,
    leaderId: currentDemoLeader?.id,
    delegations,
  });

  useEffect(() => {
    const firstNonGuest = leaders.find((l) => !l.isGuest)?.id || leaders[0]?.id || '';
    if (!groupLeaderId && firstNonGuest) setGroupLeaderId(firstNonGuest);
    if (!monthlyLeaderId && firstNonGuest) setMonthlyLeaderId(firstNonGuest);
    if (!weeklyLeaderId && firstNonGuest) setWeeklyLeaderId(firstNonGuest);
    if (!taskAssigneeId && (leaders[0]?.id || '')) setTaskAssigneeId(leaders[0].id);
    if (!weeklyServiceId && (defaultServiceId || services[0]?.id)) {
      setWeeklyServiceId(defaultServiceId || services[0]?.id || '');
    }
    setPlanMonth(resolvedDefaultMonth);
    setPlanYear(resolvedDefaultYear);
  }, [
    leaders,
    services,
    resolvedDefaultMonth,
    resolvedDefaultYear,
    defaultServiceId,
    groupLeaderId,
    monthlyLeaderId,
    weeklyLeaderId,
    taskAssigneeId,
    weeklyServiceId,
  ]);

  useEffect(() => {
    if (permittedAudiences.length > 0 && !permittedAudiences.includes(annAudience)) {
      setAnnAudience(permittedAudiences[0]);
    }
  }, [permittedAudiences, annAudience]);

  useEffect(() => {
    setAnnTargetGroupIds([]);
    setError('');
  }, [activeAction]);

  const handleClose = () => {
    setError('');
    onClose();
  };

  const renderNeedLeaderNotice = (contextText: string) => (
    <div className="rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/15 border border-[#E2E5E8] dark:border-[#075B78]/30 p-4 space-y-3">
      <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF]">
        Add a leader first
      </p>
      <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
        {contextText}
      </p>
      <button
        type="button"
        onClick={() => {
          if (onSwitchAction) {
            onSwitchAction('add-leader');
          } else {
            handleClose();
            navigate('leadership');
          }
        }}
        className="px-3.5 py-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] text-white text-xs font-semibold"
      >
        Add First Leader
      </button>
    </div>
  );

  if (!activeAction) return null;

  if (activeAction === 'add-leader') {
    return (
      <Modal
        open
        onClose={handleClose}
        title="Add Leader Profile"
        subtitle={`Create a permanent or guest leadership record in ${activeChurch.shortName}`}
        footer={
          <>
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="quick-add-leader-form"
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
            >
              Save Leader
            </button>
          </>
        }
      >
        <form
          id="quick-add-leader-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!leaderName.trim() || !leaderEmail.trim()) {
              setError('Full name and email address are required.');
              return;
            }
            addLeader({
              fullName: leaderName.trim(),
              email: leaderEmail.trim(),
              phone: leaderPhone.trim() || '',
              permanentPosition: leaderIsGuest ? PermanentPosition.Guest : leaderPos,
              customPositionTitle: leaderTitle.trim() || undefined,
              reportsToId: leaderIsGuest ? undefined : leaderReportsTo || undefined,
              isGuest: leaderIsGuest,
              guestOrganization: leaderIsGuest ? leaderGuestOrg.trim() : undefined,
              linkedUid: linkToMyUid && actorUid ? actorUid : undefined,
              groupIds: [],
              responsibilities: [
                leaderTitle.trim() || `Serving as ${leaderIsGuest ? 'Guest Leader' : leaderPos}`,
              ],
              bio: '',
              joinedDate: new Date().toISOString().slice(0, 10),
              activeStatus: leaderIsGuest ? 'Visiting' : 'Active',
            });
            setLeaderName('');
            setLeaderEmail('');
            setLeaderPhone('');
            setLeaderTitle('');
            setLinkToMyUid(false);
            handleClose();
          }}
        >
          {error && <p className="text-xs font-semibold text-[#C74343]">{error}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Full Name *</label>
              <input
                className={inputCls}
                value={leaderName}
                onChange={(e) => setLeaderName(e.target.value)}
                placeholder="Enter full name"
              />
            </div>
            <div>
              <label className={labelCls}>Email Address *</label>
              <input
                type="email"
                className={inputCls}
                value={leaderEmail}
                onChange={(e) => setLeaderEmail(e.target.value)}
                placeholder="Email address"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Phone Number</label>
              <input
                className={inputCls}
                value={leaderPhone}
                onChange={(e) => setLeaderPhone(e.target.value)}
                placeholder="Phone number"
              />
            </div>
            <div>
              <label className={labelCls}>Permanent Position</label>
              <select
                className={inputCls}
                disabled={leaderIsGuest}
                value={leaderIsGuest ? PermanentPosition.Guest : leaderPos}
                onChange={(e) => setLeaderPos(e.target.value as PermanentPosition)}
              >
                {Object.values(PermanentPosition)
                  .filter(
                    (pos) =>
                      pos !== PermanentPosition.ChurchOverseer &&
                      pos !== PermanentPosition.Guest
                  )
                  .map((pos) => (
                    <option key={pos} value={pos}>
                      {pos}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Custom Functional Title</label>
              <input
                className={inputCls}
                value={leaderTitle}
                onChange={(e) => setLeaderTitle(e.target.value)}
                placeholder="Optional role title"
              />
            </div>
            <div>
              <label className={labelCls}>Reports To</label>
              <select
                className={inputCls}
                disabled={leaderIsGuest}
                value={leaderReportsTo}
                onChange={(e) => setLeaderReportsTo(e.target.value)}
              >
                <option value="">None (Top-level)</option>
                {leaders
                  .filter((l) => !l.isGuest)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.fullName} ({l.permanentPosition})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-medium text-[#111318] dark:text-[#CBD5E1] pt-1">
            <input
              type="checkbox"
              checked={leaderIsGuest}
              onChange={(e) => setLeaderIsGuest(e.target.checked)}
              className="rounded border-[#E2E5E8] text-[#075B78] focus:ring-[#075B78]"
            />
            Visiting / Guest Leader (temporary appointment only, not permanent hierarchy)
          </label>

          {actorUid && (
            <label className="flex items-center gap-2.5 text-xs font-medium text-[#111318] dark:text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={linkToMyUid}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setLinkToMyUid(checked);
                  if (checked && !leaderEmail.trim() && userEmail) {
                    setLeaderEmail(userEmail);
                  }
                }}
                className="rounded border-[#E2E5E8] text-[#075B78] focus:ring-[#075B78]"
              />
              Link this record to my signed-in account
            </label>
          )}

          {leaderIsGuest && (
            <div>
              <label className={labelCls}>Home Church / Organization</label>
              <input
                className={inputCls}
                value={leaderGuestOrg}
                onChange={(e) => setLeaderGuestOrg(e.target.value)}
                placeholder="Organization or ministry name"
              />
            </div>
          )}
        </form>
      </Modal>
    );
  }

  if (activeAction === 'create-group') {
    const eligible = leaders.filter((l) => !l.isGuest);
    return (
      <Modal
        open
        onClose={handleClose}
        title="Create Church Group"
        subtitle="Establish a ministry team or operational unit"
        footer={
          eligible.length > 0 ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="quick-create-group-form"
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
              >
                Create Group
              </button>
            </>
          ) : null
        }
      >
        {eligible.length === 0 ? (
          renderNeedLeaderNotice('Before creating a ministry group, add at least one leader who can serve as the Group Leader.')
        ) : (
          <form
            id="quick-create-group-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!groupName.trim() || !groupLeaderId) {
                setError('Group name and Group Leader are required.');
                return;
              }
              createGroup({
                name: groupName.trim(),
                category: groupCategory,
                description: groupDesc.trim() || `${groupName.trim()} ministry operations and coordination.`,
                leaderId: groupLeaderId,
                assistantLeaderId: groupAssistantId || undefined,
                memberIds: [groupLeaderId, ...(groupAssistantId ? [groupAssistantId] : [])],
                meetingSchedule: groupSchedule.trim() || 'Scheduled weekly',
              });
              setGroupName('');
              setGroupDesc('');
              handleClose();
            }}
          >
            {error && <p className="text-xs font-semibold text-[#C74343]">{error}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Group Name *</label>
                <input
                  className={inputCls}
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Enter group or ministry name"
                />
              </div>
              <div>
                <label className={labelCls}>Category</label>
                <select
                  className={inputCls}
                  value={groupCategory}
                  onChange={(e) => setGroupCategory(e.target.value)}
                >
                  {activeChurch.settings.groupCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Appoint Group Leader *</label>
                <select
                  className={inputCls}
                  value={groupLeaderId}
                  onChange={(e) => setGroupLeaderId(e.target.value)}
                >
                  {eligible.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Assistant Group Leader</label>
                <select
                  className={inputCls}
                  value={groupAssistantId}
                  onChange={(e) => setGroupAssistantId(e.target.value)}
                >
                  <option value="">Optional</option>
                  {eligible
                    .filter((l) => l.id !== groupLeaderId)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.fullName}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div>
              <label className={labelCls}>Regular Meeting / Rehearsal Cadence</label>
              <input
                className={inputCls}
                value={groupSchedule}
                onChange={(e) => setGroupSchedule(e.target.value)}
              />
            </div>

            <div>
              <label className={labelCls}>Mandate & Description</label>
              <textarea
                rows={3}
                className={inputCls}
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Describe the group's ministry scope and responsibilities..."
              />
            </div>
          </form>
        )}
      </Modal>
    );
  }

  if (activeAction === 'appoint-monthly') {
    const eligibleLeaders = leaders.filter((l) => !l.isGuest);
    return (
      <Modal
        open
        onClose={handleClose}
        title="Appoint Monthly Service Leader"
        subtitle="Temporary operational appointment by the Church Overseer"
        footer={
          eligibleLeaders.length > 0 ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="quick-appoint-monthly-form"
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
              >
                Confirm Appointment
              </button>
            </>
          ) : null
        }
      >
        {eligibleLeaders.length === 0 ? (
          renderNeedLeaderNotice('Add at least one leader in the Leadership Directory before appointing a Monthly Service Leader.')
        ) : (
          <form
            id="quick-appoint-monthly-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!capabilities.canAppointMonthlyLeader) {
                setError('Only the Church Overseer can appoint a Monthly Service Leader.');
                return;
              }
              if (!monthlyLeaderId) {
                setError('Please select a leader.');
                return;
              }
              const plan = ensureMonthlyPlan(planMonth, planYear, undefined, { deferPersist: true });
              const result = appointMonthlyLeader(
                plan.id,
                monthlyLeaderId,
                delegateWeekly,
                allowGuestByMonthly,
                {
                  month: plan.month,
                  year: plan.year,
                  theme: plan.theme,
                }
              );
              if (!result.ok) {
                setError(result.error || 'Unable to appoint Monthly Service Leader.');
                return;
              }
              handleClose();
            }}
          >
            {error && <p className="text-xs font-semibold text-[#C74343]">{error}</p>}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Month</label>
                <select
                  className={inputCls}
                  value={planMonth}
                  onChange={(e) => setPlanMonth(Number(e.target.value))}
                >
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                    <option key={m} value={m}>
                      {getMonthName(m, planYear).split(' ')[0]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Year</label>
                <select
                  className={inputCls}
                  value={planYear}
                  onChange={(e) => setPlanYear(Number(e.target.value))}
                >
                  {yearOptions.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className={labelCls}>Select Monthly Service Leader</label>
              <select
                className={inputCls}
                value={monthlyLeaderId}
                onChange={(e) => setMonthlyLeaderId(e.target.value)}
              >
                {eligibleLeaders.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.fullName} — {l.permanentPosition}
                    {l.id === activeChurch.overseerId ? ' (Overseer)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex items-start gap-2.5 text-xs text-[#111318] dark:text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={delegateWeekly}
                  onChange={(e) => setDelegateWeekly(e.target.checked)}
                  className="mt-0.5 rounded border-[#E2E5E8] text-[#075B78]"
                />
                <span>
                  <strong>Delegate Weekly Appointment Authority</strong> — Allow this Monthly Leader to appoint and replace Weekly Service Leaders.
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-xs text-[#111318] dark:text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={allowGuestByMonthly}
                  onChange={(e) => setAllowGuestByMonthly(e.target.checked)}
                  className="mt-0.5 rounded border-[#E2E5E8] text-[#075B78]"
                />
                <span>
                  <strong>Permit Guest Leader Appointments</strong> — Allow appointing visiting leaders to services within this month.
                </span>
              </label>
            </div>
          </form>
        )}
      </Modal>
    );
  }

  if (activeAction === 'appoint-weekly') {
    const eligibleLeaders = leaders.filter((l) => !l.isGuest);
    return (
      <Modal
        open
        onClose={handleClose}
        title="Appoint Weekly Service Leader"
        subtitle="Assign temporary service leadership for a scheduled gathering"
        footer={
          eligibleLeaders.length > 0 && services.length > 0 ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="quick-appoint-weekly-form"
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
              >
                Assign Leader
              </button>
            </>
          ) : null
        }
      >
        {eligibleLeaders.length === 0 ? (
          renderNeedLeaderNotice('Add a leader first before assigning Weekly Service Leadership.')
        ) : services.length === 0 ? (
          <div className="rounded-xl bg-[#EAF3F6] dark:bg-[#075B78]/15 border border-[#E2E5E8] dark:border-[#075B78]/30 p-4 space-y-3">
            <p className="text-sm font-semibold">No services scheduled yet</p>
            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Schedule a weekly service inside Monthly Planning or Weekly Services before appointing a Weekly Leader.
            </p>
            <button
              type="button"
              onClick={() => {
                handleClose();
                navigate('monthly-planning');
              }}
              className="px-3.5 py-2 rounded-lg bg-[#075B78] text-white text-xs font-semibold"
            >
              Go to Monthly Planner
            </button>
          </div>
        ) : (
          <form
            id="quick-appoint-weekly-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!weeklyServiceId || !weeklyLeaderId) {
                setError('Please select both a service and a leader.');
                return;
              }
              const result = appointWeeklyLeader(weeklyServiceId, weeklyLeaderId);
              if (!result.ok) {
                setError(result.error || 'Unable to assign Weekly Service Leader.');
                return;
              }
              handleClose();
            }}
          >
            {error && <p className="text-xs font-semibold text-[#C74343]">{error}</p>}
            <div>
              <label className={labelCls}>Target Service</label>
              <select
                className={inputCls}
                value={weeklyServiceId}
                onChange={(e) => setWeeklyServiceId(e.target.value)}
              >
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.date} · {s.title} ({s.weeklyLeaderId ? 'Assigned' : 'Unassigned'})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Weekly Service Leader</label>
              <select
                className={inputCls}
                value={weeklyLeaderId}
                onChange={(e) => setWeeklyLeaderId(e.target.value)}
              >
                {eligibleLeaders.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.fullName} — {l.permanentPosition}
                  </option>
                ))}
              </select>
            </div>
          </form>
        )}
      </Modal>
    );
  }

  if (activeAction === 'create-event') {
    const eventTypes: CalendarEntryType[] = [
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
    return (
      <Modal
        open
        onClose={handleClose}
        title="Schedule Calendar Activity"
        subtitle="Add an activity, service, rehearsal, or briefing to the church calendar"
        footer={
          <>
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="quick-create-event-form"
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
            >
              Save Activity
            </button>
          </>
        }
      >
        <form
          id="quick-create-event-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!evtTitle.trim() || !evtDate) {
              setError('Activity title and date are required.');
              return;
            }
            createCalendarEvent({
              title: evtTitle.trim(),
              type: evtType,
              date: evtDate,
              startTime: evtStart,
              endTime: evtEnd,
              venue: evtVenue.trim() || activeChurch.primaryVenue || 'Main Venue',
              organizerId: currentDemoLeader?.id || activeChurch.overseerId || '',
              description: evtDesc.trim() || `${evtType} scheduled via ShepherdDesk.`,
            });
            setEvtTitle('');
            setEvtDesc('');
            handleClose();
          }}
        >
          {error && <p className="text-xs font-semibold text-[#C74343]">{error}</p>}
          <div>
            <label className={labelCls}>Activity Title *</label>
            <input
              className={inputCls}
              value={evtTitle}
              onChange={(e) => setEvtTitle(e.target.value)}
              placeholder="Enter activity or event title"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Category</label>
              <select
                className={inputCls}
                value={evtType}
                onChange={(e) => setEvtType(e.target.value as CalendarEntryType)}
              >
                {eventTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Date *</label>
              <input
                type="date"
                className={inputCls}
                value={evtDate}
                onChange={(e) => setEvtDate(e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Start Time</label>
              <input
                type="time"
                className={inputCls}
                value={evtStart}
                onChange={(e) => setEvtStart(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls}>End Time</label>
              <input
                type="time"
                className={inputCls}
                value={evtEnd}
                onChange={(e) => setEvtEnd(e.target.value)}
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={labelCls}>Venue</label>
              <input
                className={inputCls}
                value={evtVenue}
                onChange={(e) => setEvtVenue(e.target.value)}
                placeholder="Venue"
              />
            </div>
          </div>
          <div>
            <label className={labelCls}>Description</label>
            <textarea
              rows={3}
              className={inputCls}
              value={evtDesc}
              onChange={(e) => setEvtDesc(e.target.value)}
              placeholder="Operational instructions, setup needs, or participants..."
            />
          </div>
        </form>
      </Modal>
    );
  }

  if (activeAction === 'assign-task') {
    return (
      <Modal
        open
        onClose={handleClose}
        title="Assign Task or Duty"
        subtitle="Delegate an operational responsibility with deadline and acknowledgement tracking"
        footer={
          leaders.length > 0 ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="quick-assign-task-form"
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50]"
              >
                Assign Task
              </button>
            </>
          ) : null
        }
      >
        {leaders.length === 0 ? (
          renderNeedLeaderNotice('Add at least one leader or team member before assigning tasks.')
        ) : (
          <form
            id="quick-assign-task-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmedTitle = taskTitle.trim();
              if (trimmedTitle.length < 2 || !taskAssigneeId) {
                setError('Task title (at least 2 characters) and assignee are required.');
                return;
              }
              createTask({
                title: taskTitle.trim(),
                description: taskDesc.trim() || 'Ministry operational assignment.',
                assigneeId: taskAssigneeId,
                assigningLeaderId: currentDemoLeader?.id || activeChurch.overseerId || '',
                groupId: taskGroupId || undefined,
                serviceId: taskServiceId || undefined,
                deadline: taskDeadline,
                priority: taskPriority,
                status: activeChurch.settings.requireTaskAcknowledgement
                  ? TaskStatus.AcknowledgementPending
                  : TaskStatus.NotStarted,
                notes: '',
              });
              setTaskTitle('');
              setTaskDesc('');
              handleClose();
            }}
          >
            {error && <p className="text-xs font-semibold text-[#C74343]">{error}</p>}
            <div>
              <label className={labelCls}>Task Title *</label>
              <input
                className={inputCls}
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Enter task or duty title"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Assign To *</label>
                <select
                  className={inputCls}
                  value={taskAssigneeId}
                  onChange={(e) => setTaskAssigneeId(e.target.value)}
                >
                  {leaders.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.fullName} ({l.permanentPosition})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Priority</label>
                <select
                  className={inputCls}
                  value={taskPriority}
                  onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                >
                  {Object.values(TaskPriority).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelCls}>Deadline</label>
                <input
                  type="date"
                  className={inputCls}
                  value={taskDeadline}
                  onChange={(e) => setTaskDeadline(e.target.value)}
                />
              </div>
              <div>
                <label className={labelCls}>Associated Group</label>
                <select
                  className={inputCls}
                  value={taskGroupId}
                  onChange={(e) => setTaskGroupId(e.target.value)}
                >
                  <option value="">None</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Associated Service</label>
                <select
                  className={inputCls}
                  value={taskServiceId}
                  onChange={(e) => setTaskServiceId(e.target.value)}
                >
                  <option value="">None</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.date} · {s.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className={labelCls}>Instructions & Notes</label>
              <textarea
                rows={3}
                className={inputCls}
                value={taskDesc}
                onChange={(e) => setTaskDesc(e.target.value)}
                placeholder="Outline expected outcome, checklist expectations, or coordination notes..."
              />
            </div>
          </form>
        )}
      </Modal>
    );
  }

  if (activeAction === 'publish-announcement') {
    const isSeniorLead =
      effectivePermanentPosition === PermanentPosition.ChurchOverseer ||
      effectivePermanentPosition === PermanentPosition.AssistantPastor ||
      effectivePermanentPosition === PermanentPosition.Minister;
    const hasChurchWidePublish = hasActiveDelegationFor({
      delegations,
      uid: actorUid || undefined,
      leaderId: currentDemoLeader?.id,
      authority: 'PUBLISH_ANNOUNCEMENTS',
      scopeType: 'Church-wide',
    });
    const selectableGroups =
      isSeniorLead || hasChurchWidePublish
        ? groups
        : groups.filter(
            (g) =>
              canManageGroupInScope({
                permanentPosition: effectivePermanentPosition,
                uid: actorUid || undefined,
                leaderId: currentDemoLeader?.id,
                group: g,
                delegations,
              }) ||
              hasActiveDelegationFor({
                delegations,
                uid: actorUid || undefined,
                leaderId: currentDemoLeader?.id,
                authority: 'PUBLISH_ANNOUNCEMENTS',
                scopeType: 'Ministry Group',
                scopeId: g.id,
              })
          );

    return (
      <Modal
        open
        onClose={handleClose}
        title="Publish Internal Announcement"
        subtitle="Communicate operational directives or notices to church leadership"
        footer={
          <>
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="quick-announcement-form"
              disabled={permittedAudiences.length === 0}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] text-white text-sm font-semibold hover:bg-[#043B50] disabled:opacity-50"
            >
              {annScheduled ? 'Schedule Announcement' : 'Publish Now'}
            </button>
          </>
        }
      >
        <form
          id="quick-announcement-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!annTitle.trim() || !annBody.trim()) {
              setError('Title and announcement message are required.');
              return;
            }
            if (
              annAudience === 'Selected Groups' &&
              selectableGroups.length > 0 &&
              annTargetGroupIds.length === 0 &&
              !isSeniorLead &&
              !hasChurchWidePublish
            ) {
              setError('Select at least one authorized ministry group for this announcement.');
              return;
            }
            const created = createAnnouncement({
              title: annTitle.trim(),
              body: annBody.trim(),
              authorId: currentDemoLeader?.id || activeChurch.overseerId || '',
              audience: annAudience,
              targetGroupIds: annAudience === 'Selected Groups' ? annTargetGroupIds : undefined,
              status: annScheduled ? 'Scheduled' : 'Published',
              publishDate: annPublishDate,
              expirationDate: annExpiryDate || undefined,
              isPinned: annPinned,
            });
            if (!created) return;
            setAnnTitle('');
            setAnnBody('');
            setAnnTargetGroupIds([]);
            handleClose();
          }}
        >
          {error && <p className="text-xs font-semibold text-[#C74343]">{error}</p>}
          <div>
            <label className={labelCls}>Announcement Headline *</label>
            <input
              className={inputCls}
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="Enter announcement title"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Target Audience</label>
              <select
                className={inputCls}
                value={annAudience}
                onChange={(e) => setAnnAudience(e.target.value as AnnouncementAudience)}
              >
                {permittedAudiences.map((aud) => (
                  <option key={aud} value={aud}>
                    {aud}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Expiration Date (Optional)</label>
              <input
                type="date"
                className={inputCls}
                value={annExpiryDate}
                onChange={(e) => setAnnExpiryDate(e.target.value)}
              />
            </div>
          </div>
          {annAudience === 'Selected Groups' && (
            <div>
              <label className={labelCls}>Target Ministry Groups</label>
              {selectableGroups.length === 0 ? (
                <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  No ministry groups available within your publishing scope.
                </p>
              ) : (
                <div className="max-h-32 overflow-y-auto rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {selectableGroups.map((g) => {
                    const checked = annTargetGroupIds.includes(g.id);
                    return (
                      <label key={g.id} className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAnnTargetGroupIds((prev) =>
                              checked ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                            )
                          }
                          className="rounded border-[#E2E5E8] text-[#075B78]"
                        />
                        <span className="truncate">{g.name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          <div>
            <label className={labelCls}>Message Body *</label>
            <textarea
              rows={4}
              className={inputCls}
              value={annBody}
              onChange={(e) => setAnnBody(e.target.value)}
              placeholder="Write clear, actionable communication for leaders..."
            />
          </div>
          <div className="flex flex-wrap items-center gap-5 pt-1">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={annPinned}
                onChange={(e) => setAnnPinned(e.target.checked)}
                className="rounded border-[#E2E5E8] text-[#075B78]"
              />
              Pin to top of announcements
            </label>
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={annScheduled}
                onChange={(e) => setAnnScheduled(e.target.checked)}
                className="rounded border-[#E2E5E8] text-[#075B78]"
              />
              Schedule for future date
            </label>
            {annScheduled && (
              <input
                type="date"
                className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                value={annPublishDate}
                onChange={(e) => setAnnPublishDate(e.target.value)}
              />
            )}
          </div>
        </form>
      </Modal>
    );
  }

  return null;
};
