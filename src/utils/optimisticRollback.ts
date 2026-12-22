/**
 * Surgical per-record rollback and batching helpers for optimistic React state updates.
 *
 * Unlike restoring a captured whole-array snapshot (`setItems(prevSnapshot)`),
 * these helpers revert only the affected record IDs so concurrent creates,
 * updates, or deletions on other records are never clobbered.
 */

export function removeCreatedItem<T extends { id: string }>(
  items: readonly T[],
  tempId: string
): T[] {
  return items.filter((item) => item.id !== tempId);
}

export function restoreUpdatedItem<T extends { id: string }>(
  items: readonly T[],
  previousItem: T
): T[] {
  return items.map((item) => (item.id === previousItem.id ? previousItem : item));
}

export function restoreUpdatedItems<T extends { id: string }>(
  items: readonly T[],
  previousItems: readonly T[]
): T[] {
  if (previousItems.length === 0) return items.slice();
  const byId = new Map<string, T>();
  for (const prev of previousItems) {
    byId.set(prev.id, prev);
  }
  return items.map((item) => {
    const original = byId.get(item.id);
    return original !== undefined ? original : item;
  });
}

export function restoreDeletedItem<T extends { id: string }>(
  items: readonly T[],
  previousItem: T,
  previousIndex: number
): T[] {
  if (items.some((item) => item.id === previousItem.id)) {
    return items.slice();
  }
  const safeIndex = Math.max(0, Math.min(previousIndex, items.length));
  const next = items.slice();
  next.splice(safeIndex, 0, previousItem);
  return next;
}

/**
 * Splits a list into contiguous chunks of at most `maxSize` items.
 */
export function chunkItems<T>(items: readonly T[], maxSize: number): T[][] {
  const safeSize = Math.max(1, Math.floor(maxSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Rolls back only the specified failed record IDs to their original snapshot values,
 * leaving any successfully persisted records and concurrent updates intact.
 */
export function rollbackIdsBySnapshot<T extends { id: string }>(
  currentItems: readonly T[],
  previousById: ReadonlyMap<string, T>,
  failedIds: readonly string[]
): T[] {
  if (failedIds.length === 0) return currentItems.slice();
  const failedSet = new Set(failedIds);
  return currentItems.map((item) => {
    if (!failedSet.has(item.id)) return item;
    return previousById.get(item.id) ?? item;
  });
}
