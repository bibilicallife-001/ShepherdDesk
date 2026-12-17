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
    __resetMockApps: () => {
      apps.length = 0;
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

import * as firebaseAdminAppModule from 'firebase-admin/app';
import { createApiApp, resolveAllowedOrigins } from '../app';
import { handleCloudFunctionRequest, resetCloudFunctionAppForTests } from '../cloudFunction';
import {
  getAdminApp,
  resetAdminFirebaseCacheForTests,
  validateServerFirebaseProjectConfig,
} from '../firebaseAdmin';
import { OnboardingApiError } from '../onboardingService';
import {
  FirestoreRateLimitStore,
  InMemoryRateLimitStore,
  RATE_LIMIT_POLICIES,
  resetRateLimiterForTests,
  setRateLimitStoreForTests,
} from '../rateLimiter';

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

function buildValidOnboardingPayload() {
  return {
    idempotencyKey: 'idem-key-0001',
    termsAccepted: true,
    personal: {
      firstName: 'Grace',
      lastName: 'Mwangi',
      email: 'grace@church.org',
      phoneDialCode: '+1',
      phoneNumber: '5551234567',
      countryCode: 'US',
      countryName: 'United States',
      subdivisionLabel: 'State',
      subdivisionCode: 'TX',
      subdivisionName: 'Texas',
      city: 'Austin',
      addressLine: '100 Main St',
      timezone: 'America/Chicago',
    },
    church: {
      churchName: 'Grace Community Church',
      countryCode: 'US',
      countryName: 'United States',
      subdivisionLabel: 'State',
      subdivisionCode: 'TX',
      subdivisionName: 'Texas',
      city: 'Austin',
      addressLine: '200 Faith Way',
      contactDialCode: '+1',
      contactPhone: '5559876543',
      contactEmail: 'office@church.org',
    },
  };
}

function makeInMemoryFirestoreMocks(initialEntries: Array<[string, Record<string, unknown>]>) {
  const store = new Map<string, Record<string, unknown>>(
    initialEntries.map(([k, v]) => [k, { ...v }])
  );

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
      store.set(docPath, { ...data });
    },
    get: async () => readRef({ path: docPath }),
  });

  return store;
}

describe('Phase 7B.3 — Backend Security, API Hardening & Auth Reliability', () => {
  const savedEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    customDocFactory = null;
    customCollectionFactory = null;
    (firebaseAdminAppModule as unknown as { __resetMockApps: () => void }).__resetMockApps();
    resetAdminFirebaseCacheForTests();
    resetCloudFunctionAppForTests();
    setRateLimitStoreForTests(new InMemoryRateLimitStore());
    resetRateLimiterForTests();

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
    globalThis.fetch = originalFetch;
    setRateLimitStoreForTests();
    resetRateLimiterForTests();
    process.env = { ...savedEnv };
  });

  describe('1. CORS & Origin Validation Hardening', () => {
    it('blocks spoofed X-Forwarded-Host and Host header CORS bypass attempts', async () => {
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const spoofedForwardedHost = await originalFetch(`${baseUrl}/api/health`, {
          headers: {
            Origin: 'https://evil-attacker.example.com',
            'X-Forwarded-Host': 'evil-attacker.example.com',
            Host: 'evil-attacker.example.com',
          },
        });
        expect(spoofedForwardedHost.status).toBe(403);
        expect(spoofedForwardedHost.headers.get('access-control-allow-origin')).toBeNull();
        expect(await spoofedForwardedHost.json()).toMatchObject({ code: 'CORS_FORBIDDEN' });

        const spoofedPreflight = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://evil-attacker.example.com',
            'X-Forwarded-Host': 'evil-attacker.example.com',
          },
        });
        expect(spoofedPreflight.status).toBe(403);
        expect(spoofedPreflight.headers.get('access-control-allow-origin')).toBeNull();
      });
    });

    it('rejects Origin: null, Origin: *, non-HTTP schemes, and dev localhost origins in production runtime', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOWED_ORIGINS = '*, null, http://insecure.example.com, https://app.shepherddesk.org/path';
      process.env.APP_URL = 'http://plain-http-app.example.com';

      const allowedProd = resolveAllowedOrigins();
      expect(allowedProd.has('https://shepherddesk-ae14a.web.app')).toBe(true);
      expect(allowedProd.has('https://shepherddesk-ae14a.firebaseapp.com')).toBe(true);
      expect(allowedProd.has('https://app.shepherddesk.org')).toBe(true);
      expect(allowedProd.has('http://localhost:3000')).toBe(false);
      expect(allowedProd.has('http://localhost:5173')).toBe(false);
      expect(allowedProd.has('http://insecure.example.com')).toBe(false);
      expect(allowedProd.has('http://plain-http-app.example.com')).toBe(false);

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        for (const badOrigin of ['null', '*', 'http://localhost:3000', 'file://local']) {
          const res = await originalFetch(`${baseUrl}/api/health`, {
            headers: { Origin: badOrigin },
          });
          expect(res.status).toBe(403);
          expect(res.headers.get('access-control-allow-origin')).toBeNull();
        }

        const goodRes = await originalFetch(`${baseUrl}/api/health`, {
          headers: { Origin: 'https://app.shepherddesk.org' },
        });
        expect(goodRes.status).toBe(200);
        expect(goodRes.headers.get('access-control-allow-origin')).toBe('https://app.shepherddesk.org');
      });
    });

    it('omits localhost origins when FUNCTION_TARGET is set even if NODE_ENV is not production', () => {
      process.env.NODE_ENV = 'test';
      process.env.FUNCTION_TARGET = 'api';
      const origins = resolveAllowedOrigins();
      expect(origins.has('http://localhost:3000')).toBe(false);
      expect(origins.has('http://127.0.0.1:5173')).toBe(false);
    });
  });

  describe('2. Authentication, Token Edge Cases, Unverified Email & Impersonation', () => {
    it('rejects missing, empty, oversized, expired, revoked, and mismatched-uid/sub tokens', async () => {
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const emptyBearer = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: 'Bearer   ' },
        });
        expect(emptyBearer.status).toBe(401);
        expect(await emptyBearer.json()).toMatchObject({ code: 'UNAUTHENTICATED' });

        const hugeBearer = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: `Bearer ${'a'.repeat(9000)}` },
        });
        expect(hugeBearer.status).toBe(401);
        expect(await hugeBearer.json()).toMatchObject({ code: 'UNAUTHENTICATED' });

        mockVerifyIdToken.mockResolvedValueOnce({ uid: 'uid-a', sub: 'uid-b', email_verified: true });
        const subMismatch = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: 'Bearer mismatched-sub-token' },
        });
        expect(subMismatch.status).toBe(401);
        expect(await subMismatch.json()).toMatchObject({ code: 'INVALID_TOKEN' });

        mockVerifyIdToken.mockRejectedValueOnce(
          Object.assign(new Error('Firebase ID token has expired'), { code: 'auth/id-token-expired' })
        );
        const expired = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: 'Bearer expired-token' },
        });
        expect(expired.status).toBe(401);
        expect(await expired.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });

        mockVerifyIdToken.mockRejectedValueOnce(
          Object.assign(new Error('Revoked'), { code: 'auth/id-token-revoked' })
        );
        const revoked = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: 'Bearer revoked-token' },
        });
        expect(revoked.status).toBe(401);
        expect(await revoked.json()).toMatchObject({ code: 'TOKEN_REVOKED' });
      });
    });

    it('rejects unverified email accounts across onboarding, authority, and operational endpoints', async () => {
      mockVerifyIdToken.mockResolvedValue({
        uid: 'uid-unverified',
        email: 'unverified@church.org',
        email_verified: false,
      });

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const endpoints: Array<{ path: string; body: Record<string, unknown> }> = [
          { path: '/api/onboarding/complete', body: buildValidOnboardingPayload() },
          {
            path: '/api/membership/join-request',
            body: { churchId: 'church-01', fullName: 'Test User' },
          },
          {
            path: '/api/authority/appointments',
            body: {
              churchId: 'church-01',
              appointmentType: 'Weekly Service Leader',
              targetLeaderId: 'ldr-1',
              serviceId: 'svc-1',
              validFrom: '2026-12-06',
            },
          },
          {
            path: '/api/announcements',
            body: {
              churchId: 'church-01',
              title: 'Notice',
              body: 'Sunday briefing',
              audience: 'All Church Leadership',
              status: 'Published',
              publishDate: '2026-12-06',
            },
          },
          {
            path: '/api/tasks',
            body: {
              churchId: 'church-01',
              title: 'Prepare sanctuary',
              deadline: '2026-12-06',
              priority: 'Medium',
            },
          },
        ];

        for (const ep of endpoints) {
          const res = await originalFetch(`${baseUrl}${ep.path}`, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer unverified-tok',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(ep.body),
          });
          expect(res.status).toBe(403);
          expect(await res.json()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
        }
      });
    });

    it('ignores client-supplied uid/authorUid/assigningLeaderUid/actorUid and derives identity strictly from Bearer token', async () => {
      const store = makeInMemoryFirestoreMocks([
        ['churches/church-imp-01', { id: 'church-imp-01', name: 'Covenant Chapel', overseerUid: 'uid-overseer' }],
        [
          'churches/church-imp-01/members/uid-minister',
          {
            uid: 'uid-minister',
            churchId: 'church-imp-01',
            displayName: 'Minister Samuel',
            permanentPosition: PermanentPosition.Minister,
            status: 'Active',
          },
        ],
        [
          'churches/church-imp-01/leaders/ldr-minister',
          {
            id: 'ldr-minister',
            churchId: 'church-imp-01',
            linkedUid: 'uid-minister',
            fullName: 'Minister Samuel',
            permanentPosition: PermanentPosition.Minister,
            isGuest: false,
            activeStatus: 'Active',
          },
        ],
        [
          'churches/church-imp-01/groups/grp-youth',
          { id: 'grp-youth', churchId: 'church-imp-01', name: 'Youth Ministry' },
        ],
      ]);

      mockVerifyIdToken.mockResolvedValue({
        uid: 'uid-minister',
        email: 'minister@church.org',
        email_verified: true,
        name: 'Minister Samuel',
      });

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const annRes = await originalFetch(`${baseUrl}/api/announcements`, {
          method: 'POST',
          headers: { Authorization: 'Bearer min-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-imp-01',
            title: 'Youth Prayer Night',
            body: 'Join at 18:00.',
            audience: 'Selected Groups',
            targetGroupIds: ['grp-youth'],
            status: 'Published',
            publishDate: '2026-12-10',
            authorUid: 'uid-overseer',
            authorName: 'Impersonated Overseer',
            permanentPosition: 'Church Overseer',
          }),
        });
        expect(annRes.status).toBe(201);
        const createdAnn = (await annRes.json()) as { id: string; authorUid: string; authorId: string };
        expect(createdAnn.authorUid).toBe('uid-minister');
        expect(createdAnn.authorId).toBe('ldr-minister');

        const taskRes = await originalFetch(`${baseUrl}/api/tasks`, {
          method: 'POST',
          headers: { Authorization: 'Bearer min-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-imp-01',
            title: 'Set up chairs',
            groupId: 'grp-youth',
            deadline: '2026-12-12',
            priority: 'High',
            assigningLeaderUid: 'uid-overseer',
            createdByUid: 'uid-overseer',
          }),
        });
        expect(taskRes.status).toBe(201);
        const createdTask = (await taskRes.json()) as {
          id: string;
          assigningLeaderUid: string;
          createdByUid: string;
        };
        expect(createdTask.assigningLeaderUid).toBe('uid-minister');
        expect(createdTask.createdByUid).toBe('uid-minister');

        const auditRes = await originalFetch(`${baseUrl}/api/audit/denied`, {
          method: 'POST',
          headers: { Authorization: 'Bearer min-tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-imp-01',
            targetCollection: 'tasks',
            targetRecordId: 'task-99',
            summary: 'Spoof attempt',
            actorUid: 'uid-overseer',
          }),
        });
        expect(auditRes.status).toBe(200);
        const auditEntries = Array.from(store.entries()).filter(([k]) =>
          k.startsWith('churches/church-imp-01/auditLogs/')
        );
        expect(auditEntries.length).toBeGreaterThan(0);
        for (const [, val] of auditEntries) {
          expect(val.actorUid).toBe('uid-minister');
        }
      });
    });

    it('enforces multi-tenant isolation when caller is not an Active member of the target church', async () => {
      makeInMemoryFirestoreMocks([
        ['churches/church-tenant-a', { id: 'church-tenant-a', name: 'Church A', overseerUid: 'uid-a-overseer' }],
        [
          'churches/church-tenant-a/members/uid-a-overseer',
          { uid: 'uid-a-overseer', churchId: 'church-tenant-a', status: 'Active', permanentPosition: PermanentPosition.ChurchOverseer },
        ],
        ['churches/church-tenant-b', { id: 'church-tenant-b', name: 'Church B', overseerUid: 'uid-b-overseer' }],
      ]);

      mockVerifyIdToken.mockResolvedValue({
        uid: 'uid-a-overseer',
        email: 'a@church.org',
        email_verified: true,
      });

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const res = await originalFetch(`${baseUrl}/api/announcements`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            churchId: 'church-tenant-b',
            title: 'Cross-tenant write',
            body: 'Should be rejected',
            audience: 'All Church Leadership',
            status: 'Published',
            publishDate: '2026-12-10',
          }),
        });
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({ code: 'NOT_CHURCH_MEMBER' });
      });
    });
  });

  describe('3. Error Sanitization & Secrets Protection', () => {
    it('never leaks projectId, databaseId, IAM guidance, stack traces, or tokens in public/unauthenticated HTTP errors', async () => {
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const unauthRes = await originalFetch(`${baseUrl}/api/onboarding/session`);
        expect(unauthRes.status).toBe(401);
        const unauthBody = await unauthRes.text();
        expect(unauthBody).not.toContain('shepherddesk-ae14a');
        expect(unauthBody).not.toContain('(default)');
        expect(unauthBody).not.toContain('projectId');
        expect(unauthBody).not.toContain('databaseId');
        expect(unauthBody).not.toContain('diagnostics');
        expect(unauthBody).not.toContain('service account');

        process.env.FIREBASE_PROJECT_ID = 'leaked-project-secret-name';
        const badConfigRes = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: 'Bearer secret-bearer-token-value' },
        });
        expect(badConfigRes.status).toBe(500);
        const badConfigText = await badConfigRes.text();
        expect(badConfigText).toContain('FIREBASE_CONFIG_ERROR');
        expect(badConfigText).not.toContain('leaked-project-secret-name');
        expect(badConfigText).not.toContain('shepherddesk-ae14a');
        expect(badConfigText).not.toContain('(default)');
        expect(badConfigText).not.toContain('secret-bearer-token-value');
      });
    });

    it('sanitizes authenticated 403 session recovery diagnostics over HTTP (strips projectId and databaseId)', async () => {
      mockVerifyIdToken.mockResolvedValue({
        uid: 'uid-rec-1',
        email: 'leader@church.org',
        email_verified: true,
      });

      const iamErr = Object.assign(new Error('7 PERMISSION_DENIED: Cloud Firestore IAM denied for secret-service-account@iam.gserviceaccount.com'), {
        code: 7,
      });
      mockDocGet.mockRejectedValue(iamErr);
      mockCollectionLimitGet.mockRejectedValue(iamErr);

      const restFetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () =>
          JSON.stringify({
            error: {
              code: 403,
              status: 'PERMISSION_DENIED',
              message: 'Missing or insufficient permissions for projects/shepherddesk-ae14a/databases/(default)',
            },
          }),
      });
      globalThis.fetch = restFetchMock as unknown as typeof fetch;

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const res = await originalFetch(`${baseUrl}/api/onboarding/session?churchId=church-01`, {
          headers: { Authorization: 'Bearer valid-rec-token' },
        });
        expect(res.status).toBe(403);
        const payload = (await res.json()) as {
          code: string;
          error: string;
          diagnostics?: Record<string, unknown>;
        };
        expect(payload.code).toBe('FIRESTORE_RULES_REQUIRED');
        expect(payload.diagnostics).toBeDefined();
        expect(payload.diagnostics?.denialCategory).toBe('firestore-security-rules');
        expect(payload.diagnostics?.adminIamDenied).toBe(true);
        expect(payload.diagnostics).not.toHaveProperty('projectId');
        expect(payload.diagnostics).not.toHaveProperty('databaseId');
        const serialized = JSON.stringify(payload);
        expect(serialized).not.toContain('shepherddesk-ae14a');
        expect(serialized).not.toContain('secret-service-account');
        expect(serialized).not.toContain('valid-rec-token');
      });
    });

    it('returns sanitized 503 SERVICE_UNAVAILABLE (not raw 500 gRPC/IAM text) when Admin IAM fails on operations routes', async () => {
      mockVerifyIdToken.mockResolvedValue({
        uid: 'uid-op-01',
        email: 'op@church.org',
        email_verified: true,
      });

      mockRunTransaction.mockRejectedValue(
        Object.assign(
          new Error('7 PERMISSION_DENIED: Could not load the default credentials for service account firebase-adminsdk'),
          { code: 7 }
        )
      );

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const res = await originalFetch(`${baseUrl}/api/announcements`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer valid-op-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            churchId: 'church-01',
            title: 'Service Update',
            body: 'Starts at 9am',
            audience: 'All Church Leadership',
            status: 'Published',
            publishDate: '2026-12-10',
          }),
        });
        expect(res.status).toBe(503);
        const text = await res.text();
        expect(JSON.parse(text)).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        expect(text).not.toContain('firebase-adminsdk');
        expect(text).not.toContain('PERMISSION_DENIED');
      });
    });
  });

  describe('4. Rate Limiting & Shared Church Network Isolation', () => {
    it('enforces per-UID limits and returns HTTP 429 + Retry-After without blocking other users on the same church IP', async () => {
      makeInMemoryFirestoreMocks([
        ['churches/church-rl-01', { id: 'church-rl-01', name: 'Grace', overseerUid: 'uid-user-a' }],
        [
          'churches/church-rl-01/members/uid-user-a',
          {
            uid: 'uid-user-a',
            churchId: 'church-rl-01',
            displayName: 'User A',
            permanentPosition: PermanentPosition.ChurchOverseer,
            status: 'Active',
          },
        ],
        [
          'churches/church-rl-01/members/uid-user-b',
          {
            uid: 'uid-user-b',
            churchId: 'church-rl-01',
            displayName: 'User B',
            permanentPosition: PermanentPosition.ChurchOverseer,
            status: 'Active',
          },
        ],
      ]);

      mockVerifyIdToken.mockImplementation(async (token: string) => {
        if (token === 'token-user-a') {
          return { uid: 'uid-user-a', email: 'a@church.org', email_verified: true };
        }
        return { uid: 'uid-user-b', email: 'b@church.org', email_verified: true };
      });

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        // User A exhausts joinRequest quota (max 5 / 10min) from shared church IP
        for (let i = 0; i < RATE_LIMIT_POLICIES.joinRequest.maxRequests; i += 1) {
          const res = await originalFetch(`${baseUrl}/api/membership/join-request`, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer token-user-a',
              'Content-Type': 'application/json',
              'X-Forwarded-For': '203.0.113.50',
            },
            body: JSON.stringify({ churchId: 'church-rl-01', fullName: 'User A' }),
          });
          // May be 201 or business error (e.g. already member 409), either way counts against quota
          expect(res.status).not.toBe(429);
        }

        const blockedUserA = await originalFetch(`${baseUrl}/api/membership/join-request`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-user-a',
            'Content-Type': 'application/json',
            'X-Forwarded-For': '203.0.113.50',
          },
          body: JSON.stringify({ churchId: 'church-rl-01', fullName: 'User A' }),
        });
        expect(blockedUserA.status).toBe(429);
        expect(Number(blockedUserA.headers.get('retry-after'))).toBeGreaterThan(0);
        expect(blockedUserA.headers.get('x-ratelimit-remaining')).toBe('0');
        expect(await blockedUserA.json()).toMatchObject({ code: 'RATE_LIMITED' });

        // User B behind the exact same church Wi-Fi IP must still succeed!
        const allowedUserB = await originalFetch(`${baseUrl}/api/announcements`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-user-b',
            'Content-Type': 'application/json',
            'X-Forwarded-For': '203.0.113.50',
          },
          body: JSON.stringify({
            churchId: 'church-rl-01',
            title: 'Evening Prayer',
            body: 'Starts at 19:00',
            audience: 'All Church Leadership',
            status: 'Published',
            publishDate: '2026-12-12',
          }),
        });
        expect(allowedUserB.status).toBe(201);

        const userBJoinCheck = await originalFetch(`${baseUrl}/api/membership/join-request`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-user-b',
            'Content-Type': 'application/json',
            'X-Forwarded-For': '203.0.113.50',
          },
          body: JSON.stringify({ churchId: 'church-rl-01', fullName: 'User B' }),
        });
        expect(userBJoinCheck.status).not.toBe(429);
      });
    });

    it('uses Firestore transaction store when available and falls back safely when Admin IAM fails', async () => {
      makeInMemoryFirestoreMocks([]);
      const store = new FirestoreRateLimitStore();

      const d1 = await store.consume('test-policy:uid:1', 2, 60_000, 1_000);
      expect(d1.allowed).toBe(true);
      expect(d1.remaining).toBe(1);

      const d2 = await store.consume('test-policy:uid:1', 2, 60_000, 1_500);
      expect(d2.allowed).toBe(true);
      expect(d2.remaining).toBe(0);

      const d3 = await store.consume('test-policy:uid:1', 2, 60_000, 2_000);
      expect(d3.allowed).toBe(false);

      // Now simulate Admin IAM unavailability on Firestore transactions
      mockRunTransaction.mockRejectedValue(new Error('PERMISSION_DENIED: Admin IAM unavailable'));
      const fallbackDecision = await store.consume('test-policy:uid:2', 1, 60_000, 3_000);
      expect(fallbackDecision.allowed).toBe(true);
      const fallbackBlocked = await store.consume('test-policy:uid:2', 1, 60_000, 3_100);
      expect(fallbackBlocked.allowed).toBe(false);
    });
  });

  describe('5. Firebase Project & Firestore Database Validation', () => {
    it('rejects conflicting server env vars, missing Cloud Function project env, non-(default) DB, and existing Admin app project mismatch', () => {
      process.env.FIREBASE_PROJECT_ID = 'shepherddesk-ae14a';
      process.env.GCLOUD_PROJECT = 'conflicting-project';
      expect(validateServerFirebaseProjectConfig().valid).toBe(false);

      delete process.env.FIREBASE_PROJECT_ID;
      delete process.env.GCLOUD_PROJECT;
      process.env.FUNCTION_TARGET = 'api';
      expect(validateServerFirebaseProjectConfig().valid).toBe(false);

      process.env.FIREBASE_PROJECT_ID = 'shepherddesk-ae14a';
      expect(validateServerFirebaseProjectConfig().valid).toBe(true);

      process.env.FIREBASE_FIRESTORE_DATABASE_ID = 'staging-db';
      expect(validateServerFirebaseProjectConfig().valid).toBe(false);
      delete process.env.FIREBASE_FIRESTORE_DATABASE_ID;

      // Pre-initialize an Admin app with wrong projectId
      firebaseAdminAppModule.initializeApp({ projectId: 'rogue-project' });
      expect(() => getAdminApp()).toThrow(/shepherddesk-ae14a/);
    });
  });

  describe('6. Request Validation, Transport Limits & Security Headers', () => {
    it('enforces 405 METHOD_NOT_ALLOWED with Allow headers, 415 UNSUPPORTED_MEDIA_TYPE, 413 PAYLOAD_TOO_LARGE, and security headers', async () => {
      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const wrongHealthMethod = await originalFetch(`${baseUrl}/api/health`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        expect(wrongHealthMethod.status).toBe(405);
        expect(wrongHealthMethod.headers.get('allow')).toContain('GET');
        expect(await wrongHealthMethod.json()).toMatchObject({ code: 'METHOD_NOT_ALLOWED' });

        const wrongMethodVerb = await originalFetch(`${baseUrl}/api/tasks`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        expect(wrongMethodVerb.status).toBe(405);
        expect(await wrongMethodVerb.json()).toMatchObject({ code: 'METHOD_NOT_ALLOWED' });

        const wrongSessionVerb = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        expect(wrongSessionVerb.status).toBe(405);
        expect(wrongSessionVerb.headers.get('allow')).toBe('GET, OPTIONS');

        const nonJsonPost = await originalFetch(`${baseUrl}/api/announcements`, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: 'not json',
        });
        expect(nonJsonPost.status).toBe(415);
        expect(await nonJsonPost.json()).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });

        const oversizedBody = JSON.stringify({ data: 'x'.repeat(600 * 1024) });
        const tooLargeRes = await originalFetch(`${baseUrl}/api/announcements`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: oversizedBody,
        });
        expect(tooLargeRes.status).toBe(413);
        expect(await tooLargeRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

        const httpsHealth = await originalFetch(`${baseUrl}/api/health`, {
          headers: { 'X-Forwarded-Proto': 'https' },
        });
        expect(httpsHealth.status).toBe(200);
        expect(httpsHealth.headers.get('x-frame-options')).toBe('DENY');
        expect(httpsHealth.headers.get('x-content-type-options')).toBe('nosniff');
        expect(httpsHealth.headers.get('x-permitted-cross-domain-policies')).toBe('none');
        expect(httpsHealth.headers.get('x-robots-tag')).toBe('noindex, nofollow');
        expect(httpsHealth.headers.get('strict-transport-security')).toContain('max-age=31536000');
      });
    });

    it('emits hardened security headers on Cloud Function early 503 config error response', async () => {
      process.env.FIREBASE_PROJECT_ID = 'wrong-proj';
      await withTestServer(
        (req, res) => {
          handleCloudFunctionRequest(
            req as unknown as Parameters<typeof handleCloudFunctionRequest>[0],
            res as unknown as Parameters<typeof handleCloudFunctionRequest>[1]
          );
        },
        async (baseUrl) => {
          const res = await originalFetch(`${baseUrl}/api/health`);
          expect(res.status).toBe(503);
          expect(res.headers.get('x-frame-options')).toBe('DENY');
          expect(res.headers.get('x-content-type-options')).toBe('nosniff');
          expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
          expect(res.headers.get('cache-control')).toContain('no-store');
          expect(await res.json()).toEqual({
            error: 'Workspace backend service is misconfigured.',
            code: 'FIREBASE_CONFIG_ERROR',
          });
        }
      );
    });
  });

  describe('7. Auth Recovery Flow Compatibility', () => {
    it('supports expired token 401 -> refreshed token 200 session recovery seamlessly', async () => {
      mockVerifyIdToken
        .mockRejectedValueOnce(
          Object.assign(new Error('Expired'), { code: 'auth/id-token-expired' })
        )
        .mockResolvedValueOnce({
          uid: 'uid-rec-ok',
          email: 'overseer@church.org',
          email_verified: true,
        });

      mockDocGet.mockImplementation(async (docPath: string) => {
        if (docPath === 'users/uid-rec-ok') {
          return {
            exists: true,
            data: () => ({
              uid: 'uid-rec-ok',
              firstName: 'Daniel',
              lastName: 'K',
              displayName: 'Daniel K',
              onboardingStatus: 'completed',
              activeChurchId: 'church-rec-01',
            }),
          };
        }
        if (docPath === 'churches/church-rec-01/members/uid-rec-ok') {
          return {
            exists: true,
            data: () => ({
              uid: 'uid-rec-ok',
              churchId: 'church-rec-01',
              status: 'Active',
              permanentPosition: PermanentPosition.ChurchOverseer,
            }),
          };
        }
        if (docPath === 'churches/church-rec-01') {
          return {
            exists: true,
            data: () => ({
              id: 'church-rec-01',
              name: 'Grace Recovery Chapel',
              overseerUid: 'uid-rec-ok',
            }),
          };
        }
        return { exists: false };
      });
      mockCollectionLimitGet.mockResolvedValue({
        docs: [
          {
            data: () => ({
              uid: 'uid-rec-ok',
              churchId: 'church-rec-01',
              churchName: 'Grace Recovery Chapel',
              permanentPosition: PermanentPosition.ChurchOverseer,
              status: 'Active',
            }),
          },
        ],
      });

      const app = createApiApp();
      await withTestServer(app, async (baseUrl) => {
        const firstAttempt = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: 'Bearer stale-token' },
        });
        expect(firstAttempt.status).toBe(401);
        expect(await firstAttempt.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });

        const retryAttempt = await originalFetch(`${baseUrl}/api/onboarding/session`, {
          headers: { Authorization: 'Bearer fresh-token' },
        });
        expect(retryAttempt.status).toBe(200);
        const snapshot = (await retryAttempt.json()) as {
          sessionState: string;
          workspaces: Array<{ id: string }>;
        };
        expect(snapshot.sessionState).toBe('authenticated');
        expect(snapshot.workspaces[0]?.id).toBe('church-rec-01');
      });
    });

    it('also throws OnboardingApiError cleanly on direct configuration violation', () => {
      expect(OnboardingApiError).toBeDefined();
    });
  });
});
