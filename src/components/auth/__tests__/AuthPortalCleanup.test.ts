import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  INITIAL_ACTIVITY_FEED,
  INITIAL_ANNOUNCEMENTS,
  INITIAL_CALENDAR_EVENTS,
  INITIAL_GROUPS,
  INITIAL_LEADERS,
  INITIAL_MEETINGS,
  INITIAL_MONTHLY_PLANS,
  INITIAL_NOTIFICATIONS,
  INITIAL_SERVICES,
  INITIAL_TASKS,
} from '../../../repositories/mockData';

vi.mock('../../../state/AuthContext', () => ({
  useAuth: () => ({
    status: 'unauthenticated',
    firebaseUser: null,
    userAccount: null,
    privateProfile: null,
    memberships: [],
    activeChurch: null,
    activeMembership: null,
    activeChurchSettings: null,
    sessionError: null,
    isBusy: false,
    signInWithEmail: vi.fn(),
    registerWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    resendVerificationEmail: vi.fn(),
    checkEmailVerification: vi.fn(),
    sendPasswordReset: vi.fn(),
    signOut: vi.fn(),
    refreshSession: vi.fn(),
    switchActiveChurch: vi.fn(),
    clearSessionError: vi.fn(),
  }),
}));

import { AuthPortal } from '../AuthPortal';

describe('Public Auth Interface Cleanup & Zero Dummy Data Compliance', () => {
  it('renders approved welcome copy and legal links without technical or vendor jargon', () => {
    const html = renderToStaticMarkup(React.createElement(AuthPortal));

    expect(html).toContain('ShepherdDesk');
    expect(html).toContain('Leadership. Coordination. Ministry.');
    expect(html).toContain('Organize your church. Coordinate your ministry.');
    expect(html).toContain(
      'ShepherdDesk helps church leaders manage services, coordinate ministry teams, assign responsibilities and keep church activities organized.'
    );
    expect(html).toContain('Privacy Policy');
    expect(html).toContain('Terms of Service');

    expect(html).not.toContain('Tenant-Isolated Workspaces');
    expect(html).not.toContain('Verified Onboarding &amp; Accountability');
    expect(html).not.toContain('Verified Onboarding & Accountability');
    expect(html).not.toMatch(/Firebase|Firestore|\batomic\b/i);
  });

  it('ships zero seeded personnel, service plans, tasks, groups, or activity records', () => {
    expect(INITIAL_LEADERS).toEqual([]);
    expect(INITIAL_GROUPS).toEqual([]);
    expect(INITIAL_MONTHLY_PLANS).toEqual([]);
    expect(INITIAL_SERVICES).toEqual([]);
    expect(INITIAL_CALENDAR_EVENTS).toEqual([]);
    expect(INITIAL_TASKS).toEqual([]);
    expect(INITIAL_NOTIFICATIONS).toEqual([]);
    expect(INITIAL_ANNOUNCEMENTS).toEqual([]);
    expect(INITIAL_MEETINGS).toEqual([]);
    expect(INITIAL_ACTIVITY_FEED).toEqual([]);
  });
});
