/**
 * Deduplication and cursor helpers for paginated Firestore subcollections.
 * Guarantees zero duplicate records and preserves primary sort ordering when
 * combining live first-page snapshots with older cursor-fetched pages.
 */
export function mergeUniqueById<T extends { id: string }>(
  primary: readonly T[],
  secondary: readonly T[]
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];

  for (const item of primary) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }

  for (const item of secondary) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }

  return merged;
}

/**
 * Counts how many genuinely new (not previously seen) records were returned in a page.
 */
export function appendUniquePage<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[]
): { items: T[]; addedCount: number } {
  const seen = new Set(existing.map((i) => i.id));
  const additions: T[] = [];

  for (const item of incoming) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    seen.add(item.id);
    additions.push(item);
  }

  return {
    items: additions.length > 0 ? [...existing, ...additions] : [...existing],
    addedCount: additions.length,
  };
}
