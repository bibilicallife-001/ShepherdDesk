import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { getFirebaseAuthInstance } from '../../lib/firebase';
import { useShepherdDesk } from '../../state/ShepherdDeskContext';
import { JoinRequestRecord, JoinRequestStatus, PermanentPosition } from '../../types/domain';
import { ALLOWED_JOIN_APPROVAL_POSITIONS } from '../../utils/validation';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { EmptyState } from '../ui/EmptyState';

type StatusFilter = JoinRequestStatus | 'All';

interface PendingDecision {
  request: JoinRequestRecord;
  decision: 'Approved' | 'Declined';
  position: PermanentPosition;
  reason: string;
}

async function fetchWithSingleTokenRetry(
  url: string,
  init: RequestInit
): Promise<Response> {
  const auth = getFirebaseAuthInstance();
  const user = auth?.currentUser;
  if (!user) {
    throw new Error('Authentication session expired. Please sign in again.');
  }
  let token: string;
  try {
    token = await user.getIdToken();
  } catch {
    throw new Error('Could not verify your sign-in session. Please refresh or sign in again.');
  }
  const send = (bearer: string) =>
    fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${bearer}`,
      },
    });

  let res = await send(token);
  if (res.status === 401) {
    let refreshed: string | null = null;
    try {
      refreshed = await user.getIdToken(true);
    } catch {
      throw new Error('Authentication session expired. Please sign in again.');
    }
    if (refreshed) {
      res = await send(refreshed);
    }
  }
  return res;
}

export const JoinRequestsPanel: React.FC = () => {
  const { activeChurch, effectivePermanentPosition, pushToast } = useShepherdDesk();
  const isOverseer = effectivePermanentPosition === PermanentPosition.ChurchOverseer;

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Pending');
  const [requests, setRequests] = useState<JoinRequestRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedPositions, setSelectedPositions] = useState<Record<string, PermanentPosition>>({});
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});
  const [submittingUid, setSubmittingUid] = useState<string | null>(null);
  const [pendingDecision, setPendingDecision] = useState<PendingDecision | null>(null);

  const requestSeqRef = useRef(0);
  const activeChurchIdRef = useRef(activeChurch.id);

  useEffect(() => {
    activeChurchIdRef.current = activeChurch.id;
    requestSeqRef.current += 1;
    setRequests([]);
    setSelectedPositions({});
    setDeclineReasons({});
    setPendingDecision(null);
    setSubmittingUid(null);
    setErrorMsg('');
    setLoading(false);
  }, [activeChurch.id]);

  const loadRequests = useCallback(async () => {
    if (!isOverseer || !activeChurch.id) return;
    const reqChurchId = activeChurch.id;
    const reqSeq = ++requestSeqRef.current;
    const isStale = () =>
      reqSeq !== requestSeqRef.current || activeChurchIdRef.current !== reqChurchId;

    setLoading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams({
        churchId: reqChurchId,
        status: statusFilter,
      });
      const res = await fetchWithSingleTokenRetry(`/api/membership/join-requests?${qs.toString()}`, {
        method: 'GET',
      });
      const payload = (await res.json().catch(() => ({}))) as {
        requests?: JoinRequestRecord[];
        error?: string;
      };
      if (isStale()) return;
      if (!res.ok) {
        setRequests([]);
        setErrorMsg(payload.error || 'Unable to load join requests for this workspace.');
        return;
      }
      setRequests(Array.isArray(payload.requests) ? payload.requests : []);
    } catch (err) {
      if (isStale()) return;
      setRequests([]);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach join-request service.');
    } finally {
      if (!isStale()) {
        setLoading(false);
      }
    }
  }, [activeChurch.id, isOverseer, statusFilter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const executeDecision = useCallback(
    async (pending: PendingDecision) => {
      const { request, decision, position, reason } = pending;
      if (decision === 'Approved' && position === PermanentPosition.ChurchOverseer) {
        setErrorMsg('A join request can never create, replace, or assign a Church Overseer.');
        return;
      }

      const targetChurchId = activeChurch.id;
      const isChurchChanged = () => activeChurchIdRef.current !== targetChurchId;

      setSubmittingUid(request.uid);
      setErrorMsg('');
      try {
        const res = await fetchWithSingleTokenRetry(
          `/api/membership/join-requests/${encodeURIComponent(request.uid)}/decision`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              churchId: targetChurchId,
              decision,
              ...(decision === 'Approved' ? { permanentPosition: position } : {}),
              ...(decision === 'Declined' && reason.trim() ? { reason: reason.trim() } : {}),
            }),
          }
        );
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        if (isChurchChanged()) return;
        if (!res.ok) {
          const msg = payload.error || 'Server rejected this join-request decision.';
          setErrorMsg(msg);
          pushToast('Decision blocked', msg, 'warning');
          return;
        }
        pushToast(
          decision === 'Approved' ? 'Member approved' : 'Request declined',
          decision === 'Approved'
            ? `${request.fullName} joined as ${position}.`
            : `${request.fullName}'s request has been declined.`
        );
        await loadRequests();
      } catch (err) {
        if (isChurchChanged()) return;
        const msg = err instanceof Error ? err.message : 'Could not complete decision.';
        setErrorMsg(msg);
        pushToast('Decision failed', msg, 'warning');
      } finally {
        if (!isChurchChanged()) {
          setSubmittingUid(null);
        }
      }
    },
    [activeChurch.id, loadRequests, pushToast]
  );

  if (!isOverseer) {
    return (
      <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-[#C74343] shrink-0 mt-0.5" />
          <div>
            <h3 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
              Church Overseer Authorization Required
            </h3>
            <p className="mt-1 text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Only the active Church Overseer can review, approve, or decline workspace join requests.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EAF3F6] dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] self-start">
          {(['Pending', 'Approved', 'Declined', 'All'] as StatusFilter[]).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-[#075B78] text-[#075B78] dark:text-white shadow-sm'
                  : 'text-[#68727D] dark:text-[#9BA3AE] hover:text-[#111318] dark:hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadRequests()}
          className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-2 text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Requests
        </button>
      </div>

      <div className="rounded-xl border border-[#075B78]/25 bg-[#EAF3F6]/60 dark:bg-[#075B78]/10 px-4 py-3 text-xs text-[#111318] dark:text-[#E2E5E8]">
        Approved applicants receive active membership and a directory record under the assigned
        position. <strong>Church Overseer</strong> cannot be assigned via a join request.
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-[#C74343]/40 bg-[#C74343]/10 px-4 py-3 text-xs text-[#C74343] dark:text-[#F49B9B]"
        >
          {errorMsg}
        </div>
      )}

      {loading && requests.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-8 text-center text-xs text-[#68727D] dark:text-[#9BA3AE]">
          Loading join requests...
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={Clock}
          title={
            statusFilter === 'Pending'
              ? 'No pending join requests'
              : `No ${statusFilter.toLowerCase()} join requests found`
          }
          description="Share your Church Workspace ID only with verified ministry leaders or team members."
        />
      ) : (
        <div className="space-y-3">
          {requests.map((req) => {
            const assignedPos = selectedPositions[req.uid] || PermanentPosition.TeamMember;
            const reason = declineReasons[req.uid] || '';
            const isPending = req.status === 'Pending';
            const isBusy = submittingUid === req.uid;

            return (
              <div
                key={req.uid}
                className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <p className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                      {req.fullName}
                    </p>
                    <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                      Submitted {req.createdAt ? req.createdAt.slice(0, 10) : 'Recently'} ·
                      Applicant ID: <span className="font-mono">{req.uid}</span>
                    </p>
                    {req.note && (
                      <p className="mt-1.5 text-xs text-[#111318] dark:text-[#E2E5E8]">
                        “{req.note}”
                      </p>
                    )}
                  </div>
                  <span
                    className={`text-xs font-semibold shrink-0 ${
                      req.status === 'Approved'
                        ? 'text-[#218653]'
                        : req.status === 'Declined'
                        ? 'text-[#C74343]'
                        : 'text-[#D99521]'
                    }`}
                  >
                    {req.status}
                  </span>
                </div>

                {isPending && (
                  <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                    <div className="lg:col-span-4">
                      <label className="block text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE] mb-1">
                        Assign Permanent Position (on approval)
                      </label>
                      <select
                        aria-label={`Assign position for ${req.fullName}`}
                        value={assignedPos}
                        disabled={isBusy}
                        onChange={(e) =>
                          setSelectedPositions((prev) => ({
                            ...prev,
                            [req.uid]: e.target.value as PermanentPosition,
                          }))
                        }
                        className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-xs font-medium"
                      >
                        {ALLOWED_JOIN_APPROVAL_POSITIONS.map((pos) => (
                          <option key={pos} value={pos}>
                            {pos}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="lg:col-span-4">
                      <label className="block text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE] mb-1">
                        Decline Reason (optional, recorded in audit log)
                      </label>
                      <input
                        type="text"
                        maxLength={240}
                        disabled={isBusy}
                        value={reason}
                        onChange={(e) =>
                          setDeclineReasons((prev) => ({
                            ...prev,
                            [req.uid]: e.target.value,
                          }))
                        }
                        placeholder="Reason if declining..."
                        className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-xs"
                      />
                    </div>

                    <div className="lg:col-span-4 flex items-center gap-2 lg:justify-end">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setPendingDecision({
                            request: req,
                            decision: 'Declined',
                            position: assignedPos,
                            reason,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#C74343]/40 px-3 py-2 text-xs font-semibold text-[#C74343] hover:bg-[#C74343]/10 disabled:opacity-60 whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setPendingDecision({
                            request: req,
                            decision: 'Approved',
                            position: assignedPos,
                            reason: '',
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#075B78] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#043B50] disabled:opacity-60 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Approve Member
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDecision)}
        title={
          pendingDecision?.decision === 'Approved'
            ? 'Approve Join Request'
            : 'Decline Join Request'
        }
        description={
          pendingDecision
            ? pendingDecision.decision === 'Approved'
              ? `Approve "${pendingDecision.request.fullName}" as ${pendingDecision.position} in ${activeChurch.name}? This creates their active membership, directory profile, and audit record atomically.`
              : `Decline the join request from "${pendingDecision.request.fullName}"? No membership record will be created, and the decision will be logged.`
            : ''
        }
        confirmLabel={
          pendingDecision?.decision === 'Approved' ? 'Confirm Approval' : 'Confirm Decline'
        }
        variant={pendingDecision?.decision === 'Declined' ? 'danger' : 'primary'}
        onCancel={() => setPendingDecision(null)}
        onConfirm={() => {
          const decision = pendingDecision;
          if (!decision) return;
          void executeDecision(decision);
        }}
      />
    </div>
  );
};
