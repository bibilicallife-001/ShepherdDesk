import { beforeEach, describe, expect, it, vi } from 'vitest';

const hookStates: unknown[] = [];
const hookEffects: Array<{ cb: () => unknown; deps?: unknown[] }> = [];
let hookCursor = 0;

function resetHooks() {
  hookStates.length = 0;
  hookEffects.length = 0;
  hookCursor = 0;
}

let latestAuthCtx: Record<string, any> = {};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const useStateMock = (initial: unknown) => {
    const idx = hookCursor++;
    if (!(idx in hookStates)) {
      hookStates[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
    }
    const setState = (updater: unknown) => {
      hookStates[idx] =
        typeof updater === 'function' ? (updater as (prev: unknown) => unknown)(hookStates[idx]) : updater;
    };
    return [hookStates[idx], setState];
  };
  const useRefMock = (initial: unknown) => {
    const idx = hookCursor++;
    if (!(idx in hookStates)) {
      hookStates[idx] = { current: initial };
    }
    return hookStates[idx];
  };
  const useMemoMock = (factory: () => unknown) => {
    hookCursor++;
    return factory();
  };
  const useCallbackMock = (fn: unknown) => {
    hookCursor++;
    return fn;
  };
  const useEffectMock = (cb: () => unknown, deps?: unknown[]) => {
    hookCursor++;
    hookEffects.push({ cb, deps });
  };
  const createContextMock = (defaultVal: unknown) => ({
    Provider: ({ value }: { value: Record<string, any> }) => {
      latestAuthCtx = value;
      return null;
    },
    _defaultValue: defaultVal,
  });
  const useContextMock = () => latestAuthCtx;

  return {
    ...actual,
    default: {
      ...(actual as unknown as { default?: Record<string, unknown> }).default,
      useState: useStateMock,
      useRef: useRefMock,
      useMemo: useMemoMock,
      useCallback: useCallbackMock,
      useEffect: useEffectMock,
      createContext: createContextMock,
      useContext: useContextMock,
    },
    createContext: createContextMock,
    useContext: useContextMock,
    useState: useStateMock,
    useRef: useRefMock,
    useMemo: useMemoMock,
    useCallback: useCallbackMock,
    useEffect: useEffectMock,
  };
});

const mockResetClientFirestoreCache = vi.fn(async () => undefined);
const mockFirebaseSignOut = vi.fn(async (_auth?: unknown) => undefined);
let authStateListener: ((user: unknown) => unknown) | null = null;

vi.mock('firebase/auth', async () => {
  const actual = await vi.importActual<typeof import('firebase/auth')>('firebase/auth');
  return {
    ...actual,
    getRedirectResult: async () => null,
    onAuthStateChanged: (_auth: unknown, cb: (user: unknown) => unknown) => {
      authStateListener = cb;
      return () => undefined;
    },
    signOut: (auth: unknown) => mockFirebaseSignOut(auth),
  };
});

vi.mock('../../lib/firebase', async () => {
  const actual = await vi.importActual<typeof import('../../lib/firebase')>('../../lib/firebase');
  return {
    ...actual,
    getFirebaseAuthInstance: () => ({
      currentUser: { uid: 'uid-user-a' },
      authStateReady: async () => undefined,
    }),
    resetClientFirestoreCache: () => mockResetClientFirestoreCache(),
  };
});

import React from 'react';
import { AuthProvider } from '../AuthContext';

function renderAuthProvider() {
  hookCursor = 0;
  hookEffects.length = 0;
  const element = AuthProvider({ children: null }) as React.ReactElement<{ value: Record<string, any> }>;
  latestAuthCtx = element.props.value;
  return latestAuthCtx;
}

describe('Phase 7B.4 — AuthContext Session & Firestore IndexedDB Cache Hygiene', () => {
  beforeEach(() => {
    resetHooks();
    latestAuthCtx = {};
    authStateListener = null;
    vi.clearAllMocks();
  });

  it('flushes client Firestore IndexedDB cache on UID switch and explicit sign-out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            sessionState: 'authenticated',
            profile: {
              uid: 'uid-user-a',
              firstName: 'Ada',
              lastName: 'Lovelace',
              displayName: 'Ada Lovelace',
              avatarUrl: '',
              preferredLanguage: 'en',
              timezone: 'UTC',
              activeChurchId: 'church-a',
              onboardingStatus: 'completed',
            },
            memberships: [],
            workspaces: [{ id: 'church-a', name: 'Church A', shortName: 'A', overseerId: 'ldr-a', location: '', timezone: 'UTC', establishedYear: 2020, settings: {} }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    renderAuthProvider();
    for (const eff of hookEffects) eff.cb();
    await new Promise((r) => setTimeout(r, 15));
    expect(authStateListener).not.toBeNull();

    // Sign in User A
    await authStateListener!({
      uid: 'uid-user-a',
      emailVerified: true,
      getIdToken: async () => 'tok-a',
    });
    renderAuthProvider();
    expect(mockResetClientFirestoreCache).not.toHaveBeenCalled();

    // Direct account switch to User B must trigger cache reset before loading User B
    await authStateListener!({
      uid: 'uid-user-b',
      emailVerified: true,
      getIdToken: async () => 'tok-b',
    });
    expect(mockResetClientFirestoreCache).toHaveBeenCalledTimes(1);

    // Explicit sign-out must sign out and clear client Firestore cache
    const ctx = renderAuthProvider();
    await ctx.signOut();
    expect(mockFirebaseSignOut).toHaveBeenCalledTimes(1);
    expect(mockResetClientFirestoreCache).toHaveBeenCalledTimes(2);
    renderAuthProvider();
    expect(latestAuthCtx.status).toBe('unauthenticated');
    expect(latestAuthCtx.authorizedWorkspaces).toEqual([]);
  });
});
