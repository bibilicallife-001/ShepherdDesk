import React, { Suspense, useEffect } from 'react';
import { AlertCircle, Loader2, LogOut, RefreshCw } from 'lucide-react';
import { AuthPortal } from './components/auth/AuthPortal';
import { ShepherdDeskLogo } from './components/brand/ShepherdDeskLogo';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { testFirebaseConnection } from './lib/firebase';
import { AuthProvider, useAuth } from './state/AuthContext';
import { ShepherdDeskProvider, useShepherdDesk } from './state/ShepherdDeskContext';

const OnboardingWizard = React.lazy(() =>
  import('./components/auth/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard }))
);
const AnnouncementsPage = React.lazy(() =>
  import('./pages/AnnouncementsPage').then((m) => ({ default: m.AnnouncementsPage }))
);
const CalendarPage = React.lazy(() =>
  import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage }))
);
const DashboardPage = React.lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const GroupsPage = React.lazy(() =>
  import('./pages/GroupsPage').then((m) => ({ default: m.GroupsPage }))
);
const LeadershipPage = React.lazy(() =>
  import('./pages/LeadershipPage').then((m) => ({ default: m.LeadershipPage }))
);
const MeetingsPage = React.lazy(() =>
  import('./pages/MeetingsPage').then((m) => ({ default: m.MeetingsPage }))
);
const MonthlyLeaderWorkspacePage = React.lazy(() =>
  import('./pages/MonthlyLeaderWorkspacePage').then((m) => ({
    default: m.MonthlyLeaderWorkspacePage,
  }))
);
const MonthlyPlanningPage = React.lazy(() =>
  import('./pages/MonthlyPlanningPage').then((m) => ({ default: m.MonthlyPlanningPage }))
);
const NotificationsPage = React.lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage }))
);
const ReportsPage = React.lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const ServicesPage = React.lazy(() =>
  import('./pages/ServicesPage').then((m) => ({ default: m.ServicesPage }))
);
const SettingsPage = React.lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const TasksPage = React.lazy(() =>
  import('./pages/TasksPage').then((m) => ({ default: m.TasksPage }))
);

const LazyFallback: React.FC<{ fullScreen?: boolean }> = ({ fullScreen }) => (
  <div
    className={
      fullScreen
        ? 'min-h-screen bg-[#F5F6F7] dark:bg-[#111318] flex items-center justify-center p-6'
        : 'min-h-[260px] flex items-center justify-center p-6'
    }
  >
    <Loader2 className="w-5 h-5 animate-spin text-[#075B78] dark:text-[#4BA7C5]" />
  </div>
);

const ActiveRouteView: React.FC = () => {
  const { activeRoute, activeChurch, navigate } = useShepherdDesk();

  let view: React.ReactNode;
  switch (activeRoute) {
    case 'dashboard':
      view = <DashboardPage />;
      break;
    case 'leadership':
      view = <LeadershipPage />;
      break;
    case 'monthly-planning':
      view = <MonthlyPlanningPage />;
      break;
    case 'monthly-workspace':
      view = <MonthlyLeaderWorkspacePage />;
      break;
    case 'services':
      view = <ServicesPage />;
      break;
    case 'groups':
      view = <GroupsPage />;
      break;
    case 'calendar':
      view = <CalendarPage />;
      break;
    case 'tasks':
      view = <TasksPage />;
      break;
    case 'notifications':
      view = <NotificationsPage />;
      break;
    case 'announcements':
      view = <AnnouncementsPage />;
      break;
    case 'meetings':
      view = <MeetingsPage />;
      break;
    case 'reports':
      view = <ReportsPage />;
      break;
    case 'settings':
      view = <SettingsPage />;
      break;
    default:
      view = <DashboardPage />;
      break;
  }

  return (
    <ErrorBoundary
      scope="route"
      resetKey={`${activeChurch.id}:${activeRoute}`}
      onReturnHome={() => navigate('dashboard')}
    >
      <Suspense fallback={<LazyFallback />}>{view}</Suspense>
    </ErrorBoundary>
  );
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
      <div className="min-h-screen bg-[#F5F6F7] dark:bg-[#111318] text-[#111318] dark:text-[#FFFFFF] flex flex-col items-center justify-center p-6 gap-4">
        <ShepherdDeskLogo variant="full" showTagline />
        <div className="flex items-center gap-2 text-sm text-[#68727D] dark:text-[#9BA3AE]">
          <Loader2 className="w-4 h-4 animate-spin text-[#075B78] dark:text-[#4BA7C5]" />
          <span>Opening your church workspace...</span>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated' || status === 'email-unverified') {
    return <AuthPortal />;
  }

  if (status === 'session-recovery') {
    return (
      <div className="min-h-screen bg-[#F5F6F7] dark:bg-[#111318] text-[#111318] dark:text-[#FFFFFF] flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex justify-center">
            <ShepherdDeskLogo variant="compact" />
          </div>

          <div className="rounded-xl border border-[#D99521]/40 bg-[#F3E6B5]/35 dark:bg-[#D99521]/10 p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#D99521] shrink-0 mt-0.5" />
            <div className="space-y-1.5 min-w-0">
              <h1 className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                Account Session Recovery
              </h1>
              <p className="text-xs text-[#68727D] dark:text-[#CBD5E1] leading-relaxed">
                {sessionError ||
                  'We could not verify active workspace access for your account right now. Re-check your account or sign out and sign back in.'}
              </p>
            </div>
          </div>

          {sessionDiagnostics && (
            <details className="rounded-xl border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] px-3.5 py-2.5 text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
              <summary className="cursor-pointer font-semibold text-[#111318] dark:text-[#FFFFFF] select-none">
                Support Reference ({sessionDiagnostics.code})
              </summary>
              <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C]">
                <dt>Reference Code</dt>
                <dd className="font-mono font-semibold truncate text-[#111318] dark:text-[#FFFFFF]">
                  {sessionDiagnostics.code}
                </dd>
                <dt>Status</dt>
                <dd className="font-mono tabular-nums">{sessionDiagnostics.httpStatus}</dd>
                <dt>Category</dt>
                <dd className="font-mono truncate">{sessionDiagnostics.denialCategory}</dd>
              </dl>
            </details>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void refreshSession()}
              className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
              <span>{isBusy ? 'Checking Account...' : 'Re-check Account'}</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void signOut()}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-2 text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-white/5 transition-colors disabled:opacity-60"
            >
              <LogOut className="w-3.5 h-3.5 text-[#68727D]" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'onboarding-required') {
    return (
      <ErrorBoundary scope="app">
        <Suspense fallback={<LazyFallback fullScreen />}>
          <OnboardingWizard />
        </Suspense>
      </ErrorBoundary>
    );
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
    <ErrorBoundary scope="app">
      <AuthProvider>
        <ShepherdDeskGate />
      </AuthProvider>
    </ErrorBoundary>
  );
}
