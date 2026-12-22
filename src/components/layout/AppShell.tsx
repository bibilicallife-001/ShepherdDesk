import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Calendar,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  ClipboardList,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Search,
  Settings,
  Sun,
  Users,
  UsersRound,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../../state/AuthContext';
import { useShepherdDesk } from '../../state/ShepherdDeskContext';
import { AppRoute } from '../../types/domain';
import { ShepherdDeskLogo } from '../brand/ShepherdDeskLogo';
import { Avatar } from '../ui/Avatar';
import { Modal } from '../ui/Modal';
import { OfflineIndicator } from '../ui/OfflineIndicator';
import { PWAInstallButton } from '../ui/PWAInstallButton';
import { ToastContainer } from '../ui/ToastContainer';
import { NotificationDropdown } from './NotificationDropdown';

interface NavItemConfig {
  route: AppRoute;
  label: string;
  icon: React.FC<{ className?: string }>;
  section: 'Operations' | 'Ministry & Coordination' | 'Governance';
}

const NAV_ITEMS: NavItemConfig[] = [
  { route: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, section: 'Operations' },
  { route: 'monthly-planning', label: 'Monthly Planner', icon: CalendarClock, section: 'Operations' },
  { route: 'monthly-workspace', label: 'Monthly Leader Desk', icon: Briefcase, section: 'Operations' },
  { route: 'services', label: 'Weekly Services', icon: ClipboardList, section: 'Operations' },
  { route: 'tasks', label: 'Tasks & Duties', icon: CheckSquare, section: 'Ministry & Coordination' },
  { route: 'calendar', label: 'Church Calendar', icon: Calendar, section: 'Ministry & Coordination' },
  { route: 'groups', label: 'Groups & Ministries', icon: UsersRound, section: 'Ministry & Coordination' },
  { route: 'leadership', label: 'Leadership', icon: Users, section: 'Ministry & Coordination' },
  { route: 'announcements', label: 'Announcements', icon: Megaphone, section: 'Governance' },
  { route: 'meetings', label: 'Meetings', icon: Video, section: 'Governance' },
  { route: 'reports', label: 'Operational Reports', icon: BarChart3, section: 'Governance' },
  { route: 'notifications', label: 'Notifications', icon: Bell, section: 'Governance' },
  { route: 'settings', label: 'Settings', icon: Settings, section: 'Governance' },
];

const ROUTE_TITLES: Record<AppRoute, string> = {
  dashboard: 'Executive Overview',
  leadership: 'Leadership & Hierarchy',
  'monthly-planning': 'Monthly Service Planner',
  'monthly-workspace': 'Monthly Leader Workspace',
  services: 'Weekly Service Management',
  groups: 'Church Groups & Ministries',
  calendar: 'Calendar & Events',
  tasks: 'Task & Duty Management',
  notifications: 'Notification Centre',
  announcements: 'Announcements',
  meetings: 'Meetings & Action Items',
  reports: 'Operational Reports',
  settings: 'Workspace Settings',
};

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile, firebaseUser, signOut } = useAuth();
  const {
    activeRoute,
    navigate,
    theme,
    toggleTheme,
    effectivePermanentPosition,
    capabilities,
    currentDemoLeader,
    isGuestUser,
    workspaces,
    activeChurch,
    switchChurch,
    leaders,
    groups,
    services,
    tasks,
    calendarEvents,
    announcements,
    meetings,
    notifications,
    isLoadingWorkspaceData,
    workspaceDataError,
    clearWorkspaceDataError,
  } = useShepherdDesk();

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setMobileDrawerOpen(false);
    setSearchOpen(false);
    setSearchQuery('');
  }, [activeChurch.id]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => capabilities.visibleNavRoutes.includes(item.route)),
    [capabilities.visibleNavRoutes]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{
      id: string;
      category: string;
      title: string;
      subtitle: string;
      route: AppRoute;
      recordId?: string;
    }> = [];

    leaders.forEach((l) => {
      if (
        (l.fullName || '').toLowerCase().includes(q) ||
        String(l.permanentPosition || '').toLowerCase().includes(q) ||
        (l.customPositionTitle || '').toLowerCase().includes(q)
      ) {
        results.push({
          id: `sr-${l.id}`,
          category: 'Leader',
          title: l.fullName,
          subtitle: l.customPositionTitle || l.permanentPosition,
          route: 'leadership',
          recordId: l.id,
        });
      }
    });

    groups.forEach((g) => {
      if ((g.name || '').toLowerCase().includes(q) || (g.category || '').toLowerCase().includes(q)) {
        results.push({
          id: `sr-${g.id}`,
          category: 'Group',
          title: g.name,
          subtitle: g.category,
          route: 'groups',
          recordId: g.id,
        });
      }
    });

    services.forEach((s) => {
      if ((s.title || '').toLowerCase().includes(q) || (s.venue || '').toLowerCase().includes(q)) {
        results.push({
          id: `sr-${s.id}`,
          category: 'Service',
          title: s.title,
          subtitle: `${s.date} · ${s.startTime}`,
          route: 'services',
          recordId: s.id,
        });
      }
    });

    tasks.forEach((t) => {
      if ((t.title || '').toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q)) {
        results.push({
          id: `sr-${t.id}`,
          category: 'Task',
          title: t.title,
          subtitle: `${t.status} · Due ${t.deadline}`,
          route: 'tasks',
          recordId: t.id,
        });
      }
    });

    calendarEvents.forEach((e) => {
      if ((e.title || '').toLowerCase().includes(q) || String(e.type || '').toLowerCase().includes(q)) {
        results.push({
          id: `sr-${e.id}`,
          category: 'Event',
          title: e.title,
          subtitle: `${e.type} · ${e.date}`,
          route: 'calendar',
          recordId: e.id,
        });
      }
    });

    announcements.forEach((a) => {
      if ((a.title || '').toLowerCase().includes(q)) {
        results.push({
          id: `sr-${a.id}`,
          category: 'Announcement',
          title: a.title,
          subtitle: a.audience,
          route: 'announcements',
          recordId: a.id,
        });
      }
    });

    meetings.forEach((m) => {
      if ((m.title || '').toLowerCase().includes(q)) {
        results.push({
          id: `sr-${m.id}`,
          category: 'Meeting',
          title: m.title,
          subtitle: `${m.date} · ${m.venue}`,
          route: 'meetings',
          recordId: m.id,
        });
      }
    });

    return results.slice(0, 12);
  }, [searchQuery, leaders, groups, services, tasks, calendarEvents, announcements, meetings]);

  const handleNavClick = (route: AppRoute) => {
    navigate(route);
    setMobileDrawerOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-white dark:bg-[#181C23] text-[#111318] dark:text-[#FFFFFF] select-none">
      {/* Brand Lockup */}
      <div className="px-5 pt-5 pb-4 border-b border-[#E2E5E8] dark:border-[#2A303C]">
        <ShepherdDeskLogo variant="full" showTagline />
      </div>

      {/* Multi-Church Workspace Selector */}
      <div className="px-4 py-3 border-b border-[#E2E5E8] dark:border-[#2A303C]">
        <div className="flex items-center justify-between mb-1.5">
          <label
            htmlFor="church-workspace-select"
            className="flex items-center gap-1.5 text-[11px] font-semibold text-[#68727D] dark:text-[#9BA3AE]"
          >
            <Building2 className="w-3.5 h-3.5 text-[#075B78] dark:text-[#4BA7C5]" />
            Authorized Workspace
          </label>
        </div>
        <div className="relative">
          <select
            id="church-workspace-select"
            value={activeChurch.id}
            onChange={(e) => switchChurch(e.target.value)}
            className="w-full appearance-none rounded-lg bg-[#F5F6F7] dark:bg-[#111318] hover:bg-[#EAF3F6] border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 pr-8 text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78] cursor-pointer"
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-4 h-4 text-[#68727D] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
        </div>
        {activeChurch.city && (
          <p className="mt-1.5 text-[11px] text-[#68727D] dark:text-[#9BA3AE] truncate">
            {activeChurch.city}
            {activeChurch.country ? `, ${activeChurch.country}` : ''}
          </p>
        )}
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Primary Sidebar Navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {(['Operations', 'Ministry & Coordination', 'Governance'] as const).map((section) => {
          const items = visibleNavItems.filter((i) => i.section === section);
          if (items.length === 0) return null;
          return (
            <div key={section}>
              <p className="px-3 mb-1.5 text-[11px] font-semibold tracking-tight text-[#68727D] dark:text-[#9BA3AE]">
                {section}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeRoute === item.route;
                  return (
                    <li key={item.route}>
                      <button
                        type="button"
                        onClick={() => handleNavClick(item.route)}
                        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 min-h-[40px] rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-[#075B78] text-white font-semibold shadow-xs border border-[#075B78]'
                            : 'text-[#111318] dark:text-[#E2E5E8] hover:bg-[#EAF3F6] dark:hover:bg-white/5 hover:text-[#075B78] dark:hover:text-white border border-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-[#D4AF37]' : 'text-[#68727D] dark:text-[#9BA3AE]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.route === 'notifications' && unreadCount > 0 && (
                          <span
                            className={`text-[11px] font-bold tabular-nums ${
                              isActive ? 'text-[#F3E6B5]' : 'text-[#075B78] dark:text-[#4BA7C5]'
                            }`}
                          >
                            {unreadCount}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Authenticated Account & Authoritative Role */}
      <div className="p-4 border-t border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318]/75 space-y-3">
        <div className="flex items-center gap-2.5">
          <Avatar
            name={profile?.displayName || currentDemoLeader?.fullName || firebaseUser?.email || 'Leader'}
            src={profile?.avatarUrl || currentDemoLeader?.avatarUrl}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
              {profile?.displayName || currentDemoLeader?.fullName || firebaseUser?.email}
            </p>
            <p className="text-[11px] font-semibold text-[#075B78] dark:text-[#E5C158] truncate">
              {effectivePermanentPosition}
            </p>
          </div>
        </div>
        <div className="lg:hidden">
          <PWAInstallButton variant="compact" />
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-1.5 text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-white/10 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5 text-[#68727D]" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F5F6F7] text-[#111318] dark:bg-[#111318] dark:text-[#FFFFFF]">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block print:hidden w-[264px] shrink-0 sticky top-0 h-screen border-r border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23]">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden print:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile Navigation"
        >
          <div
            className="fixed inset-0 bg-[#111318]/45 backdrop-blur-[2px]"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative w-[280px] max-w-[84vw] h-full z-10 shadow-xl border-r border-[#E2E5E8] dark:border-[#2A303C]">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-3 z-20 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#68727D] hover:bg-[#EAF3F6] hover:text-[#075B78]"
            >
              <X className="w-5 h-5" />
            </button>
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="print:hidden sticky top-0 z-30 h-14 sm:h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 bg-white/95 dark:bg-[#181C23]/95 backdrop-blur-md border-b border-[#E2E5E8] dark:border-[#2A303C]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[44px] min-w-[44px] -ml-1.5 flex items-center justify-center rounded-lg text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-white/10"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[#68727D] dark:text-[#9BA3AE]">
                <span className="truncate font-medium">{activeChurch.shortName}</span>
                <span aria-hidden="true">/</span>
                <span className="truncate font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                  {ROUTE_TITLES[activeRoute]}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 min-h-[40px] px-3 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] text-xs font-medium text-[#68727D] dark:text-[#9BA3AE] hover:border-[#075B78] hover:text-[#075B78] dark:hover:text-white transition-colors whitespace-nowrap"
            >
              <Search className="w-4 h-4" />
              <span className="hidden sm:inline">Search workspace</span>
            </button>

            <div className="hidden sm:block">
              <PWAInstallButton variant="compact" />
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-white/10 transition-colors"
            >
              {theme === 'light' ? (
                <Moon className="w-[18px] h-[18px]" />
              ) : (
                <Sun className="w-[18px] h-[18px] text-[#D4AF37]" />
              )}
            </button>

            <NotificationDropdown />
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10 max-w-[1400px] w-full mx-auto">
          {workspaceDataError && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-[#C74343]/30 bg-[#C74343]/10 px-4 py-3 text-xs text-[#C74343] flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{workspaceDataError}</span>
              </div>
              <button
                type="button"
                onClick={clearWorkspaceDataError}
                aria-label="Dismiss notice"
                className="p-1 rounded hover:bg-[#C74343]/15 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {isLoadingWorkspaceData && (
            <div className="mb-4 rounded-xl border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-4 py-2.5 text-xs text-[#68727D] dark:text-[#9BA3AE] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#075B78] dark:text-[#4BA7C5]" />
              <span>Loading workspace records...</span>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Mobile Compact Bottom Tab Bar */}
      <nav
        aria-label="Mobile Quick Navigation"
        className="lg:hidden print:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#181C23]/95 backdrop-blur-md border-t border-[#E2E5E8] dark:border-[#2A303C] pb-safe"
      >
        <div className="grid grid-cols-5 h-14 items-center">
          {(isGuestUser
            ? ([
                { route: 'dashboard', label: 'Home', icon: LayoutDashboard },
                { route: 'services', label: 'Services', icon: ClipboardList },
                { route: 'calendar', label: 'Calendar', icon: Calendar },
                { route: 'tasks', label: 'Tasks', icon: CheckSquare },
              ] as const)
            : ([
                { route: 'dashboard', label: 'Home', icon: LayoutDashboard },
                { route: 'monthly-planning', label: 'Plan', icon: CalendarClock },
                { route: 'calendar', label: 'Calendar', icon: Calendar },
                { route: 'tasks', label: 'Tasks', icon: CheckSquare },
              ] as const)
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeRoute === tab.route;
            return (
              <button
                key={tab.route}
                type="button"
                onClick={() => handleNavClick(tab.route)}
                className={`flex flex-col items-center justify-center h-full min-h-[44px] text-[10px] font-medium transition-colors ${
                  active
                    ? 'text-[#075B78] dark:text-[#4BA7C5] font-semibold'
                    : 'text-[#68727D] dark:text-[#9BA3AE]'
                }`}
              >
                <Icon className="w-[18px] h-[18px] mb-0.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            className="flex flex-col items-center justify-center h-full min-h-[44px] text-[10px] font-medium text-[#68727D] dark:text-[#9BA3AE]"
          >
            <Menu className="w-[18px] h-[18px] mb-0.5" />
            <span>Menu</span>
          </button>
        </div>
      </nav>

      {/* Global Search Modal */}
      <Modal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title={`Search ${activeChurch.name}`}
        subtitle={
          isGuestUser
            ? 'Find your assigned weekly services, duties, calendar entries, and notices'
            : 'Find leaders, weekly services, ministry groups, tasks, calendar events, and meetings'
        }
        size="md"
      >
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-[#68727D] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isGuestUser
                  ? 'Type an assigned service, task, or event...'
                  : 'Type a leader name, service, group, or task...'
              }
              className="w-full rounded-xl border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] pl-10 pr-4 py-2.5 text-sm text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]"
            />
          </div>

          {searchQuery.trim() === '' ? (
            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] py-4 text-center">
              Start typing to search across all records created in this church workspace.
            </p>
          ) : searchResults.length === 0 ? (
            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] py-4 text-center">
              No records matched &quot;{searchQuery}&quot;.
            </p>
          ) : (
            <ul className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C] max-h-[340px] overflow-y-auto">
              {searchResults.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      setSearchQuery('');
                      navigate(r.route, r.recordId);
                    }}
                    className="w-full text-left py-2.5 px-2 rounded-lg hover:bg-[#EAF3F6] dark:hover:bg-white/5 flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111318] dark:text-[#FFFFFF] truncate">
                        {r.title}
                      </p>
                      <p className="text-xs text-[#68727D] dark:text-[#9BA3AE] truncate">
                        {r.subtitle}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] shrink-0">
                      {r.category}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>

      <ToastContainer />
      <OfflineIndicator />
    </div>
  );
};
