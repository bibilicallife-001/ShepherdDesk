import React, { useEffect } from 'react';
import { AlertCircle, Loader2, LogOut, RefreshCw } from 'lucide-react';
import { AuthPortal } from './components/auth/AuthPortal';
import { OnboardingWizard } from './components/auth/OnboardingWizard';
import { ShepherdDeskLogo } from './components/brand/ShepherdDeskLogo';
import { AppShell } from './components/layout/AppShell';
import { testFirebaseConnection } from './lib/firebase';
import { AnnouncementsPage } from './pages/AnnouncementsPage';
import { CalendarPage } from './pages/CalendarPage';
import { DashboardPage } from './pages/DashboardPage';
import { GroupsPage } from './pages/GroupsPage';
import { LeadershipPage } from './pages/LeadershipPage';
import { MeetingsPage } from './pages/MeetingsPage';
import { MonthlyLeaderWorkspacePage } from './pages/MonthlyLeaderWorkspacePage';
import { MonthlyPlanningPage } from './pages/MonthlyPlanningPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ReportsPage } from './pages/ReportsPage';
import { ServicesPage } from './pages/ServicesPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import { AuthProvider, useAuth } from './state/AuthContext';
import { ShepherdDeskProvider, useShepherdDesk } from './state/ShepherdDeskContext';

const ActiveRouteView: React.FC = () => {
  const { activeRoute } = useShepherdDesk();

  switch (activeRoute) {
    case 'dashboard':
      return <DashboardPage />;
    case 'leadership':
      return <LeadershipPage />;
    case 'monthly-planning':
      return <MonthlyPlanningPage />;
    case 'monthly-workspace':
      return <MonthlyLeaderWorkspacePage />;
    case 'services':
      return <ServicesPage />;
    case 'groups':
      return <GroupsPage />;
    case 'calendar':
      return <CalendarPage />;
    case 'tasks':
      return <TasksPage />;
    case 'notifications':
      return <NotificationsPage />;
    case 'announcements':
      return <AnnouncementsPage />;
    case 'meetings':
      return <MeetingsPage />;
    case 'reports':
      return <ReportsPage />;
    case 'settings':
      return <SettingsPage />;
    default:
      return <DashboardPage />;
  }
};

const ShepherdDeskGate: React.FC = () => {
  const {
    status,
    authorizedWorkspaces,
    memberships,
    profile,
    firebaseUser,
    sessionError,
    sessionDiagnostics,
    isBusy,
    refreshSession,
    signOut,
  } = useAuth();

  if (status === 'initializing') {
    return (
      <div className="min-h-screen bg-[#F5F8FC] dark:bg-[#0F172A] text-[#26364A] dark:text-[#F1F5F9] flex flex-col items-center justify-center p-6 gap-4">
        <ShepherdDeskLogo variant="full" showTagline />
        <div className="flex items-center gap-2 text-sm text-[#64748B] dark:text-[#94A3B8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#245BDB]" />
          <span>Verifying session and workspace access...</span>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated' || status === 'email-unverified') {
    return <AuthPortal />;
  }

  if (status === 'session-recovery') {
    return (
      <div className="min-h-screen bg-[#F5F8FC] dark:bg-[#0F172A] text-[#26364A] dark:text-[#F1F5F9] flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex justify-center">
            <ShepherdDeskLogo variant="compact" />
          </div>

          <div className="rounded-xl border border-[#E9A23B]/40 bg-[#E9A23B]/10 p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#E9A23B] shrink-0 mt-0.5" />
            <div className="space-y-1.5 min-w-0">
              <h1 className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Account Session Recovery
              </h1>
              <p className="text-xs text-[#64748B] dark:text-[#CBD5E1] leading-relaxed">
                {sessionError ||
                  'We could not verify active workspace access for your account right now. Re-check your account or sign out and sign back in.'}
              </p>
            </div>
          </div>

          {sessionDiagnostics && (
            <div className="rounded-xl border border-[#DCE6F5] dark:border-[#27354D] bg-[#F5F8FC] dark:bg-[#0F172A] p-3.5 space-y-1.5 text-[11px] text-[#475569] dark:text-[#CBD5E1]">
              <p className="font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                Diagnostic Details
              </p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                <dt className="text-[#64748B] dark:text-[#94A3B8]">Backend Code</dt>
                <dd className="font-mono font-semibold truncate">{sessionDiagnostics.code}</dd>
                <dt className="text-[#64748B] dark:text-[#94A3B8]">HTTP Status</dt>
                <dd className="font-mono tabular-nums">{sessionDiagnostics.httpStatus}</dd>
                <dt className="text-[#64748B] dark:text-[#94A3B8]">Denial Source</dt>
                <dd className="font-mono truncate">{sessionDiagnostics.denialCategory}</dd>
                <dt className="text-[#64748B] dark:text-[#94A3B8]">Lookup Mode</dt>
                <dd className="font-mono truncate">
                  {sessionDiagnostics.authSource}
                  {sessionDiagnostics.adminIamDenied ? ' (admin-iam-denied)' : ''}
                </dd>
                {sessionDiagnostics.firestoreOperation && (
                  <>
                    <dt className="text-[#64748B] dark:text-[#94A3B8]">Operation</dt>
                    <dd className="font-mono">{sessionDiagnostics.firestoreOperation}</dd>
                  </>
                )}
                {sessionDiagnostics.firestorePathPattern && (
                  <>
                    <dt className="text-[#64748B] dark:text-[#94A3B8]">Path Pattern</dt>
                    <dd className="font-mono break-all col-span-1">
                      {sessionDiagnostics.firestorePathPattern}
                    </dd>
                  </>
                )}
                {sessionDiagnostics.runQueryAttempted && (
                  <>
                    <dt className="text-[#64748B] dark:text-[#94A3B8]">:runQuery</dt>
                    <dd className="font-mono tabular-nums">
                      HTTP {sessionDiagnostics.runQueryStatus ?? 'n/a'}
                    </dd>
                  </>
                )}
                {sessionDiagnostics.directMembershipFallbackAttempted && (
                  <>
                    <dt className="text-[#64748B] dark:text-[#94A3B8]">Direct Fallback</dt>
                    <dd className="font-mono tabular-nums">
                      HTTP {sessionDiagnostics.directMembershipFallbackStatus ?? 'n/a'}
                    </dd>
                  </>
                )}
                <dt className="text-[#64748B] dark:text-[#94A3B8]">Project / DB</dt>
                <dd className="font-mono truncate">
                  {sessionDiagnostics.projectId} / {sessionDiagnostics.databaseId}
                </dd>
              </dl>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void refreshSession()}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#245BDB] hover:bg-[#1D4BB8] px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
              <span>{isBusy ? 'Checking Account...' : 'Re-check Account'}</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void signOut()}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-4 py-2 text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9] hover:bg-[#EAF2FF] dark:hover:bg-white/5 transition-colors disabled:opacity-60"
            >
              <LogOut className="w-3.5 h-3.5 text-[#64748B]" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'onboarding-required') {
    return <OnboardingWizard />;
  }

  return (
    <ShepherdDeskProvider
      authorizedWorkspaces={authorizedWorkspaces}
      memberships={memberships}
      userProfile={profile}
      actorUid={firebaseUser?.uid}
    >
      <AppShell>
        <ActiveRouteView />
      </AppShell>
    </ShepherdDeskProvider>
  );
};

export default function App() {
  useEffect(() => {
    void testFirebaseConnection().then((result) => {
      if (!result.connected) {
        if (result.status === 'offline') {
          console.warn('Firebase preflight connection notice:', result.message);
        } else {
          console.error('Firebase preflight connection check failed:', result.status, result.message);
        }
      }
    });
  }, []);

  return (
    <AuthProvider>
      <ShepherdDeskGate />
    </AuthProvider>
  );
}
