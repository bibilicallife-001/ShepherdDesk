import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  removeCreatedItem,
  restoreDeletedItem,
  restoreUpdatedItem,
} from '../../utils/optimisticRollback';
import { triggerCsvDownload } from '../../utils/reportExport';

const ROOT = process.cwd();
const readSource = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('Runtime defect regression fixes', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('Surgical per-record optimistic rollback', () => {
    it('removeCreatedItem reverts only the failed temporary record while keeping concurrent changes', () => {
      const stateAfterConcurrentCreate = [
        { id: 'tsk-concurrent', title: 'New concurrent task' },
        { id: 'tsk-temp-fail', title: 'Failed task' },
        { id: 'tsk-existing', title: 'Existing task' },
      ];
      expect(removeCreatedItem(stateAfterConcurrentCreate, 'tsk-temp-fail')).toEqual([
        { id: 'tsk-concurrent', title: 'New concurrent task' },
        { id: 'tsk-existing', title: 'Existing task' },
      ]);
    });

    it('restoreUpdatedItem reverts only the targeted record without clobbering concurrent edits', () => {
      const originalA = { id: 'tsk-a', title: 'Original A', notes: '' };
      const stateAfterConcurrentEdits = [
        { id: 'tsk-a', title: 'Original A', notes: 'failed optimistic note' },
        { id: 'tsk-b', title: 'Edited B', notes: 'concurrently saved' },
        { id: 'tsk-c', title: 'Created C', notes: 'concurrently created' },
      ];

      expect(restoreUpdatedItem(stateAfterConcurrentEdits, originalA)).toEqual([
        originalA,
        { id: 'tsk-b', title: 'Edited B', notes: 'concurrently saved' },
        { id: 'tsk-c', title: 'Created C', notes: 'concurrently created' },
      ]);
    });

    it('restoreDeletedItem re-inserts at previous index without duplicating or dropping concurrent records', () => {
      const deletedTask = { id: 'tsk-2', title: 'Second task' };
      const stateAfterConcurrentCreate = [
        { id: 'tsk-new', title: 'Concurrent new' },
        { id: 'tsk-1', title: 'First task' },
        { id: 'tsk-3', title: 'Third task' },
      ];

      expect(restoreDeletedItem(stateAfterConcurrentCreate, deletedTask, 1)).toEqual([
        { id: 'tsk-new', title: 'Concurrent new' },
        deletedTask,
        { id: 'tsk-1', title: 'First task' },
        { id: 'tsk-3', title: 'Third task' },
      ]);

      // Idempotent if record re-appeared via live Firestore snapshot before rollback
      const stateWithLiveItem = [
        { id: 'tsk-1', title: 'First task' },
        { id: 'tsk-2', title: 'Second task (fresh)' },
      ];
      expect(restoreDeletedItem(stateWithLiveItem, deletedTask, 1)).toEqual(stateWithLiveItem);

      // Handles out-of-range indices safely
      expect(restoreDeletedItem([{ id: 'tsk-1', title: 'First' }], deletedTask, 99)).toEqual([
        { id: 'tsk-1', title: 'First' },
        deletedTask,
      ]);
    });
  });

  describe('Async CSV object URL revocation', () => {
    it('defers URL.revokeObjectURL instead of revoking synchronously on click', () => {
      vi.useFakeTimers();
      const createObjectURL = vi.fn(() => 'blob:mock-report');
      const revokeObjectURL = vi.fn();
      const click = vi.fn();
      const setAttribute = vi.fn();
      const appendChild = vi.fn();
      const removeChild = vi.fn();

      const fakeLink = {
        href: '',
        setAttribute,
        click,
      };

      vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
      vi.stubGlobal('document', {
        createElement: vi.fn(() => fakeLink),
        body: { appendChild, removeChild },
      });

      triggerCsvDownload('A,B\r\n1,2', 'Test Report');

      expect(click).toHaveBeenCalledTimes(1);
      expect(removeChild).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1000);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-report');
    });
  });

  describe('Client state synchronization, validation, and print safety', () => {
    it('removes whole-array prevTasksSnapshot/prevReportsSnapshot rollbacks and guards pagination epochs', () => {
      const ctx = readSource('src/state/ShepherdDeskContext.tsx');
      expect(ctx).not.toContain('prevTasksSnapshot');
      expect(ctx).not.toContain('prevReportsSnapshot');
      expect(ctx).toContain('removeCreatedItem(prev, tempTaskId)');
      expect(ctx).toContain('restoreUpdatedItem(prev, currentTask)');
      expect(ctx).toContain('restoreDeletedItem(prev, currentTask, previousIndex)');
      expect(ctx).toContain('removeCreatedItem(prev, tempReportId)');
      expect(ctx).toContain('paginationEpochRef.current += 1;');
      expect(ctx).toContain('activeChurchIdRef.current !== targetChurchId');

      // Ensure deleteTask guards persistence/auth BEFORE optimistic removal
      const deleteStart = ctx.indexOf('const deleteTask = useCallback(');
      const deleteBlock = ctx.slice(deleteStart, deleteStart + 1200);
      expect(deleteBlock.indexOf('if (!persistenceEnabled || !actorUid)')).toBeLessThan(
        deleteBlock.indexOf('setAllTasks((prev) => prev.filter((t) => t.id !== taskId))')
      );

      // Ensure updateTask rejects empty taskPatch BEFORE optimistic mutation
      const updateStart = ctx.indexOf('if (persistenceEnabled && actorUid) {\n        if (Object.keys(taskPatch).length === 0) return;');
      expect(updateStart).toBeGreaterThan(-1);
    });

    it('guards JoinRequestsPanel against stale async responses and resets state on church switch', () => {
      const panel = readSource('src/components/leadership/JoinRequestsPanel.tsx');
      expect(panel).toContain('requestSeqRef');
      expect(panel).toContain('activeChurchIdRef');
      expect(panel).toContain('setSelectedPositions({});');
      expect(panel).toContain('setDeclineReasons({});');
      expect(panel).toContain('setPendingDecision(null);');
      expect(panel).toContain('Could not verify your sign-in session.');
    });

    it('resets LeadershipPage requests tab for non-Overseers and TasksPage modal state cleanly', () => {
      const leadership = readSource('src/pages/LeadershipPage.tsx');
      expect(leadership).toContain("if (!isOverseer && tab === 'requests')");
      expect(leadership).toContain("setTab('directory')");

      const tasks = readSource('src/pages/TasksPage.tsx');
      expect(tasks).toContain('setSelectedTask(null);\n    setTaskPendingDelete(null);');
      const confirmIdx = tasks.indexOf('onConfirm={() => {');
      const confirmBlock = tasks.slice(confirmIdx, confirmIdx + 400);
      expect(confirmBlock.indexOf('setSelectedTask(null);')).toBeLessThan(
        confirmBlock.indexOf('void deleteTask(target.id);')
      );
    });

    it('adds dark-mode-safe print classes and workspace reset on ReportsPage', () => {
      const reports = readSource('src/pages/ReportsPage.tsx');
      expect(reports).toContain('print:bg-white');
      expect(reports).toContain('print:text-[#111318]');
      expect(reports).toContain('print:border-[#D0D5DD]');
      expect(reports).toContain('}, [activeChurch.id, activeChurch.shortName]);');
    });

    it('enforces server-aligned minimum task title length of 2 characters in QuickActionModals', () => {
      const modals = readSource('src/components/modals/QuickActionModals.tsx');
      expect(modals).toContain('trimmedTitle.length < 2');
    });
  });
});
