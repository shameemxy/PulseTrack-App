/**
 * Pure ordering + backoff rules for the offline outbox (kept free of AsyncStorage / Supabase so it can be
 * unit-tested under Node). Rules:
 *  - strict FIFO inside one incident: nothing runs while an earlier entry of that incident is still backing off
 *  - incidents are independent of each other (a stuck incident never blocks another one)
 *  - exponential backoff 4 s -> 60 s
 */

export interface OrderableEntry {
  id: string;
  type: string;
  incidentId: string;
  enqueuedAt: number;
  nextAttemptAt: number;
}

export const BACKOFF_BASE_MS = 4_000;
export const BACKOFF_MAX_MS = 60_000;

/** Delay before the next attempt after `attempts` failed attempts (attempts >= 1). */
export function backoffMs(attempts: number): number {
  const n = Math.max(1, Math.floor(attempts));
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (n - 1));
}

/** Insert-before-dependents tiebreak when two entries share the same enqueue timestamp. */
const TYPE_RANK: Record<string, number> = {
  incident: 0,
  confirm: 0.5,
  media: 1,
  duress: 1,
  location: 1,
  resolve: 2,
  abort: 2,
};

/**
 * Entries that may be attempted in this pass, in execution order. A blocked entry (still backing off)
 * stops the rest of its incident group, preserving FIFO. `force` ignores backoff.
 */
export function selectRunnable<T extends OrderableEntry>(entries: T[], now: number, force = false): T[] {
  const groups = new Map<string, T[]>();
  for (const e of entries) {
    const list = groups.get(e.incidentId);
    if (list) list.push(e);
    else groups.set(e.incidentId, [e]);
  }

  const orderedGroups = [...groups.values()]
    .map((g) =>
      g.sort(
        (a, b) =>
          a.enqueuedAt - b.enqueuedAt || (TYPE_RANK[a.type] ?? 1) - (TYPE_RANK[b.type] ?? 1)
      )
    )
    .sort((a, b) => a[0].enqueuedAt - b[0].enqueuedAt);

  const out: T[] = [];
  for (const group of orderedGroups) {
    for (const entry of group) {
      if (!force && entry.nextAttemptAt > now) break;
      out.push(entry);
    }
  }
  return out;
}
