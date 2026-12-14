import http from 'http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermanentPosition } from '../../types/domain';

const mockVerifyIdToken = vi.fn();
const mockDocGet = vi.fn();
const mockCollectionLimitGet = vi.fn();
const mockRunTransaction = vi.fn();
let customDocFactory: ((path: string) => unknown) | null = null;
let customCollectionFactory: ((path: string) => unknown) | null = null;

vi.mock('firebase-admin/app', () => {
  const apps: Array<{ name: string; options: { projectId?: string } }> = [];
  return {
    getApps: () => apps,
    getApp: () => apps[0],
    initializeApp: (options: { projectId?: string }) => {
      const app = { name: '[DEFAULT]', options };
      apps.push(app);
      return app;
    },
  };
});

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  },
  getFirestore: () => ({
    doc: (path: string) =>
      customDocFactory
        ? customDocFactory(path)
        : {
            path,
            get: () => mockDocGet(path),
          },
    collection: (path: string) =>
      customCollectionFactory
        ? customCollectionFactory(path)
        : {
            path,
            limit: () => ({
              get: () => mockCollectionLimitGet(path),
            }),
          },
    runTransaction: (cb: unknown) => mockRunTransaction(cb),
  }),
}));

import { createApiApp } from '../app';
import {
  api,
  CLOUD_FUNCTION_REGION,
  getCloudFunctionApp,
  handleCloudFunctionRequest,
  resetCloudFunctionAppForTests,
} from '../cloudFunction';
import {
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIRESTORE_DATABASE_ID,
  getAdminApp,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
  resetAdminFirebaseCacheForTests,
  validateServerFirebaseProjectConfig,
} from '../firebaseAdmin';

async function withTestServer(
  handler: http.RequestListener,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral test port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Phase 7A — Firebase Admin Identity, Express API Separation & Cloud Functions v2 Handler', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    customDocFactory = null;
    customCollectionFactory = null;
    resetAdminFirebaseCacheForTests();
    resetCloudFunctionAppForTests();
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_CONFIG;
    delete process.env.GCLOUD_PROJECT;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.FIREBASE_FIRESTORE_DATABASE_ID;
    delete process.env.VITE_FIREBASE_PROJECT_ID;
    delete process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID;
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.APP_URL;
    delete process.env.FUNCTION_TARGET;
    delete process.env.K_SERVICE;
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  describe('Firebase Admin server-side configuration isolation & fail-safe checks', () => {
    it('prioritizes server-side FIREBASE_CONFIG / FIREBASE_PROJECT_ID over browser VITE_* variables', () => {
      process.env.NODE_ENV = 'production';
      process.env.VITE_FIREBASE_PROJECT_ID = 'browser-mismatch-project';
      process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'shepherddesk-ae14a' });

      expect(getFirebaseProjectId()).toBe('shepherddesk-ae14a');
      expect(getFirestoreDatabaseId()).toBe('(default)');
      expect(validateServerFirebaseProjectConfig()).toEqual({
        valid: true,
        projectId: EXPECTED_FIREBASE_PROJECT_ID,
        databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
      });
    });

    it('ignores VITE_FIREBASE_PROJECT_ID in production when server env is unset and defaults safely', () => {
      process.env.NODE_ENV = 'production';
      process.env.VITE_FIREBASE_PROJECT_ID = 'some-other-browser-project';
      expect(getFirebaseProjectId()).toBe('shepherddesk-ae14a');
    });

    it('fails safely when server project ID or database ID deviates from expected production identity', () => {
      process.env.FIREBASE_PROJECT_ID = 'wrong-project-999';
      const badProject = validateServerFirebaseProjectConfig();
      expect(badProject.valid).toBe(false);
      expect(badProject.error).toContain('shepherddesk-ae14a');
      expect(() => getAdminApp()).toThrow(/shepherddesk-ae14a/);

      delete process.env.FIREBASE_PROJECT_ID;
      process.env.FIREBASE_FIRESTORE_DATABASE_ID = 'secondary-db';
      const badDb = validateServerFirebaseProjectConfig();
      expect(badDb.valid).toBe(false);
      expect(badDb.error).toContain('(default)');
      expect(() => getAdminApp()).toThrow(/\(default\)/);
    });

    it('rejects malformed FIREBASE_CONFIG JSON safely', () => {
      process.env.FIREBASE_CONFIG = '{malformed-json';
      const bad = validateServerFirebaseProjectConfig();
      expect(bad.valid).toBe(false);
      expect(bad.error).toContain('Malformed FIREBASE_CONFIG');
    });
  });

  describe('Standalone Express API application (createApiApp)', () => {
    it('returns sanitized /api/health without disclosing internal project/database identifiers', async () => {
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/health`);
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toContain('no-store');
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
        const body = (await res.json()) as Record<string, unknown>;
        expect(body).toEqual({ ok: true, status: 'healthy' });
        expect(body).not.toHaveProperty('projectId');
        expect(body).not.toHaveProperty('databaseId');
      });
    });

    it('returns 503 misconfigured on /api/health without leaking project config details when invalid', async () => {
      process.env.FIREBASE_PROJECT_ID = 'unexpected-project';
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/health`);
        expect(res.status).toBe(503);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body).toEqual({ ok: false, status: 'misconfigured' });
        expect(JSON.stringify(body)).not.toContain('unexpected-project');
      });
    });

    it('enforces strict CORS allowlist (allows Firebase Hosting origins, blocks untrusted origins, never uses *)', async () => {
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const allowedPreflight = await fetch(`${baseUrl}/api/onboarding/session`, {
          method: 'OPTIONS',
          headers: { Origin: 'https://shepherddesk-ae14a.web.app' },
        });
        expect(allowedPreflight.status).toBe(204);
        expect(allowedPreflight.headers.get('access-control-allow-origin')).toBe(
          'https://shepherddesk-ae14a.web.app'
        );
        expect(allowedPreflight.headers.get('access-control-allow-origin')).not.toBe('*');

        const deniedOrigin = await fetch(`${baseUrl}/api/health`, {
          headers: { Origin: 'https://evil-untrusted.example.com' },
        });
        expect(deniedOrigin.status).toBe(403);
        expect(deniedOrigin.headers.get('access-control-allow-origin')).toBeNull();
        expect(await deniedOrigin.json()).toMatchObject({ code: 'CORS_FORBIDDEN' });
      });
    });

    it('enforces Bearer authentication across all protected /api routes and returns JSON 404 for unknown API paths', async () => {
      const app = createApiApp();
      const protectedEndpoints: Array<{ method: 'GET' | 'POST'; path: string }> = [
        { method: 'GET', path: '/api/onboarding/session' },
        { method: 'POST', path: '/api/onboarding/complete' },
        { method: 'POST', path: '/api/membership/join-request' },
        { method: 'POST', path: '/api/authority/positions' },
        { method: 'POST', path: '/api/authority/appointments' },
        { method: 'POST', path: '/api/authority/appointments/apt-1/status' },
        { method: 'POST', path: '/api/authority/plans/plan-1/delegation' },
        { method: 'POST', path: '/api/authority/services/svc-1/appointments/revoke' },
        { method: 'POST', path: '/api/authority/delegations' },
        { method: 'POST', path: '/api/authority/delegations/del-1/revoke' },
      ];

      await withTestServer(app, async (baseUrl) => {
        for (const ep of protectedEndpoints) {
          const res = await fetch(`${baseUrl}${ep.path}`, {
            method: ep.method,
            headers: ep.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
            body: ep.method === 'POST' ? '{}' : undefined,
          });
          expect(res.status).toBe(401);
          expect(res.headers.get('cache-control')).toContain('no-store');
          expect(await res.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
        }

        const missingRoute = await fetch(`${baseUrl}/api/does-not-exist`);
        expect(missingRoute.status).toBe(404);
        expect(await missingRoute.json()).toMatchObject({ code: 'NOT_FOUND' });

        const malformedJson = await fetch(`${baseUrl}/api/onboarding/complete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"broken":',
        });
        expect(malformedJson.status).toBe(400);
        expect(await malformedJson.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
      });
    });
  });

  describe('Cloud Functions v2 onRequest handler (src/server/cloudFunction.ts)', () => {
    it('exports a Cloud Functions v2 onRequest handler pinned to europe-west2 with cors: false and singleton Express app', () => {
      expect(typeof api).toBe('function');
      expect(api.__endpoint).toBeDefined();
      expect(api.__endpoint.platform).toBe('gcfv2');
      expect(api.__endpoint.region).toEqual([CLOUD_FUNCTION_REGION]);

      const firstApp = getCloudFunctionApp();
      const secondApp = getCloudFunctionApp();
      expect(firstApp).toBe(secondApp);
    });

    it('processes authenticated /api/onboarding/session requests cleanly through the Cloud Functions onRequest handler', async () => {
      mockVerifyIdToken.mockResolvedValueOnce({
        uid: 'cf-overseer-01',
        email: 'overseer@church.org',
        email_verified: true,
        name: 'Pastor Grace',
      });
      mockDocGet.mockImplementation(async (docPath: string) => {
        if (docPath === 'users/cf-overseer-01') {
          return {
            exists: true,
            data: () => ({
              uid: 'cf-overseer-01',
              firstName: 'Grace',
              lastName: 'Mwangi',
              displayName: 'Grace Mwangi',
              onboardingStatus: 'completed',
              activeChurchId: 'church-cf-01',
            }),
          };
        }
        if (docPath === 'churches/church-cf-01/members/cf-overseer-01') {
          return {
            exists: true,
            data: () => ({
              uid: 'cf-overseer-01',
              churchId: 'church-cf-01',
              status: 'Active',
              permanentPosition: PermanentPosition.ChurchOverseer,
            }),
          };
        }
        if (docPath === 'churches/church-cf-01') {
          return {
            exists: true,
            data: () => ({
              id: 'church-cf-01',
              name: 'Grace Fellowship',
              shortName: 'Grace',
              overseerUid: 'cf-overseer-01',
            }),
          };
        }
        return { exists: false };
      });
      mockCollectionLimitGet.mockResolvedValue({
        docs: [
          {
            data: () => ({
              uid: 'cf-overseer-01',
              churchId: 'church-cf-01',
              churchName: 'Grace Fellowship',
              churchShortName: 'Grace',
              permanentPosition: PermanentPosition.ChurchOverseer,
              status: 'Active',
            }),
          },
        ],
      });

      await withTestServer(
        (req, res) => {
          void api(
            req as unknown as Parameters<typeof api>[0],
            res as unknown as Parameters<typeof api>[1]
          );
        },
        async (baseUrl) => {
          const healthRes = await fetch(`${baseUrl}/api/health`);
          expect(healthRes.status).toBe(200);
          expect(await healthRes.json()).toEqual({ ok: true, status: 'healthy' });

          const sessionRes = await fetch(`${baseUrl}/api/onboarding/session`, {
            headers: {
              Authorization: 'Bearer valid-cf-token',
              Origin: 'https://shepherddesk-ae14a.web.app',
            },
          });
          expect(sessionRes.status).toBe(200);
          expect(sessionRes.headers.get('cache-control')).toContain('no-store');
          expect(sessionRes.headers.get('access-control-allow-origin')).toBe(
            'https://shepherddesk-ae14a.web.app'
          );
          const payload = (await sessionRes.json()) as {
            sessionState: string;
            workspaces: Array<{ id: string }>;
          };
          expect(payload.sessionState).toBe('authenticated');
          expect(payload.workspaces[0]?.id).toBe('church-cf-01');
        }
      );
    });

    it('fails safely with 503 FIREBASE_CONFIG_ERROR in Cloud Function runtime when project config is invalid', async () => {
      process.env.FIREBASE_PROJECT_ID = 'invalid-project';

      await withTestServer(
        (req, res) => {
          handleCloudFunctionRequest(
            req as unknown as Parameters<typeof handleCloudFunctionRequest>[0],
            res as unknown as Parameters<typeof handleCloudFunctionRequest>[1]
          );
        },
        async (baseUrl) => {
          const res = await fetch(`${baseUrl}/api/onboarding/session`);
          expect(res.status).toBe(503);
          const body = (await res.json()) as Record<string, unknown>;
          expect(body).toEqual({
            error: 'Workspace backend service is misconfigured.',
            code: 'FIREBASE_CONFIG_ERROR',
          });
        }
      );
    });

    it('allows importing server.ts without starting an HTTP listener', async () => {
      const serverModule = await import('../../../server');
      expect(typeof serverModule.createApiApp).toBe('function');
      expect(typeof serverModule.createStandaloneServerApp).toBe('function');
      expect(typeof serverModule.api).toBe('function');
    });

    it('enforces server-side authorization across /api/authority/* routes via Express and Admin transactions', async () => {
      const store = new Map<string, Record<string, unknown>>([
        [
          'churches/church-auth-01',
          { id: 'church-auth-01', name: 'Faith Chapel', overseerUid: 'uid-overseer' },
        ],
        [
          'churches/church-auth-01/members/uid-overseer',
          {
            uid: 'uid-overseer',
            churchId: 'church-auth-01',
            displayName: 'Pastor Daniel',
            permanentPosition: PermanentPosition.ChurchOverseer,
            status: 'Active',
          },
        ],
        [
          'churches/church-auth-01/members/uid-group',
          {
            uid: 'uid-group',
            churchId: 'church-auth-01',
            displayName: 'Grace Group Lead',
            permanentPosition: PermanentPosition.GroupLeader,
            status: 'Active',
          },
        ],
        [
          'churches/church-auth-01/members/uid-minister',
          {
            uid: 'uid-minister',
            churchId: 'church-auth-01',
            displayName: 'Minister Samuel',
            permanentPosition: PermanentPosition.Minister,
            status: 'Active',
          },
        ],
        [
          'churches/church-auth-01/leaders/ldr-overseer',
          {
            id: 'ldr-overseer',
            churchId: 'church-auth-01',
            linkedUid: 'uid-overseer',
            fullName: 'Pastor Daniel',
            permanentPosition: PermanentPosition.ChurchOverseer,
            isGuest: false,
            activeStatus: 'Active',
            assignmentHistory: [],
          },
        ],
        [
          'churches/church-auth-01/leaders/ldr-group',
          {
            id: 'ldr-group',
            churchId: 'church-auth-01',
            linkedUid: 'uid-group',
            fullName: 'Grace Group Lead',
            permanentPosition: PermanentPosition.GroupLeader,
            isGuest: false,
            activeStatus: 'Active',
            assignmentHistory: [],
          },
        ],
        [
          'churches/church-auth-01/leaders/ldr-minister',
          {
            id: 'ldr-minister',
            churchId: 'church-auth-01',
            linkedUid: 'uid-minister',
            fullName: 'Minister Samuel',
            permanentPosition: PermanentPosition.Minister,
            isGuest: false,
            activeStatus: 'Active',
            assignmentHistory: [],
          },
        ],
        [
          'churches/church-auth-01/monthlyPlans/plan-church-auth-01-2026-12',
          {
            id: 'plan-church-auth-01-2026-12',
            churchId: 'church-auth-01',
            month: 12,
            year: 2026,
            theme: 'December Thanksgiving',
            monthlyLeaderId: '',
            monthlyLeaderUid: '',
            delegatedWeeklyAuthority: false,
            allowGuestAppointmentByMonthlyLeader: false,
            history: [],
          },
        ],
        [
          'churches/church-auth-01/services/svc-1',
          {
            id: 'svc-1',
            churchId: 'church-auth-01',
            monthlyPlanId: 'plan-church-auth-01-2026-12',
            title: 'Sunday First Service',
            date: '2026-12-06',
            startTime: '09:00',
            endTime: '11:00',
            weeklyLeaderId: '',
            weeklyLeaderUid: '',
            guestLeaderIds: [],
            guestLeaderUids: [],
            status: 'Draft',
            appointmentStatus: 'Unassigned',
          },
        ],
        [
          'churches/church-auth-01/groups/grp-1',
          {
            id: 'grp-1',
            churchId: 'church-auth-01',
            name: 'Ushers',
          },
        ],
      ]);

      const readRef = (refOrQuery: { path: string; _filter?: { field: string; val: unknown } }) => {
        if (refOrQuery.path.split('/').length % 2 === 0) {
          const data = store.get(refOrQuery.path);
          return {
            exists: Boolean(data),
            id: refOrQuery.path.split('/').pop() || '',
            data: () => (data ? { ...data } : undefined),
          };
        }
        const prefix = `${refOrQuery.path}/`;
        const docs = Array.from(store.entries())
          .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
          .map(([k, v]) => ({ id: k.slice(prefix.length), data: () => ({ ...v }) }))
          .filter((d) => !refOrQuery._filter || d.data()[refOrQuery._filter.field] === refOrQuery._filter.val);
        return { docs };
      };

      mockRunTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          get: async (refOrQuery: { path: string; _filter?: { field: string; val: unknown } }) =>
            readRef(refOrQuery),
          set: (ref: { path: string }, data: Record<string, unknown>) => {
            store.set(ref.path, { ...data });
          },
          update: (ref: { path: string }, patch: Record<string, unknown>) => {
            const cur = store.get(ref.path) || {};
            store.set(ref.path, { ...cur, ...patch });
          },
        };
        return cb(tx);
      });

      customCollectionFactory = (colPath: string) => ({
        path: colPath,
        where: (field: string, _op: string, val: unknown) => ({
          path: colPath,
          _filter: { field, val },
          limit: () => ({ path: colPath, _filter: { field, val } }),
        }),
        limit: () => ({
          get: async () => readRef({ path: colPath }),
        }),
      });
      customDocFactory = (docPath: string) => ({
        path: docPath,
        set: async (data: Record<string, unknown>) => {
          store.set(docPath, data);
        },
        get: async () => readRef({ path: docPath }),
      });

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        // Group Leader must be rejected 403 on Monthly Leader appointment & ASSIGN_TASKS delegation
        mockVerifyIdToken.mockResolvedValue({
          uid: 'uid-group',
          email: 'group@church.org',
          email_verified: true,
        });

        const deniedMonthly = await fetch(`${baseUrl}/api/authority/appointments`, {
          method: 'POST',
          headers: { Authorization: 'Bearer group-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-auth-01',
            appointmentType: 'Monthly Service Leader',
            targetLeaderId: 'ldr-minister',
            planId: 'plan-church-auth-01-2026-12',
            validFrom: '2026-12-01',
          }),
        });
        expect(deniedMonthly.status).toBe(403);

        const deniedGroupDelegation = await fetch(`${baseUrl}/api/authority/delegations`, {
          method: 'POST',
          headers: { Authorization: 'Bearer group-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-auth-01',
            delegateeLeaderId: 'ldr-minister',
            authorities: ['ASSIGN_TASKS'],
            scopeType: 'Ministry Group',
            scopeId: 'grp-1',
            scopeLabel: 'Ushers',
            startDate: '2026-12-01',
            expiryDate: '2026-12-31',
          }),
        });
        expect(deniedGroupDelegation.status).toBe(403);
        expect(await deniedGroupDelegation.json()).toMatchObject({ code: 'AUTHORITY_EXCEEDS_SCOPE' });

        // Church Overseer succeeds on appointment, plan delegation revocation, and service revocation
        mockVerifyIdToken.mockResolvedValue({
          uid: 'uid-overseer',
          email: 'overseer@church.org',
          email_verified: true,
        });

        const monthlyRes = await fetch(`${baseUrl}/api/authority/appointments`, {
          method: 'POST',
          headers: { Authorization: 'Bearer overseer-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-auth-01',
            appointmentType: 'Monthly Service Leader',
            targetLeaderId: 'ldr-minister',
            planId: 'plan-church-auth-01-2026-12',
            delegatedWeeklyAuthority: true,
            allowGuestAppointment: true,
            validFrom: '2026-12-01',
            validUntil: '2026-12-31',
          }),
        });
        expect(monthlyRes.status).toBe(201);
        const createdMonthly = (await monthlyRes.json()) as { id: string };
        expect(createdMonthly.id).toBeTruthy();

        const revokePlanRes = await fetch(
          `${baseUrl}/api/authority/plans/plan-church-auth-01-2026-12/delegation`,
          {
            method: 'POST',
            headers: { Authorization: 'Bearer overseer-tok', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              churchId: 'church-auth-01',
              revokeWeeklyAuthority: true,
              clearMonthlyLeader: false,
              reason: 'Overseer retaining weekly selections',
            }),
          }
        );
        expect(revokePlanRes.status).toBe(200);
        expect(await revokePlanRes.json()).toMatchObject({
          planId: 'plan-church-auth-01-2026-12',
          delegatedWeeklyAuthority: false,
          allowGuestAppointmentByMonthlyLeader: true,
        });

        const weeklyRes = await fetch(`${baseUrl}/api/authority/appointments`, {
          method: 'POST',
          headers: { Authorization: 'Bearer overseer-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-auth-01',
            appointmentType: 'Weekly Service Leader',
            targetLeaderId: 'ldr-minister',
            serviceId: 'svc-1',
            validFrom: '2026-12-06',
          }),
        });
        expect(weeklyRes.status).toBe(201);

        const revokeSvcRes = await fetch(
          `${baseUrl}/api/authority/services/svc-1/appointments/revoke`,
          {
            method: 'POST',
            headers: { Authorization: 'Bearer overseer-tok', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              churchId: 'church-auth-01',
              targetType: 'weekly',
              reason: 'Reassigning Sunday service lead',
            }),
          }
        );
        expect(revokeSvcRes.status).toBe(200);
        expect(await revokeSvcRes.json()).toMatchObject({
          serviceId: 'svc-1',
          targetType: 'weekly',
        });
      });
    });
  });
});
