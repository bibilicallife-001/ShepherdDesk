import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { PermanentPosition } from '../../types/domain';

let currentProjectId = 'shepherddesk-ae14a';
const mockVerifyIdToken = vi.fn();
const mockDocGet = vi.fn();
const mockCollectionLimitGet = vi.fn();

vi.mock('../firebaseAdmin', () => ({
  getAdminAuth: () => ({
    verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
  }),
  getAdminFirestore: () => ({
    doc: (path: string) => ({
      path,
      get: () => mockDocGet(path),
    }),
    collection: (path: string) => ({
      path,
      limit: () => ({
        get: () => mockCollectionLimitGet(path),
      }),
    }),
    runTransaction: vi.fn(),
  }),
  getFirebaseProjectId: () => currentProjectId,
  getFirestoreDatabaseId: () => '(default)',
}));

import {
  authenticateRequest,
  fetchSessionSnapshot,
  OnboardingApiError,
  VerifiedCaller,
} from '../onboardingService';

const originalFetch = globalThis.fetch;

describe('Onboarding Session Recovery — Backend Auth & Membership Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentProjectId = 'shepherddesk-ae14a';
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('rejects missing or empty Bearer authentication with 401 UNAUTHENTICATED', async () => {
    await expect(
      authenticateRequest({ headers: {} } as unknown as Request)
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });

    await expect(
      authenticateRequest({ headers: { authorization: 'Bearer   ' } } as unknown as Request)
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
  });

  it('distinguishes expired tokens (401 TOKEN_EXPIRED), revoked tokens (401 TOKEN_REVOKED), and config mismatch (500)', async () => {
    mockVerifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-expired', message: 'Firebase ID token has expired.' });
    await expect(
      authenticateRequest({ headers: { authorization: 'Bearer expired-jwt' } } as unknown as Request)
    ).rejects.toMatchObject({
      status: 401,
      code: 'TOKEN_EXPIRED',
      diagnostics: {
        code: 'TOKEN_EXPIRED',
        httpStatus: 401,
        denialCategory: 'auth-token',
        authSource: 'token-verification',
        adminIamDenied: false,
      },
    });

    mockVerifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-revoked', message: 'Token revoked.' });
    await expect(
      authenticateRequest({ headers: { authorization: 'Bearer revoked-jwt' } } as unknown as Request)
    ).rejects.toMatchObject({ status: 401, code: 'TOKEN_REVOKED' });

    currentProjectId = 'wrong-project-id';
    await expect(
      authenticateRequest({ headers: { authorization: 'Bearer any-jwt' } } as unknown as Request)
    ).rejects.toMatchObject({ status: 500, code: 'FIREBASE_CONFIG_ERROR' });
  });

  it('rejects unverified email accounts with 403 EMAIL_NOT_VERIFIED', async () => {
    const caller: VerifiedCaller = {
      uid: 'unverified-01',
      email: 'leader@church.org',
      emailVerified: false,
      name: 'Pastor Paul',
    };
    await expect(fetchSessionSnapshot(caller, 'token')).rejects.toMatchObject({
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
    });
  });

  it('allows verified first-time users without a profile doc to enter onboarding (200 onboarding-required)', async () => {
    mockDocGet.mockResolvedValue({ exists: false });
    mockCollectionLimitGet.mockResolvedValue({ docs: [] });

    const caller: VerifiedCaller = {
      uid: 'first-time-01',
      email: 'newoverseer@church.org',
      emailVerified: true,
      name: 'New Overseer',
    };

    const snapshot = await fetchSessionSnapshot(caller, 'valid-token');
    expect(snapshot.sessionState).toBe('onboarding-required');
    expect(snapshot.profile).toBeNull();
    expect(snapshot.memberships).toEqual([]);
    expect(snapshot.workspaces).toEqual([]);
  });

  it('returns onboarding-incomplete when profile exists with onboardingStatus incomplete and no memberships', async () => {
    mockDocGet.mockImplementation(async (path: string) => {
      if (path === 'users/incomplete-01') {
        return {
          exists: true,
          data: () => ({
            uid: 'incomplete-01',
            firstName: 'Hannah',
            lastName: 'Mwangi',
            onboardingStatus: 'incomplete',
          }),
        };
      }
      return { exists: false };
    });
    mockCollectionLimitGet.mockResolvedValue({ docs: [] });

    const snapshot = await fetchSessionSnapshot(
      { uid: 'incomplete-01', email: 'hannah@church.org', emailVerified: true, name: 'Hannah' },
      'valid-token'
    );
    expect(snapshot.sessionState).toBe('onboarding-incomplete');
    expect(snapshot.profile?.onboardingStatus).toBe('incomplete');
    expect(snapshot.workspaces).toEqual([]);
  });

  it('returns 403 MEMBERSHIP_UNAVAILABLE when onboarding is completed but membership is missing', async () => {
    mockDocGet.mockImplementation(async (path: string) => {
      if (path === 'users/completed-no-mem') {
        return {
          exists: true,
          data: () => ({
            uid: 'completed-no-mem',
            firstName: 'David',
            lastName: 'Otieno',
            onboardingStatus: 'completed',
            activeChurchId: 'church-missing',
          }),
        };
      }
      return { exists: false };
    });
    mockCollectionLimitGet.mockResolvedValue({ docs: [] });

    await expect(
      fetchSessionSnapshot(
        { uid: 'completed-no-mem', email: 'david@church.org', emailVerified: true, name: 'David' },
        'valid-token'
      )
    ).rejects.toMatchObject({ status: 403, code: 'MEMBERSHIP_UNAVAILABLE' });
  });

  it('returns 403 MEMBERSHIP_INACTIVE when church member record is Suspended or Revoked', async () => {
    mockDocGet.mockImplementation(async (path: string) => {
      if (path === 'users/suspended-01') {
        return {
          exists: true,
          data: () => ({
            uid: 'suspended-01',
            firstName: 'Peter',
            lastName: 'Kamau',
            onboardingStatus: 'completed',
            activeChurchId: 'church-01',
          }),
        };
      }
      if (path === 'churches/church-01/members/suspended-01') {
        return {
          exists: true,
          data: () => ({
            uid: 'suspended-01',
            churchId: 'church-01',
            status: 'Suspended',
            permanentPosition: PermanentPosition.Minister,
          }),
        };
      }
      return { exists: false };
    });
    mockCollectionLimitGet.mockResolvedValue({
      docs: [
        {
          data: () => ({
            uid: 'suspended-01',
            churchId: 'church-01',
            churchName: 'Grace Church',
            permanentPosition: PermanentPosition.Minister,
            status: 'Active',
          }),
        },
      ],
    });

    await expect(
      fetchSessionSnapshot(
        { uid: 'suspended-01', email: 'peter@church.org', emailVerified: true, name: 'Peter' },
        'valid-token'
      )
    ).rejects.toMatchObject({ status: 403, code: 'MEMBERSHIP_INACTIVE' });
  });

  it('enforces tenant isolation with 403 TENANT_MISMATCH when churchId belongs to another workspace', async () => {
    mockDocGet.mockImplementation(async (path: string) => {
      if (path === 'users/leader-01') {
        return {
          exists: true,
          data: () => ({
            uid: 'leader-01',
            firstName: 'Sarah',
            lastName: 'Njoroge',
            onboardingStatus: 'completed',
            activeChurchId: 'church-home',
          }),
        };
      }
      if (path === 'churches/church-home/members/leader-01') {
        return {
          exists: true,
          data: () => ({
            uid: 'leader-01',
            churchId: 'church-home',
            status: 'Active',
            permanentPosition: PermanentPosition.ChurchOverseer,
          }),
        };
      }
      if (path === 'churches/church-home') {
        return {
          exists: true,
          data: () => ({ id: 'church-home', name: 'Home Church', shortName: 'Home', overseerUid: 'leader-01' }),
        };
      }
      return { exists: false };
    });
    mockCollectionLimitGet.mockResolvedValue({
      docs: [
        {
          data: () => ({
            uid: 'leader-01',
            churchId: 'church-home',
            churchName: 'Home Church',
            permanentPosition: PermanentPosition.ChurchOverseer,
            status: 'Active',
          }),
        },
      ],
    });

    const ok = await fetchSessionSnapshot(
      { uid: 'leader-01', email: 'sarah@church.org', emailVerified: true, name: 'Sarah' },
      'valid-token',
      { churchId: 'church-home' }
    );
    expect(ok.sessionState).toBe('authenticated');
    expect(ok.workspaces).toHaveLength(1);

    await expect(
      fetchSessionSnapshot(
        { uid: 'leader-01', email: 'sarah@church.org', emailVerified: true, name: 'Sarah' },
        'valid-token',
        { churchId: 'church-foreign' }
      )
    ).rejects.toMatchObject({
      status: 403,
      code: 'TENANT_MISMATCH',
      diagnostics: {
        code: 'TENANT_MISMATCH',
        httpStatus: 403,
        denialCategory: 'tenant',
        authSource: 'admin-sdk',
        adminIamDenied: false,
      },
    });
  });

  it('resolves active membership via rule-compliant :runQuery fallback when Admin IAM is unavailable (prevents 403 list error)', async () => {
    mockDocGet.mockRejectedValue(new Error('Could not load the default credentials'));
    mockCollectionLimitGet.mockRejectedValue(new Error('Could not load the default credentials'));

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).not.toMatch(/\/memberships(\?|$)/);

      if (url.endsWith('/documents/users/rest-user-01')) {
        return new Response(
          JSON.stringify({
            fields: {
              uid: { stringValue: 'rest-user-01' },
              firstName: { stringValue: 'Grace' },
              lastName: { stringValue: 'Achieng' },
              displayName: { stringValue: 'Grace Achieng' },
              onboardingStatus: { stringValue: 'completed' },
              activeChurchId: { stringValue: 'church-rest-01' },
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith('/documents/users/rest-user-01/private/profile')) {
        return new Response(
          JSON.stringify({
            fields: {
              email: { stringValue: 'grace@church.org' },
              city: { stringValue: 'Kisumu' },
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith('/documents/users/rest-user-01:runQuery')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery?: { where?: { fieldFilter?: { field?: { fieldPath?: string }; op?: string; value?: { stringValue?: string } } } };
        };
        expect(body.structuredQuery?.where?.fieldFilter?.field?.fieldPath).toBe('uid');
        expect(body.structuredQuery?.where?.fieldFilter?.op).toBe('EQUAL');
        expect(body.structuredQuery?.where?.fieldFilter?.value?.stringValue).toBe('rest-user-01');

        return new Response(
          JSON.stringify([
            {
              document: {
                name: 'projects/shepherddesk-ae14a/databases/(default)/documents/users/rest-user-01/memberships/church-rest-01',
                fields: {
                  uid: { stringValue: 'rest-user-01' },
                  churchId: { stringValue: 'church-rest-01' },
                  churchName: { stringValue: 'Victory Fellowship' },
                  churchShortName: { stringValue: 'Victory' },
                  permanentPosition: { stringValue: PermanentPosition.ChurchOverseer },
                  status: { stringValue: 'Active' },
                },
              },
            },
          ]),
          { status: 200 }
        );
      }

      if (url.endsWith('/documents/churches/church-rest-01/members/rest-user-01')) {
        return new Response(
          JSON.stringify({
            fields: {
              uid: { stringValue: 'rest-user-01' },
              churchId: { stringValue: 'church-rest-01' },
              permanentPosition: { stringValue: PermanentPosition.ChurchOverseer },
              status: { stringValue: 'Active' },
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith('/documents/churches/church-rest-01')) {
        return new Response(
          JSON.stringify({
            fields: {
              id: { stringValue: 'church-rest-01' },
              name: { stringValue: 'Victory Fellowship' },
              shortName: { stringValue: 'Victory' },
              overseerUid: { stringValue: 'rest-user-01' },
              city: { stringValue: 'Kisumu' },
              countryName: { stringValue: 'Kenya' },
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith('/documents/churches/church-rest-01/settings/default')) {
        return new Response(JSON.stringify({ fields: { churchId: { stringValue: 'church-rest-01' } } }), { status: 200 });
      }

      return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const snapshot = await fetchSessionSnapshot(
      { uid: 'rest-user-01', email: 'grace@church.org', emailVerified: true, name: 'Grace Achieng' },
      'caller-id-token'
    );

    expect(snapshot.sessionState).toBe('authenticated');
    expect(snapshot.memberships).toHaveLength(1);
    expect(snapshot.workspaces[0]?.id).toBe('church-rest-01');
  });

  it('falls back to direct users/{uid}/memberships/{activeChurchId} read when :runQuery returns 403 or 0 rows', async () => {
    mockDocGet.mockRejectedValue(new Error('Could not load the default credentials'));
    mockCollectionLimitGet.mockRejectedValue(new Error('Could not load the default credentials'));

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/documents/users/rest-fallback-01')) {
        return new Response(
          JSON.stringify({
            fields: {
              uid: { stringValue: 'rest-fallback-01' },
              firstName: { stringValue: 'John' },
              lastName: { stringValue: 'Kariuki' },
              displayName: { stringValue: 'John Kariuki' },
              onboardingStatus: { stringValue: 'completed' },
              activeChurchId: { stringValue: 'church-direct-01' },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/documents/users/rest-fallback-01/private/profile')) {
        return new Response(JSON.stringify({ fields: { email: { stringValue: 'john@church.org' } } }), { status: 200 });
      }
      if (url.endsWith('/documents/users/rest-fallback-01:runQuery')) {
        return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 });
      }
      if (url.endsWith('/documents/users/rest-fallback-01/memberships/church-direct-01')) {
        return new Response(
          JSON.stringify({
            fields: {
              uid: { stringValue: 'rest-fallback-01' },
              churchId: { stringValue: 'church-direct-01' },
              churchName: { stringValue: 'Direct Fallback Church' },
              churchShortName: { stringValue: 'Direct' },
              permanentPosition: { stringValue: PermanentPosition.ChurchOverseer },
              status: { stringValue: 'Active' },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/documents/churches/church-direct-01/members/rest-fallback-01')) {
        return new Response(
          JSON.stringify({
            fields: {
              uid: { stringValue: 'rest-fallback-01' },
              churchId: { stringValue: 'church-direct-01' },
              permanentPosition: { stringValue: PermanentPosition.ChurchOverseer },
              status: { stringValue: 'Active' },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/documents/churches/church-direct-01')) {
        return new Response(
          JSON.stringify({
            fields: {
              id: { stringValue: 'church-direct-01' },
              name: { stringValue: 'Direct Fallback Church' },
              shortName: { stringValue: 'Direct' },
              overseerUid: { stringValue: 'rest-fallback-01' },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/documents/churches/church-direct-01/settings/default')) {
        return new Response(JSON.stringify({ fields: { churchId: { stringValue: 'church-direct-01' } } }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const snapshot = await fetchSessionSnapshot(
      { uid: 'rest-fallback-01', email: 'john@church.org', emailVerified: true, name: 'John Kariuki' },
      'caller-id-token'
    );

    expect(snapshot.sessionState).toBe('authenticated');
    expect(snapshot.workspaces[0]?.id).toBe('church-direct-01');
  });

  it('surfaces exact Firestore REST operation, anonymized path pattern, and fallback trace when :runQuery and direct fallback fail with 403', async () => {
    mockDocGet.mockRejectedValue(new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.'));
    mockCollectionLimitGet.mockRejectedValue(new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.'));

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/documents/users/sensitive-uid-999')) {
        return new Response(
          JSON.stringify({
            fields: {
              uid: { stringValue: 'sensitive-uid-999' },
              firstName: { stringValue: 'Miriam' },
              lastName: { stringValue: 'Karanja' },
              onboardingStatus: { stringValue: 'completed' },
              activeChurchId: { stringValue: 'church-secret-id' },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/documents/users/sensitive-uid-999:runQuery')) {
        return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 });
      }
      if (url.endsWith('/documents/users/sensitive-uid-999/memberships/church-secret-id')) {
        return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 });
      }
      return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    let caught: unknown;
    try {
      await fetchSessionSnapshot(
        { uid: 'sensitive-uid-999', email: 'miriam@church.org', emailVerified: true, name: 'Miriam' },
        'secret-bearer-token-xyz'
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(OnboardingApiError);
    const apiErr = caught as OnboardingApiError;
    expect(apiErr.status).toBe(403);
    expect(apiErr.code).toBe('FIRESTORE_RULES_REQUIRED');
    expect(apiErr.diagnostics).toMatchObject({
      code: 'FIRESTORE_RULES_REQUIRED',
      httpStatus: 403,
      denialCategory: 'firestore-security-rules',
      authSource: 'caller-rest-fallback',
      adminIamDenied: true,
      firestoreOperation: 'get',
      firestorePathPattern: 'users/{uid}/memberships/{activeChurchId}',
      runQueryAttempted: true,
      runQueryStatus: 403,
      directMembershipFallbackAttempted: true,
      directMembershipFallbackStatus: 403,
      hasActiveChurchHint: true,
      projectId: 'shepherddesk-ae14a',
      databaseId: '(default)',
    });

    const serialized = JSON.stringify({ message: apiErr.message, diagnostics: apiErr.diagnostics });
    expect(serialized).not.toContain('sensitive-uid-999');
    expect(serialized).not.toContain('church-secret-id');
    expect(serialized).not.toContain('miriam@church.org');
    expect(serialized).not.toContain('secret-bearer-token-xyz');
  });

  it('pinpoints users/{uid} GET 403 when caller REST lookup fails on the root profile document', async () => {
    mockDocGet.mockRejectedValue(new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.'));
    mockCollectionLimitGet.mockRejectedValue(new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.'));

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 })
    ) as unknown as typeof fetch;

    await expect(
      fetchSessionSnapshot(
        { uid: 'blocked-uid-1', email: 'overseer@church.org', emailVerified: true, name: 'Overseer' },
        'bearer-token-abc'
      )
    ).rejects.toMatchObject({
      status: 403,
      code: 'FIRESTORE_RULES_REQUIRED',
      diagnostics: {
        code: 'FIRESTORE_RULES_REQUIRED',
        httpStatus: 403,
        denialCategory: 'firestore-security-rules',
        authSource: 'caller-rest-fallback',
        adminIamDenied: true,
        firestoreOperation: 'get',
        firestorePathPattern: 'users/{uid}',
      },
    });
  });

  it('surfaces 503 SERVICE_UNAVAILABLE on temporary database outage instead of misclassifying as 403', async () => {
    mockDocGet.mockRejectedValue({ code: 'unavailable', message: '14 UNAVAILABLE: upstream timeout' });
    mockCollectionLimitGet.mockRejectedValue({ code: 'unavailable', message: '14 UNAVAILABLE: upstream timeout' });

    await expect(
      fetchSessionSnapshot(
        { uid: 'any-user', email: 'user@church.org', emailVerified: true, name: 'User' },
        'valid-token'
      )
    ).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });

    expect(new OnboardingApiError(503, 'SERVICE_UNAVAILABLE', 'temp').status).toBe(503);
  });
});
