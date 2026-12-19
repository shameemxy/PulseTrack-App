import { buildIncidentJob } from './incidentJob';
import { enqueueIncident, enqueueConfirm, enqueueAbort, flushOutbox } from './outbox';

/**
 * Locked pre-alert (server-side dead-man's switch). The moment ANY countdown starts, a `pending_confirmation`
 * incident is queued. The server unlocks it 15 s after it arrives (20 s for ROUTE_ reasons, pg_cron) and notifies
 * contacts if the phone never confirms or aborts. Uploading immediately (instead of late) means a phone that
 * is suspended, smashed or dead a second into the countdown has already told the server; the server clock is
 * longer than the longest countdown (10 s, route check-in 15 s) so it can never expire before the user's own.
 */

const writes = new Map<string, Promise<{ ok: boolean; primaryLink: string | null }>>();

async function writePending(incidentId: string, reason: string) {
  try {
    const { job, primaryLink } = await buildIncidentJob(incidentId, reason, 'pending_confirmation');
    await enqueueIncident(job);
    void flushOutbox(true);
    return { ok: true, primaryLink };
  } catch (err) {
    console.warn('[pendingIncident] pre-alert enqueue failed:', err);
    return { ok: false, primaryLink: null };
  }
}

export function beginPending(incidentId: string, reason: string): void {
  writes.set(incidentId, writePending(incidentId, reason));
}

/** User aborted the countdown: queue the server-side abort of the pre-alert (written at countdown start). */
export async function abortPending(incidentId: string): Promise<void> {
  const write = writes.get(incidentId);
  if (!write) return;
  writes.delete(incidentId);
  const res = await write;
  if (!res.ok) return;
  await enqueueAbort(incidentId);
  void flushOutbox(true);
}

/**
 * Countdown expired: queue the confirm (it runs before any media job). Returns confirmed=false when no pre-alert
 * exists (never written / enqueue failed), so the caller falls back to inserting an ACTIVE incident directly.
 */
export async function confirmPending(
  incidentId: string
): Promise<{ confirmed: boolean; primaryLink: string | null }> {
  const write = writes.get(incidentId);
  if (!write) return { confirmed: false, primaryLink: null };
  writes.delete(incidentId);
  const res = await write;
  if (!res.ok) return { confirmed: false, primaryLink: null };
  await enqueueConfirm(incidentId);
  return { confirmed: true, primaryLink: res.primaryLink };
}
