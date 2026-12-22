import type {
  ChurchGroup,
  MinistryTask,
  MonthlyServicePlan,
  OperationalReportRecord,
  WeeklyService,
} from '../types/domain';
import { TaskStatus } from '../types/domain';

const FORMULA_INJECTION_PREFIX_REGEX = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and applies RFC-4180 CSV quoting.
 * Values beginning with =, +, -, @, tab, or carriage return are prefixed with a single
 * apostrophe so Excel, Google Sheets, and LibreOffice treat them as literal text.
 */
export function escapeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = FORMULA_INJECTION_PREFIX_REGEX.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildOperationalReportCsv(input: {
  churchName: string;
  generatedAtIso: string;
  leadersCount: number;
  groups: readonly ChurchGroup[];
  monthlyPlans: readonly MonthlyServicePlan[];
  services: readonly WeeklyService[];
  tasks: readonly MinistryTask[];
  calendarEventsCount: number;
  meetingsCount: number;
  savedSnapshots: readonly OperationalReportRecord[];
}): string {
  const totalChecklist = input.services.reduce((sum, s) => sum + s.checklist.length, 0);
  const doneChecklist = input.services.reduce(
    (sum, s) => sum + s.checklist.filter((c) => c.completed).length,
    0
  );
  const readinessPct = totalChecklist > 0 ? Math.round((doneChecklist / totalChecklist) * 100) : 0;
  const completedTasks = input.tasks.filter((t) => t.status === TaskStatus.Completed).length;
  const overdueTasks = input.tasks.filter((t) => t.status === TaskStatus.Overdue).length;
  const ackPendingTasks = input.tasks.filter(
    (t) => t.status === TaskStatus.AcknowledgementPending
  ).length;
  const weeklyAssigned = input.services.filter((s) => Boolean(s.weeklyLeaderId)).length;

  const headers = ['Section', 'Name / Metric', 'Category / Period', 'Value 1', 'Value 2', 'Value 3'];
  const rows: unknown[][] = [
    ['Summary', 'Church Workspace', input.generatedAtIso.slice(0, 10), input.churchName, '', ''],
    ['Summary', 'Active Leaders', 'Total', input.leadersCount, '', ''],
    ['Summary', 'Active Groups', 'Total', input.groups.length, '', ''],
    ['Summary', 'Monthly Plans', 'Total', input.monthlyPlans.length, '', ''],
    ['Summary', 'Weekly Services', 'Weekly Lead Coverage', input.services.length, weeklyAssigned, `${readinessPct}% checklist ready`],
    ['Summary', 'Tasks', 'Completion Breakdown', input.tasks.length, `${completedTasks} completed`, `${overdueTasks} overdue / ${ackPendingTasks} ack pending`],
    ['Summary', 'Calendar Events', 'Total', input.calendarEventsCount, '', ''],
    ['Summary', 'Leadership Meetings', 'Total', input.meetingsCount, '', ''],
  ];

  for (const g of input.groups) {
    const openTasks = input.tasks.filter(
      (t) => t.groupId === g.id && t.status !== TaskStatus.Completed
    ).length;
    rows.push([
      'Group',
      g.name,
      g.category,
      `${g.memberIds.length} members`,
      `${g.activities.length} activities`,
      `${openTasks} open duties`,
    ]);
  }

  for (const rpt of input.savedSnapshots) {
    rows.push([
      'Snapshot',
      rpt.title,
      rpt.periodLabel,
      `${rpt.summaryMetrics.totalServices} services`,
      `${rpt.summaryMetrics.completedTasks}/${rpt.summaryMetrics.totalTasks} tasks complete`,
      String(rpt.createdAt || '').slice(0, 10),
    ]);
  }

  return buildCsvDocument(headers, rows);
}

export function triggerCsvDownload(csvContent: string, filenameBase: string): void {
  const safeName =
    filenameBase
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'shepherddesk-report';
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `${safeName}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  const revoke = () => URL.revokeObjectURL(url);
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    window.setTimeout(revoke, 1000);
  } else {
    setTimeout(revoke, 1000);
  }
}
