import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermanentPosition } from '../../types/domain';

type DocMap = Map<string, Record<string, unknown>>;

let docs: DocMap = new Map();
let simulateIamDenied = false;
let transactionCommitCount = 0;

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

function makeDocSnap(path: string, data: Record<string, unknown> | undefined) {
  return {
    id: path.split('/').pop() || '',
    exists: data !== undefined,
    data: () => (data ? clone(data) : undefined),
  };
}

function makeFakeFirestore() {
  return {
    doc: (path: string) => ({
      path,
      get: async () => {
        if (simulateIamDenied) {
          throw Object.assign(new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.'), {
            code: 7,
          });
        }
        return makeDocSnap(path, docs.get(path));
      },
    }),
    collection: (colPath: string) => {
      const listMatches = (filterStatus?: string) => {
        const prefix = `${colPath}/`;
        const matched = Array.from(docs.entries())
          .filter(([k]) => {
            if (!k.startsWith(prefix)) return false;
            const remainder = k.slice(prefix.length);
            return !remainder.includes('/');
          })
          .filter(([, v]) => (filterStatus ? v.status === filterStatus : true))
          .map(([k, v]) => makeDocSnap(k, v));
        return { docs: matched };
      };
      return {
        limit: () => ({
          get: async () => {
            if (simulateIamDenied) {
              throw Object.assign(new Error('7 PERMISSION_DENIED'), { code: 7 });
            }
            return listMatches();
          },
        }),
        where: (field: string, op: string, value: string) => ({
          limit: () => ({
            get: async () => {
              if (simulateIamDenied) {
                throw Object.assign(new Error('7 PERMISSION_DENIED'), { code: 7 });
              }
              if (field === 'status' && op === '==') {
                return listMatches(value);
              }
              return { docs: [] };
            },
          }),
        }),
      };
    },
    runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      if (simulateIamDenied) {
        throw Object.assign(new Error('7 PERMISSION_DENIED: IAM denied.'), { code: 7 });
      }
      const stagedWrites: Array<() => void> = [];
      let sawWrite = false;
      const tx = {
        get: async (ref: { path: string }) => {
          if (sawWrite) {
            throw new Error('Firestore transactions require all reads before writes.');
          }
          return makeDocSnap(ref.path, docs.get(ref.path));
        },
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          sawWrite = true;
          stagedWrites.push(() => {
            docs.set(ref.path, { ...data });
          });
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          sawWrite = true;
          stagedWrites.push(() => {
            const existing = docs.get(ref.path);
            if (!existing) throw new Error(`Cannot update missing document: ${ref.path}`);
            docs.set(ref.path, { ...existing, ...patch });
          });
        },
      };
      const result = await fn(tx);
      for (const apply of stagedWrites) apply();
      transactionCommitCount += 1;
      return result;
    },
  };
}

vi.mock('../firebaseAdmin', () => ({
  getAdminAuth: () => ({
    verifyIdToken: vi.fn(),
  }),
  getAdminFirestore: () => makeFakeFirestore(),
  getFirebaseProjectId: () => 'shepherddesk-ae14a',
  getFirestoreDatabaseId: () => '(default)',
}));

import {
  decideJoinRequestOnServer,
  listJoinRequestsOnServer,
  VerifiedCaller,
} from '../onboardingService';

const CHURCH_ID = 'church-alpha';
const OTHER_CHURCH_ID = 'church-beta';
const OVERSEER_UID = 'uid-overseer';
const ASSISTANT_UID = 'uid-assistant';
const MEMBER_UID = 'uid-member';
const GUEST_UID = 'uid-guest';
const APPLICANT_UID = 'uid-applicant';

const overseerCaller: VerifiedCaller = {
  uid: OVERSEER_UID,
  email: 'overseer@example.org',
  emailVerified: true,
  name: 'Pastor Overseer',
};

function seedBaseWorkspace() {
  docs = new Map();
  simulateIamDenied = false;
  transactionCommitCount = 0;

  docs.set(`churches/${CHURCH_ID}`, {
    id: CHURCH_ID,
    name: 'Grace Community',
    shortName: 'GC',
    city: 'London',
    countryName: 'United Kingdom',
    overseerUid: OVERSEER_UID,
  });

  docs.set(`churches/${CHURCH_ID}/members/${OVERSEER_UID}`, {
    uid: OVERSEER_UID,
    churchId: CHURCH_ID,
    firstName: 'Pastor',
    lastName: 'Overseer',
    displayName: 'Pastor Overseer',
    permanentPosition: PermanentPosition.ChurchOverseer,
    status: 'Active',
  });

  docs.set(`churches/${CHURCH_ID}/members/${ASSISTANT_UID}`, {
    uid: ASSISTANT_UID,
    churchId: CHURCH_ID,
    firstName: 'Assistant',
    lastName: 'Pastor',
    displayName: 'Assistant Pastor',
    permanentPosition: PermanentPosition.AssistantPastor,
    status: 'Active',
  });

  docs.set(`churches/${CHURCH_ID}/members/${MEMBER_UID}`, {
    uid: MEMBER_UID,
    churchId: CHURCH_ID,
    firstName: 'Active',
    lastName: 'Member',
    displayName: 'Active Member',
    permanentPosition: PermanentPosition.TeamMember,
    status: 'Active',
  });

  docs.set(`churches/${CHURCH_ID}/members/${GUEST_UID}`, {
    uid: GUEST_UID,
    churchId: CHURCH_ID,
    firstName: 'Visiting',
    lastName: 'Guest',
    displayName: 'Visiting Guest',
    permanentPosition: PermanentPosition.Guest,
    status: 'Active',
  });

  docs.set(`users/${APPLICANT_UID}`, {
    uid: APPLICANT_UID,
    firstName: 'Hannah',
    lastName: 'Brooks',
    displayName: 'Hannah Brooks',
    email: 'hannah@example.org',
    fullPhone: '+44 7700900123',
  });

  docs.set(`churches/${CHURCH_ID}/joinRequests/${APPLICANT_UID}`, {
    uid: APPLICANT_UID,
    churchId: CHURCH_ID,
    fullName: 'Hannah Brooks',
    requestedPosition: PermanentPosition.TeamMember,
    note: 'Serving in choir coordination.',
    status: 'Pending',
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  });
}

describe('Phase 7D — Join-Request Governance Workflow', () => {
  beforeEach(() => {
    seedBaseWorkspace();
  });

  it('allows the active Church Overseer to list pending join requests isolated to their church', async () => {
    docs.set(`churches/${OTHER_CHURCH_ID}/joinRequests/uid-other`, {
      uid: 'uid-other',
      churchId: OTHER_CHURCH_ID,
      fullName: 'Other Church User',
      requestedPosition: PermanentPosition.TeamMember,
      note: '',
      status: 'Pending',
      createdAt: '2026-12-12T00:00:00.000Z',
      updatedAt: '2026-12-12T00:00:00.000Z',
    });

    const result = await listJoinRequestsOnServer(overseerCaller, {
      churchId: CHURCH_ID,
      status: 'Pending',
    });

    expect(result.requests).toHaveLength(1);
    expect(result.requests[0].uid).toBe(APPLICANT_UID);
    expect(result.requests[0].churchId).toBe(CHURCH_ID);
  });

  it('blocks non-Overseer roles, unverified callers, and cross-tenant Overseers', async () => {
    const callers: VerifiedCaller[] = [
      { ...overseerCaller, uid: ASSISTANT_UID },
      { ...overseerCaller, uid: MEMBER_UID },
      { ...overseerCaller, uid: GUEST_UID },
      { ...overseerCaller, uid: 'uid-outsider' },
    ];

    for (const caller of callers) {
      await expect(
        listJoinRequestsOnServer(caller, { churchId: CHURCH_ID })
      ).rejects.toMatchObject({ status: 403, code: 'OVERSEER_ONLY' });

      await expect(
        decideJoinRequestOnServer(caller, {
          churchId: CHURCH_ID,
          requestUid: APPLICANT_UID,
          decision: 'Approved',
          permanentPosition: PermanentPosition.TeamMember,
        })
      ).rejects.toMatchObject({ status: 403, code: 'OVERSEER_ONLY' });
    }

    await expect(
      decideJoinRequestOnServer(
        { ...overseerCaller, emailVerified: false },
        {
          churchId: CHURCH_ID,
          requestUid: APPLICANT_UID,
          decision: 'Approved',
          permanentPosition: PermanentPosition.TeamMember,
        }
      )
    ).rejects.toMatchObject({ status: 403, code: 'EMAIL_NOT_VERIFIED' });

    expect(transactionCommitCount).toBe(0);
  });

  it('never allows a join request to create, replace, or assign a Church Overseer', async () => {
    await expect(
      decideJoinRequestOnServer(overseerCaller, {
        churchId: CHURCH_ID,
        requestUid: APPLICANT_UID,
        decision: 'Approved',
        permanentPosition: PermanentPosition.ChurchOverseer,
      })
    ).rejects.toMatchObject({
      status: 400,
      code: 'OVERSEER_ASSIGNMENT_FORBIDDEN',
    });

    expect(docs.get(`churches/${CHURCH_ID}/joinRequests/${APPLICANT_UID}`)?.status).toBe('Pending');
    expect(docs.has(`churches/${CHURCH_ID}/members/${APPLICANT_UID}`)).toBe(false);
    expect(transactionCommitCount).toBe(0);
  });

  it('atomically approves a join request with rules-compliant member, membership index, leader, and audit records', async () => {
    const result = await decideJoinRequestOnServer(overseerCaller, {
      churchId: CHURCH_ID,
      requestUid: APPLICANT_UID,
      decision: 'Approved',
      permanentPosition: PermanentPosition.Minister,
    });

    expect(result.status).toBe('Approved');
    expect(result.permanentPosition).toBe(PermanentPosition.Minister);
    expect(result.leaderId).toBeTruthy();
    expect(transactionCommitCount).toBe(1);

    const requestDoc = docs.get(`churches/${CHURCH_ID}/joinRequests/${APPLICANT_UID}`)!;
    expect(requestDoc.status).toBe('Approved');
    expect(Object.keys(requestDoc).sort()).toEqual([
      'churchId',
      'createdAt',
      'fullName',
      'note',
      'requestedPosition',
      'status',
      'uid',
      'updatedAt',
    ]);

    const memberDoc = docs.get(`churches/${CHURCH_ID}/members/${APPLICANT_UID}`)!;
    expect(Object.keys(memberDoc).sort()).toEqual([
      'appointedByUid',
      'churchId',
      'displayName',
      'firstName',
      'joinedAt',
      'lastName',
      'permanentPosition',
      'status',
      'uid',
      'updatedAt',
    ]);
    expect(memberDoc.permanentPosition).toBe(PermanentPosition.Minister);
    expect(memberDoc.appointedByUid).toBe(OVERSEER_UID);

    const indexDoc = docs.get(`users/${APPLICANT_UID}/memberships/${CHURCH_ID}`)!;
    expect(Object.keys(indexDoc).sort()).toEqual([
      'churchCity',
      'churchCountry',
      'churchId',
      'churchName',
      'churchShortName',
      'joinedAt',
      'permanentPosition',
      'status',
      'uid',
      'updatedAt',
    ]);
    expect(indexDoc.permanentPosition).toBe(PermanentPosition.Minister);

    const leaderDoc = docs.get(`churches/${CHURCH_ID}/leaders/${result.leaderId}`)!;
    expect(leaderDoc.linkedUid).toBe(APPLICANT_UID);
    expect(leaderDoc.isGuest).toBe(false);
    expect(leaderDoc.activeStatus).toBe('Active');

    const auditDoc = docs.get(`churches/${CHURCH_ID}/auditLogs/${result.auditLogId}`)!;
    expect(Object.keys(auditDoc).sort()).toEqual([
      'action',
      'actorUid',
      'churchId',
      'createdAt',
      'id',
      'summary',
      'targetCollection',
      'targetRecordId',
      'targetUid',
    ]);
    expect(auditDoc.action).toBe('JOIN_REQUEST_APPROVED');
  });

  it('sets isGuest=true and activeStatus=Visiting when approved as Guest', async () => {
    const result = await decideJoinRequestOnServer(overseerCaller, {
      churchId: CHURCH_ID,
      requestUid: APPLICANT_UID,
      decision: 'Approved',
      permanentPosition: PermanentPosition.Guest,
    });

    const leaderDoc = docs.get(`churches/${CHURCH_ID}/leaders/${result.leaderId}`)!;
    expect(leaderDoc.isGuest).toBe(true);
    expect(leaderDoc.activeStatus).toBe('Visiting');
  });

  it('declines a join request cleanly without creating member or leader records', async () => {
    const result = await decideJoinRequestOnServer(overseerCaller, {
      churchId: CHURCH_ID,
      requestUid: APPLICANT_UID,
      decision: 'Declined',
      reason: 'Could not verify ministry referral.',
    });

    expect(result.status).toBe('Declined');
    expect(docs.get(`churches/${CHURCH_ID}/joinRequests/${APPLICANT_UID}`)?.status).toBe('Declined');
    expect(docs.has(`churches/${CHURCH_ID}/members/${APPLICANT_UID}`)).toBe(false);
    expect(docs.has(`users/${APPLICANT_UID}/memberships/${CHURCH_ID}`)).toBe(false);

    const auditDoc = docs.get(`churches/${CHURCH_ID}/auditLogs/${result.auditLogId}`)!;
    expect(auditDoc.action).toBe('JOIN_REQUEST_DECLINED');
    expect(String(auditDoc.summary)).toContain('Could not verify ministry referral.');
  });

  it('rejects already-decided requests and existing active members with 409', async () => {
    await decideJoinRequestOnServer(overseerCaller, {
      churchId: CHURCH_ID,
      requestUid: APPLICANT_UID,
      decision: 'Declined',
    });

    await expect(
      decideJoinRequestOnServer(overseerCaller, {
        churchId: CHURCH_ID,
        requestUid: APPLICANT_UID,
        decision: 'Approved',
        permanentPosition: PermanentPosition.TeamMember,
      })
    ).rejects.toMatchObject({ status: 409, code: 'REQUEST_ALREADY_DECIDED' });

    // Seed a pending request for an existing active member
    docs.set(`churches/${CHURCH_ID}/joinRequests/${MEMBER_UID}`, {
      uid: MEMBER_UID,
      churchId: CHURCH_ID,
      fullName: 'Active Member',
      requestedPosition: PermanentPosition.TeamMember,
      note: '',
      status: 'Pending',
      createdAt: '2026-12-11T09:00:00.000Z',
      updatedAt: '2026-12-11T09:00:00.000Z',
    });

    await expect(
      decideJoinRequestOnServer(overseerCaller, {
        churchId: CHURCH_ID,
        requestUid: MEMBER_UID,
        decision: 'Approved',
        permanentPosition: PermanentPosition.TeamMember,
      })
    ).rejects.toMatchObject({ status: 409, code: 'ALREADY_MEMBER' });
  });

  it('fails closed with 503 SERVICE_UNAVAILABLE when Admin Firestore IAM is unavailable (no insecure fallback)', async () => {
    simulateIamDenied = true;

    await expect(
      listJoinRequestsOnServer(overseerCaller, { churchId: CHURCH_ID })
    ).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });

    await expect(
      decideJoinRequestOnServer(overseerCaller, {
        churchId: CHURCH_ID,
        requestUid: APPLICANT_UID,
        decision: 'Approved',
        permanentPosition: PermanentPosition.TeamMember,
      })
    ).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });

    expect(docs.get(`churches/${CHURCH_ID}/joinRequests/${APPLICANT_UID}`)?.status).toBe('Pending');
  });

  it('excludes records with unrecognized or corrupted status values instead of coercing them to Pending', async () => {
    docs.set(`churches/${CHURCH_ID}/joinRequests/uid-legacy-bad`, {
      uid: 'uid-legacy-bad',
      churchId: CHURCH_ID,
      fullName: 'Corrupted Status Record',
      requestedPosition: PermanentPosition.TeamMember,
      note: '',
      status: 'Rejected',
      createdAt: '2026-12-12T09:00:00.000Z',
      updatedAt: '2026-12-12T09:00:00.000Z',
    });

    docs.set(`churches/${CHURCH_ID}/joinRequests/uid-missing-status`, {
      uid: 'uid-missing-status',
      churchId: CHURCH_ID,
      fullName: 'Missing Status Record',
      requestedPosition: PermanentPosition.TeamMember,
      note: '',
      createdAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
    });

    const result = await listJoinRequestsOnServer(overseerCaller, {
      churchId: CHURCH_ID,
      status: 'All',
    });

    expect(result.requests.map((r) => r.uid)).toEqual([APPLICANT_UID]);
    expect(result.requests[0].status).toBe('Pending');
  });
});
