import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { PermanentPosition } from '../../types/domain';

const mockVerifyIdToken = vi.fn();
const mockRunTransaction = vi.fn();
const mockDoc = vi.fn((path: string) => ({ path }));
const mockCollection = vi.fn((path: string) => ({ path }));

vi.mock('../firebaseAdmin', () => ({
  getAdminAuth: () => ({
    verifyIdToken: mockVerifyIdToken,
  }),
  getAdminFirestore: () => ({
    doc: mockDoc,
    collection: mockCollection,
    runTransaction: mockRunTransaction,
  }),
  getFirebaseProjectId: () => 'shepherddesk-ae14a',
  getFirestoreDatabaseId: () => '(default)',
}));

import {
  authenticateRequest,
  completeOnboarding,
  OnboardingApiError,
  submitJoinChurchRequest,
  VerifiedCaller,
} from '../onboardingService';

const verifiedCaller: VerifiedCaller = {
  uid: 'uid_real_leader_01',
  email: 'leader@example.org',
  emailVerified: true,
  name: 'Samuel Ochieng',
};

const validSubmission = {
  idempotencyKey: 'onb-uid_real-12345678',
  termsAccepted: true,
  personal: {
    firstName: 'Samuel',
    lastName: 'Ochieng',
    email: 'leader@example.org',
    phoneDialCode: '+254',
    phoneNumber: '712345678',
    countryCode: 'KE',
    countryName: 'Kenya',
    subdivisionLabel: 'County',
    subdivisionCode: '30',
    subdivisionName: 'Nairobi City',
    city: 'Nairobi',
    addressLine: 'Kilimani Road 14',
    avatarUrl: '',
    preferredLanguage: 'English',
    timezone: 'Africa/Nairobi',
  },
  church: {
    churchName: 'Covenant Light Church',
    countryCode: 'KE',
    countryName: 'Kenya',
    subdivisionLabel: 'County',
    subdivisionCode: '30',
    subdivisionName: 'Nairobi City',
    city: 'Nairobi',
    addressLine: 'Ngong Road, Suite 4',
    contactDialCode: '+254',
    contactPhone: '722987654',
    contactEmail: 'office@covenantlight.example.org',
    website: 'https://covenantlight.example.org',
    logoUrl: '',
    denominationOrNetwork: 'Evangelical',
    locationNotes: 'Main hall on 2nd floor',
  },
};

describe('Backend Onboarding Authentication & Authorization Security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects requests without a Bearer token', async () => {
    const req = { headers: {} } as Request;
    await expect(authenticateRequest(req)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
  });

  it('rejects requests with invalid or expired Firebase ID tokens', async () => {
    mockVerifyIdToken.mockRejectedValueOnce(new Error('Token expired'));
    const expiredReq = { headers: { authorization: 'Bearer expired.jwt.token' } } as Request;
    await expect(authenticateRequest(expiredReq)).rejects.toMatchObject({
      status: 401,
      code: 'TOKEN_EXPIRED',
    });

    mockVerifyIdToken.mockRejectedValueOnce(new Error('Decoding Firebase ID token failed'));
    const invalidReq = { headers: { authorization: 'Bearer bad.jwt.token' } } as Request;
    await expect(authenticateRequest(invalidReq)).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_TOKEN',
    });
  });

  it('blocks workspace creation when caller email is not verified', async () => {
    const unverifiedCaller: VerifiedCaller = {
      ...verifiedCaller,
      emailVerified: false,
    };

    await expect(
      completeOnboarding(unverifiedCaller, validSubmission, 'token')
    ).rejects.toMatchObject({
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
    });
    expect(mockRunTransaction).not.toHaveBeenCalled();
  });

  it('blocks invalid country/subdivision combinations server-side', async () => {
    await expect(
      completeOnboarding(
        verifiedCaller,
        {
          ...validSubmission,
          church: {
            ...validSubmission.church,
            countryCode: 'KE',
            countryName: 'Kenya',
            subdivisionName: 'Ontario',
          },
        },
        'token'
      )
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(mockRunTransaction).not.toHaveBeenCalled();
  });

  it('writes all 8 onboarding collections atomically and ignores client role tampering', async () => {
    const writes: Array<{ path: string; data: Record<string, unknown> }> = [];

    mockRunTransaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<void>) => {
      const fakeTx = {
        get: vi.fn(async () => ({ exists: false })),
        set: vi.fn((ref: { path: string }, data: Record<string, unknown>) => {
          writes.push({ path: ref.path, data });
        }),
      };
      await cb(fakeTx);
    });

    const tamperedPayload = {
      ...validSubmission,
      permanentPosition: 'Team Member',
      overseerUid: 'attacker_uid',
      church: {
        ...validSubmission.church,
        overseerUid: 'attacker_uid',
      },
    };

    const result = await completeOnboarding(verifiedCaller, tamperedPayload, 'raw_token');

    expect(result.alreadyExisted).toBe(false);
    expect(result.membership.permanentPosition).toBe(PermanentPosition.ChurchOverseer);
    expect(result.workspace.overseerId).toBe(verifiedCaller.uid);

    const writtenPaths = writes.map((w) => w.path);
    expect(writtenPaths).toEqual([
      `users/${verifiedCaller.uid}`,
      `users/${verifiedCaller.uid}/private/profile`,
      `churches/${result.churchId}`,
      `churches/${result.churchId}/members/${verifiedCaller.uid}`,
      `users/${verifiedCaller.uid}/memberships/${result.churchId}`,
      `churches/${result.churchId}/settings/default`,
      expect.stringMatching(new RegExp(`^churches/${result.churchId}/auditLogs/audit-`)),
      `onboardingIdempotency/${verifiedCaller.uid}_${validSubmission.idempotencyKey}`,
    ]);

    const churchMemberWrite = writes.find((w) =>
      w.path.endsWith(`/members/${verifiedCaller.uid}`)
    );
    expect(churchMemberWrite?.data.permanentPosition).toBe(PermanentPosition.ChurchOverseer);
    expect(churchMemberWrite?.data.appointedByUid).toBe(verifiedCaller.uid);
    expect(churchMemberWrite?.data.status).toBe('Active');

    const auditWrite = writes.find((w) => w.path.includes('/auditLogs/'));
    expect(auditWrite).toBeDefined();
    expect(auditWrite?.data.action).toBe('WORKSPACE_INITIALIZED');
    expect(auditWrite?.data.actorUid).toBe(verifiedCaller.uid);
    expect(auditWrite?.data.churchId).toBe(result.churchId);
    expect(auditWrite?.data.targetCollection).toBe('churches');
    expect(auditWrite?.data.targetRecordId).toBe(result.churchId);
    expect(auditWrite?.data.createdAt).toBeDefined();
  });

  it('returns alreadyExisted=true on idempotent retries without duplicate writes', async () => {
    mockRunTransaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<void>) => {
      const fakeTx = {
        get: vi.fn(async () => ({ exists: true })),
        set: vi.fn(),
      };
      await cb(fakeTx);
    });

    const result = await completeOnboarding(verifiedCaller, validSubmission, 'raw_token');
    expect(result.alreadyExisted).toBe(true);
    expect(result.churchId).toMatch(/^church-[0-9a-f]{16}$/);
  });

  it('restricts existing-church join requests strictly to Team Member + Pending', async () => {
    const capture: { data: Record<string, unknown> | null } = { data: null };

    mockDoc.mockImplementation((path: string) => ({
      path,
      get: async () => {
        if (path === 'churches/church-target123') return { exists: true };
        return { exists: false };
      },
      set: async (data: Record<string, unknown>) => {
        capture.data = data;
      },
    }));

    const result = await submitJoinChurchRequest(
      verifiedCaller,
      {
        churchId: 'church-target123',
        fullName: 'Samuel Ochieng',
        note: 'Joining worship ministry',
        requestedPosition: 'Church Overseer',
        status: 'Approved',
      },
      'raw_token'
    );

    expect(result).toEqual({ status: 'Pending', churchId: 'church-target123' });
    expect(capture.data).not.toBeNull();
    expect(capture.data?.requestedPosition).toBe(PermanentPosition.TeamMember);
    expect(capture.data?.status).toBe('Pending');
    expect(capture.data?.uid).toBe(verifiedCaller.uid);
  });

  it('rejects join requests for nonexistent churches with 404', async () => {
    mockDoc.mockImplementation((path: string) => ({
      path,
      get: async () => ({ exists: false }),
      set: async () => undefined,
    }));

    await expect(
      submitJoinChurchRequest(
        verifiedCaller,
        {
          churchId: 'church-missing',
          fullName: 'Samuel Ochieng',
          note: '',
        },
        'raw_token'
      )
    ).rejects.toThrowError(OnboardingApiError);
  });

  it('preserves existing users/{uid}.createdAt as a Firestore timestampValue in caller-REST onboarding fallback without pre-GETting onboardingIdempotency', async () => {
    mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials.'));

    const existingCreatedAt = '2026-12-01T10:00:00.000Z';
    const requestedUrls: string[] = [];
    let capturedWrites: Array<{
      update?: { name?: string; fields?: Record<string, unknown> };
      updateTransforms?: Array<{ fieldPath?: string }>;
    }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('/documents/onboardingIdempotency/')) {
        // Simulates published rule returning 403 when doc does not exist yet
        return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 });
      }
      if (url.includes(`/documents/users/${verifiedCaller.uid}`)) {
        return new Response(
          JSON.stringify({
            fields: {
              createdAt: { timestampValue: existingCreatedAt },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/documents:commit')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          writes?: typeof capturedWrites;
        };
        capturedWrites = parsed.writes || [];
        return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const result = await completeOnboarding(verifiedCaller, validSubmission, 'raw_token');
      expect(result.alreadyExisted).toBe(false);
      expect(requestedUrls.some((u) => u.includes('/documents/onboardingIdempotency/'))).toBe(false);
      const userWrite = capturedWrites.find((w) => w.update?.name?.endsWith(`/users/${verifiedCaller.uid}`));
      expect(userWrite?.update?.fields?.createdAt).toEqual({ timestampValue: existingCreatedAt });
      expect(userWrite?.updateTransforms?.map((t) => t.fieldPath)).toEqual(['updatedAt']);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('verifies idempotency record ownership after ALREADY_EXISTS in caller-REST onboarding fallback', async () => {
    mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials.'));

    let expectedChurchId = '';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/documents/users/${verifiedCaller.uid}`)) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (url.includes('/documents:commit')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          writes?: Array<{ update?: { name?: string; fields?: Record<string, { stringValue?: string }> } }>;
        };
        const idempWrite = parsed.writes?.find((w) =>
          w.update?.name?.includes('/documents/onboardingIdempotency/')
        );
        expectedChurchId = idempWrite?.update?.fields?.churchId?.stringValue || '';
        return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }), { status: 409 });
      }
      if (url.includes('/documents/onboardingIdempotency/')) {
        return new Response(
          JSON.stringify({
            fields: {
              uid: { stringValue: verifiedCaller.uid },
              submissionKey: { stringValue: validSubmission.idempotencyKey },
              churchId: { stringValue: expectedChurchId },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const result = await completeOnboarding(verifiedCaller, validSubmission, 'raw_token');
      expect(result.alreadyExisted).toBe(true);
      expect(result.churchId).toBe(expectedChurchId);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('does not misclassify FAILED_PRECONDITION as 409 ALREADY_EXISTS and sanitizes logged diagnostics', async () => {
    mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials.'));

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/documents/users/${verifiedCaller.uid}`)) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (url.includes('/documents:commit')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 400,
              status: 'FAILED_PRECONDITION',
              message: `Precondition failed for projects/shepherddesk-ae14a/databases/(default)/documents/churches/church-secret123456789/members/${verifiedCaller.uid} email=${verifiedCaller.email}`,
            },
          }),
          { status: 400 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    try {
      await expect(
        completeOnboarding(verifiedCaller, validSubmission, 'raw_token')
      ).rejects.toMatchObject({
        status: 400,
        code: 'FAILED_PRECONDITION',
      });

      const loggedPayload = JSON.stringify(warnSpy.mock.calls);
      expect(loggedPayload).toContain('FAILED_PRECONDITION');
      expect(loggedPayload).toContain('churches/{id}/members/{id}');
      expect(loggedPayload).not.toContain(verifiedCaller.uid);
      expect(loggedPayload).not.toContain(verifiedCaller.email);
      expect(loggedPayload).not.toContain('church-secret123456789');
    } finally {
      fetchSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('falls back to deterministic church ownership check when ALREADY_EXISTS idempotency GET returns 403', async () => {
    mockRunTransaction.mockRejectedValueOnce(new Error('Could not load the default credentials.'));

    let expectedChurchId = '';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(`/documents/users/${verifiedCaller.uid}`)) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      }
      if (url.includes('/documents:commit')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          writes?: Array<{ update?: { name?: string; fields?: Record<string, { stringValue?: string }> } }>;
        };
        const churchWrite = parsed.writes?.find((w) =>
          w.update?.name?.match(/\/documents\/churches\/[^/]+$/)
        );
        expectedChurchId = churchWrite?.update?.fields?.id?.stringValue || '';
        return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS' } }), { status: 409 });
      }
      if (url.includes('/documents/onboardingIdempotency/')) {
        return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 });
      }
      if (expectedChurchId && url.endsWith(`/documents/churches/${expectedChurchId}`)) {
        return new Response(
          JSON.stringify({
            fields: {
              id: { stringValue: expectedChurchId },
              overseerUid: { stringValue: verifiedCaller.uid },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const result = await completeOnboarding(verifiedCaller, validSubmission, 'raw_token');
      expect(result.alreadyExisted).toBe(true);
      expect(result.churchId).toBe(expectedChurchId);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
