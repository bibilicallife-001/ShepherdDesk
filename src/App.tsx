import React, { useEffect } from 'react';
import { Loader2 } from 'lucide-react';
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
  const { status, authorizedWorkspaces, memberships, profile, firebaseUser } = useAuth();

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
