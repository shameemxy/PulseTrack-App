import { buildIncidentJob } from './incidentJob';
import { enqueueIncident, enqueueConfirm, enqueueAbort, flushOutbox } from './outbox';

/**
 * Locked pre-alert (server-side dead-man's switch). At countdown t=0 a `pending_confirmation` incident is queued;
 * the server unlocks it 12 s after it arrives (pg_cron) and notifies contacts if the phone never confirms or aborts.
 * Countdowns longer than 10 s (route deviation = 15 s) start the pre-alert late so the 12 s server clock can
 * never expire before the user's own countdown does.
 */
const SERVER_WINDOW_S = 10;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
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

export function beginPending(incidentId: string, reason: string, countdownSeconds: number): void {
  const delayMs = Math.max(0, countdownSeconds - SERVER_WINDOW_S) * 1000;
  const start = () => {
    timers.delete(incidentId);
    writes.set(incidentId, writePending(incidentId, reason));
  };
  if (delayMs === 0) start();
  else timers.set(incidentId, setTimeout(start, delayMs));
}

/** User aborted the countdown: cancel a not-yet-written pre-alert, or queue the server-side abort. */
export async function abortPending(incidentId: string): Promise<void> {
  const timer = timers.get(incidentId);
  if (timer) {
    clearTimeout(timer);
    timers.delete(incidentId);
    return;
  }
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
  const timer = timers.get(incidentId);
  if (timer) {
    clearTimeout(timer);
    timers.delete(incidentId);
    return { confirmed: false, primaryLink: null };
  }
  const write = writes.get(incidentId);
  if (!write) return { confirmed: false, primaryLink: null };
  writes.delete(incidentId);
  const res = await write;
  if (!res.ok) return { confirmed: false, primaryLink: null };
  await enqueueConfirm(incidentId);
  return { confirmed: true, primaryLink: res.primaryLink };
}
