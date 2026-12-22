import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { PermanentPosition, TaskPriority, TaskStatus } from '../../types/domain';
import { appendUniquePage, mergeUniqueById } from '../../utils/pagination';
import {
  buildCsvDocument,
  buildOperationalReportCsv,
  escapeCsvCell,
} from '../../utils/reportExport';
import {
  ALLOWED_JOIN_APPROVAL_POSITIONS,
  joinRequestDecisionSchema,
} from '../../utils/validation';

const ROOT = process.cwd();
const readSource = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('Phase 7D — Operational Completeness & Client Hardening', () => {
  describe('CSV export & spreadsheet formula-injection protection', () => {
    it('neutralizes leading formula triggers (=, +, -, @, tab, CR) and quotes RFC-4180 characters', () => {
      expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
      expect(escapeCsvCell('=HYPERLINK("https://evil.example", "click")')).toBe(
        '"\'=HYPERLINK(""https://evil.example"", ""click"")"'
      );
      expect(escapeCsvCell('+1+2')).toBe("'+1+2");
      expect(escapeCsvCell('-SUM(A1:A2)')).toBe("'-SUM(A1:A2)");
      expect(escapeCsvCell('@IMPORTXML("http://evil")')).toBe('"\'@IMPORTXML(""http://evil"")"');
      expect(escapeCsvCell('\tcmd')).toBe("'\tcmd");
      expect(escapeCsvCell('\rcmd')).toBe('"\'\rcmd"');
      expect(escapeCsvCell('Plain Ministry Group')).toBe('Plain Ministry Group');
      expect(escapeCsvCell('Choir, "Main" Sanctuary')).toBe('"Choir, ""Main"" Sanctuary"');
    });

    it('builds UTF-8 BOM operational CSV with neutralized group and snapshot titles', () => {
      const csv = buildOperationalReportCsv({
        churchName: '=HYPERLINK("https://evil.example")',
        generatedAtIso: '2026-12-21T10:00:00.000Z',
        leadersCount: 5,
        groups: [
          {
            id: 'grp-1',
            churchId: 'ch-1',
            name: '+Youth Ministry',
            category: 'Youth',
            description: '',
            leaderId: 'ldr-1',
            memberIds: ['ldr-1', 'ldr-2'],
            activities: [],
            meetingSchedule: '',
            createdAt: '2026-01-01',
          },
        ],
        monthlyPlans: [],
        services: [],
        tasks: [
          {
            id: 'task-1',
            churchId: 'ch-1',
            title: 'Prep sound check',
            description: '',
            assigningLeaderId: 'ldr-1',
            assigneeId: 'ldr-2',
            deadline: '2026-12-24',
            priority: TaskPriority.High,
            status: TaskStatus.Completed,
            notes: '',
            createdAt: '2026-12-20',
            history: [],
          },
        ],
        calendarEventsCount: 2,
        meetingsCount: 1,
        savedSnapshots: [
          {
            id: 'rpt-1',
            churchId: 'ch-1',
            title: '@Q4 Readiness',
            periodLabel: '2026-12',
            status: 'Generated',
            summaryMetrics: {
              totalLeaders: 5,
              activeGroups: 1,
              totalServices: 0,
              servicesWithWeeklyLead: 0,
              serviceReadinessPct: 0,
              totalTasks: 1,
              completedTasks: 1,
              overdueTasks: 0,
              ackPendingTasks: 0,
              upcomingEvents: 2,
              meetingsCount: 1,
            },
            createdAt: '2026-12-21T08:00:00.000Z',
            updatedAt: '2026-12-21T08:00:00.000Z',
            createdByUid: 'uid-1',
          },
        ],
      });

      expect(csv.startsWith('\uFEFFSection,Name / Metric,')).toBe(true);
      expect(csv).toContain('"\'=HYPERLINK(""https://evil.example"")"');
      expect(csv).toContain("'+Youth Ministry");
      expect(csv).toContain("'@Q4 Readiness");
      expect(buildCsvDocument(['A', 'B'], [[1, '=2+2']])).toBe("\uFEFFA,B\r\n1,'=2+2");
    });
  });

  describe('Pagination deduplication without duplicate or skipped records', () => {
    it('merges overlapping live and paged slices uniquely while preserving newest-first order', () => {
      const liveFirstPage = [
        { id: 'rec-5', label: 'newest' },
        { id: 'rec-4', label: 'four' },
        { id: 'rec-3', label: 'three' },
      ];
      const olderFetchedPage = [
        { id: 'rec-3', label: 'three-stale' },
        { id: 'rec-2', label: 'two' },
        { id: 'rec-1', label: 'one' },
      ];

      const merged = mergeUniqueById(liveFirstPage, olderFetchedPage);
      expect(merged.map((m) => m.id)).toEqual(['rec-5', 'rec-4', 'rec-3', 'rec-2', 'rec-1']);
      expect(merged.find((m) => m.id === 'rec-3')?.label).toBe('three');

      const appended = appendUniquePage(liveFirstPage, olderFetchedPage);
      expect(appended.addedCount).toBe(2);
      expect(appended.items.map((m) => m.id)).toEqual(['rec-5', 'rec-4', 'rec-3', 'rec-2', 'rec-1']);
    });
  });

  describe('Join-request role restriction guards', () => {
    it('strictly excludes Church Overseer from allowed join-request approval positions', () => {
      expect(ALLOWED_JOIN_APPROVAL_POSITIONS).not.toContain(PermanentPosition.ChurchOverseer);
      const attempt = joinRequestDecisionSchema.safeParse({
        churchId: 'church-alpha',
        requestUid: 'uid-applicant',
        decision: 'Approved',
        permanentPosition: PermanentPosition.ChurchOverseer,
      });
      expect(attempt.success).toBe(false);
    });
  });

  describe('Client fail-closed authority, task deletion, pagination, and role label hygiene', () => {
    it('removes silent success from callAuthorityEndpoint and wires deleteTask rollback', () => {
      const ctxSource = readSource('src/state/ShepherdDeskContext.tsx');
      expect(ctxSource).not.toContain('if (!persistenceEnabled || !actorUid) return { ok: true };');
      expect(ctxSource).toContain('const deleteTask = useCallback(');
      expect(ctxSource).toContain('/api/tasks/${encodeURIComponent(taskId)}/delete');
      expect(ctxSource).toContain('restoreDeletedItem(prev, currentTask, previousIndex)');
      expect(ctxSource).toContain('loadMoreAuditLogs');
      expect(ctxSource).toContain('loadMoreReports');
      expect(ctxSource).toContain('mergeUniqueById(');
    });

    it('exposes authorized deletion confirmation, CSV/print reporting, and Load More pagination in UI', () => {
      const tasksPage = readSource('src/pages/TasksPage.tsx');
      expect(tasksPage).toContain('ConfirmDialog');
      expect(tasksPage).toContain('deleteTask(target.id)');

      const reportsPage = readSource('src/pages/ReportsPage.tsx');
      expect(reportsPage).toContain('Export CSV');
      expect(reportsPage).toContain('Print Report');
      expect(reportsPage).toContain('Load More Snapshots');
      expect(reportsPage).toContain('window.print()');

      const settingsPage = readSource('src/pages/SettingsPage.tsx');
      expect(settingsPage).toContain('Load More Audit Entries');
      expect(settingsPage).not.toContain('auditLogs.slice(0, 20)');

      const leadershipPage = readSource('src/pages/LeadershipPage.tsx');
      expect(leadershipPage).toContain('JoinRequestsPanel');
      expect(leadershipPage).toContain("isOverseer ? ([{ id: 'requests', label: 'Join Requests' }]");
    });

    it('removes misleading legacy demoRole wording from authenticated UI components', () => {
      const uiFiles = [
        'src/components/layout/AppShell.tsx',
        'src/pages/DashboardPage.tsx',
        'src/pages/LeadershipPage.tsx',
        'src/pages/SettingsPage.tsx',
        'src/pages/ServicesPage.tsx',
      ];
      for (const file of uiFiles) {
        const content = readSource(file);
        expect(content, `${file} should not display demoRole`).not.toMatch(/\bdemoRole\b|\bDemoRole\b/);
      }
    });
  });
});
