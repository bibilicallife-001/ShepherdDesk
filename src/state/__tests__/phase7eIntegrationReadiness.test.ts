import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ErrorBoundary } from '../../components/ui/ErrorBoundary';
import { DemoRole } from '../../types/domain';
import {
  chunkItems,
  restoreUpdatedItems,
  rollbackIdsBySnapshot,
} from '../../utils/optimisticRollback';
import { getRoleCapabilities } from '../../utils/permissions';
import { buildOperationalReportCsv } from '../../utils/reportExport';

function readSource(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Phase 7E — Application-Wide Integration & Release Readiness', () => {
  describe('ErrorBoundary error sanitization', () => {
    it('masks sensitive technical error messages mentioning firebase, firestore, token, or iam', () => {
      const sensitive = [
        new Error('Firebase Auth ID token expired for uid=abc'),
        new Error('Cloud Firestore permission denied on users/123'),
        new Error('IAM 7 PERMISSION_DENIED on service account'),
        new Error('Missing bearer token header'),
      ];

      for (const err of sensitive) {
        const state = ErrorBoundary.getDerivedStateFromError(err);
        expect(state.hasError).toBe(true);
        expect(state.errorMessage).toBe(
          'An unexpected interface error occurred while displaying this view.'
        );
      }
    });

    it('preserves short safe user-facing messages and falls back on empty or overly long messages', () => {
      const safe = ErrorBoundary.getDerivedStateFromError(
        new Error('Unable to render monthly chart.')
      );
      expect(safe.errorMessage).toBe('Unable to render monthly chart.');

      const empty = ErrorBoundary.getDerivedStateFromError(new Error('   '));
      expect(empty.errorMessage).toBe(
        'An unexpected interface error occurred while displaying this view.'
      );

      const overlyLong = ErrorBoundary.getDerivedStateFromError(new Error('a'.repeat(181)));
      expect(overlyLong.errorMessage).toBe(
        'An unexpected interface error occurred while displaying this view.'
      );
    });
  });

  describe('Surgical multi-record rollback and notification batching', () => {
    it('restoreUpdatedItems reverts only targeted records while keeping concurrent updates intact', () => {
      const originalA = { id: 'a', name: 'Old A' };
      const originalB = { id: 'b', name: 'Old B' };
      const current = [
        { id: 'a', name: 'Optimistic A' },
        { id: 'b', name: 'Optimistic B' },
        { id: 'c', name: 'Concurrent C' },
        { id: 'd', name: 'New D' },
      ];

      const restored = restoreUpdatedItems(current, [originalA, originalB]);
      expect(restored).toEqual([
        { id: 'a', name: 'Old A' },
        { id: 'b', name: 'Old B' },
        { id: 'c', name: 'Concurrent C' },
        { id: 'd', name: 'New D' },
      ]);
    });

    it('chunkItems splits 230 notification IDs into 100, 100, and 30 batches', () => {
      const ids = Array.from({ length: 230 }, (_, i) => `ntf-${i + 1}`);
      const chunks = chunkItems(ids, 100);
      expect(chunks.map((c) => c.length)).toEqual([100, 100, 30]);
      expect(chunks.flat()).toEqual(ids);
    });

    it('rollbackIdsBySnapshot reverts only the failed chunk while preserving successful chunks and concurrent items', () => {
      const allUnread = Array.from({ length: 230 }, (_, i) => ({
        id: `ntf-${i + 1}`,
        isRead: false,
        status: 'Unread' as const,
      }));
      const prevById = new Map(allUnread.map((n) => [n.id, n]));
      const chunks = chunkItems(
        allUnread.map((n) => n.id),
        100
      );

      // Optimistically mark all 230 read plus a concurrent incoming notification
      const optimisticState = [
        ...allUnread.map((n) => ({ ...n, isRead: true, status: 'Read' as const })),
        { id: 'ntf-concurrent', isRead: false, status: 'Unread' as const },
      ];

      // Simulate chunk 2 (index 1, 100 items) failing while chunks 1 and 3 succeed
      const afterRollback = rollbackIdsBySnapshot(optimisticState, prevById, chunks[1]);

      const readCount = afterRollback.filter((n) => n.isRead).length;
      const unreadCount = afterRollback.filter((n) => !n.isRead).length;
      expect(readCount).toBe(130); // chunks 1 (100) + 3 (30) stay read
      expect(unreadCount).toBe(101); // failed chunk 2 (100) + concurrent incoming (1)
      expect(afterRollback.find((n) => n.id === 'ntf-1')?.isRead).toBe(true);
      expect(afterRollback.find((n) => n.id === 'ntf-101')?.isRead).toBe(false);
      expect(afterRollback.find((n) => n.id === 'ntf-201')?.isRead).toBe(true);
      expect(afterRollback.find((n) => n.id === 'ntf-concurrent')?.isRead).toBe(false);
    });
  });

  describe('ShepherdDeskContext hardening invariants', () => {
    const contextSrc = readSource('src/state/ShepherdDeskContext.tsx');

    it('contains zero whole-array prev*Snapshot or prevWorkspaces rollbacks', () => {
      expect(contextSrc).not.toMatch(/prev[A-Z][A-Za-z]*Snapshot/);
      expect(contextSrc).not.toMatch(/\bprevWorkspaces\b/);
    });

    it('removes unused local-only createWorkspace and demoRole actor fallback', () => {
      expect(contextSrc).not.toContain('createWorkspace');
      expect(contextSrc).not.toContain('createBlankWorkspace');
      expect(contextSrc).not.toMatch(/actorDisplayName\s*=\s*[\s\S]{0,120}\|\|\s*demoRole/);
    });

    it('uses ChurchSettings field names serviceCategories and groupCategories for sanitization', () => {
      expect(contextSrc).toContain('sanitizedGovernance.serviceCategories');
      expect(contextSrc).toContain('sanitizedGovernance.groupCategories');
      expect(contextSrc).not.toContain('defaultServiceCategories');
      expect(contextSrc).not.toContain('defaultGroupCategories');
    });

    it('handles PWA update-available events and chunks notification mark-all-read calls', () => {
      expect(contextSrc).toContain('shepherddesk:pwa-update-available');
      expect(contextSrc).toContain('chunkItems(unreadIds, 100)');
      expect(contextSrc).toContain('rollbackIdsBySnapshot(prev, previousById, failedIds)');
    });
  });

  describe('Multi-tenant workspace switch reset coverage', () => {
    const filesRequiringWorkspaceReset = [
      'src/components/layout/AppShell.tsx',
      'src/components/layout/NotificationDropdown.tsx',
      'src/components/leadership/JoinRequestsPanel.tsx',
      'src/pages/DashboardPage.tsx',
      'src/pages/LeadershipPage.tsx',
      'src/pages/GroupsPage.tsx',
      'src/pages/ServicesPage.tsx',
      'src/pages/MonthlyPlanningPage.tsx',
      'src/pages/MonthlyLeaderWorkspacePage.tsx',
      'src/pages/CalendarPage.tsx',
      'src/pages/MeetingsPage.tsx',
      'src/pages/AnnouncementsPage.tsx',
      'src/pages/NotificationsPage.tsx',
      'src/pages/TasksPage.tsx',
      'src/pages/ReportsPage.tsx',
      'src/pages/SettingsPage.tsx',
    ];

    it('resets local UI/modal/draft state on activeChurch.id across layout, panels, and all pages', () => {
      for (const file of filesRequiringWorkspaceReset) {
        const src = readSource(file);
        expect(src, `${file} should depend on activeChurch.id in an effect`).toMatch(
          /useEffect\([\s\S]*?\[[^\]]*activeChurch\.id[^\]]*\]\)/
        );
      }
    });
  });

  describe('PWA install, update lifecycle, and error boundary wiring', () => {
    it('clears deferredPrompt before awaiting prompt()/userChoice in usePWAInstall', () => {
      const hookSrc = readSource('src/hooks/usePWAInstall.ts');
      const clearIdx = hookSrc.indexOf('setDeferredPrompt(null)');
      const promptIdx = hookSrc.indexOf('.prompt()');
      expect(clearIdx).toBeGreaterThan(-1);
      expect(promptIdx).toBeGreaterThan(-1);
      expect(clearIdx).toBeLessThan(promptIdx);
    });

    it('wires offline-ready, update-available, and register-error handlers in main.tsx', () => {
      const mainSrc = readSource('src/main.tsx');
      expect(mainSrc).toContain('onOfflineReady');
      expect(mainSrc).toContain('onNeedRefresh');
      expect(mainSrc).toContain('onRegisterError');
      expect(mainSrc).toContain('shepherddesk:pwa-update-available');
    });

    it('wraps root and active route outlet in ErrorBoundary in App.tsx', () => {
      const appSrc = readSource('src/App.tsx');
      expect(appSrc).toContain('scope="app"');
      expect(appSrc).toContain('scope="route"');
      expect(appSrc).toContain('resetKey={`${activeChurch.id}:${activeRoute}`}');
    });
  });

  describe('Empty-state reporting and role navigation boundaries', () => {
    it('exports a valid BOM-prefixed CSV even when all workspace collections are empty', () => {
      const csv = buildOperationalReportCsv({
        churchName: 'New Covenant Chapel',
        generatedAtIso: '2026-12-22T00:00:00.000Z',
        leadersCount: 0,
        groups: [],
        monthlyPlans: [],
        services: [],
        tasks: [],
        calendarEventsCount: 0,
        meetingsCount: 0,
        savedSnapshots: [],
      });
      expect(csv.startsWith('\uFEFFSection,Name / Metric,Category / Period')).toBe(true);
      expect(csv).toContain('Summary,Church Workspace,2026-12-22,New Covenant Chapel');
      expect(csv).toContain('0% checklist ready');
      expect(csv).toContain('0 completed');
    });

    it('enforces role-tier navigation visibility between Overseer, Team Member, and Guest Leader', () => {
      const overseer = getRoleCapabilities(DemoRole.ChurchOverseer);
      const member = getRoleCapabilities(DemoRole.TeamMember);
      const guest = getRoleCapabilities(DemoRole.GuestLeader);

      expect(overseer.visibleNavRoutes).toContain('leadership');
      expect(overseer.visibleNavRoutes).toContain('reports');
      expect(overseer.visibleNavRoutes).toContain('settings');

      expect(member.visibleNavRoutes).not.toContain('reports');

      expect(guest.visibleNavRoutes).not.toContain('leadership');
      expect(guest.visibleNavRoutes).not.toContain('reports');
      expect(guest.visibleNavRoutes).not.toContain('groups');
      expect(guest.visibleNavRoutes).not.toContain('monthly-planning');
      expect(guest.visibleNavRoutes).toContain('dashboard');
      expect(guest.visibleNavRoutes).toContain('services');
    });
  });
});
