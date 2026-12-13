import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { isBackendConfigured } from '../config/env';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import {
  writeIncident,
  resolveIncidentRemote,
  confirmIncidentRemote,
  abortIncidentRemote,
  flagDuressRemote,
  updateIncidentLocationRemote,
  type IncidentWriteJob,
  type LocationHeartbeat,
  type LocationWriteResult,
} from './supabase';
import { runMediaJob, type MediaJob } from './mediaJob';
import { backoffMs, selectRunnable } from './outboxOrder';

const OUTBOX_KEY = 'pulsetrack.outbox.v3';
const LEGACY_OUTBOX_KEY = 'pulsetrack.outbox.v2';
const MAX_MEDIA_ATTEMPTS = 12;
const MAX_LOCATION_ATTEMPTS = 3;

interface BaseEntry {
  id: string;
  incidentId: string;
  attempts: number;
  lastAttemptAt: number;
  /** Earliest time the next attempt may run (exponential backoff). */
  nextAttemptAt: number;
  enqueuedAt: number;
}

export type OutboxEntry =
  | (BaseEntry & { type: 'incident'; job: IncidentWriteJob })
  | (BaseEntry & { type: 'media'; media: MediaJob })
  | (BaseEntry & { type: 'duress' })
  | (BaseEntry & { type: 'location'; heartbeat: LocationHeartbeat })
  | (BaseEntry & { type: 'resolve' })
  | (BaseEntry & { type: 'confirm' })
  | (BaseEntry & { type: 'abort' });

export type OutboxEventType = 'sent' | 'failed' | 'blocked' | 'retry' | 'closed';

export type OutboxListener = (event: { type: OutboxEventType; entry: OutboxEntry; message?: string }) => void;

const listeners = new Set<OutboxListener>();
export function subscribeOutbox(listener: OutboxListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: Parameters<OutboxListener>[0]) {
  listeners.forEach((l) => {
    try {
      l(event);
    } catch {
      /* ignore */
    }
  });
}

export const mediaEntryId = (job: Pick<MediaJob, 'incidentId' | 'fileId'>) =>
  `media:${job.incidentId}:${job.fileId}`;

let queueLock: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = queueLock.then(fn, fn);
  queueLock = next.catch(() => undefined);
  return next;
}

/** v2 -> v3: only `incident` and `resolve` existed; give them an incidentId and a backoff timestamp. */
async function migrateLegacyQueue(): Promise<OutboxEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(LEGACY_OUTBOX_KEY);
    if (!raw) return [];
    const legacy = JSON.parse(raw) as Record<string, unknown>[];
    const out: OutboxEntry[] = [];
    for (const e of legacy) {
      const base = {
        attempts: Number(e.attempts ?? 0),
        lastAttemptAt: Number(e.lastAttemptAt ?? 0),
        nextAttemptAt: 0,
        enqueuedAt: Number(e.enqueuedAt ?? Date.now()),
      };
      if (e.type === 'incident' && e.job) {
        const job = e.job as IncidentWriteJob;
        out.push({ ...base, type: 'incident', id: `incident:${job.incidentId}`, incidentId: job.incidentId, job });
      } else if (e.type === 'resolve' && typeof e.incidentId === 'string') {
        out.push({ ...base, type: 'resolve', id: `resolve:${e.incidentId}`, incidentId: e.incidentId });
      }
    }
    await AsyncStorage.setItem(OUTBOX_KEY, JSON.stringify(out));
    await AsyncStorage.removeItem(LEGACY_OUTBOX_KEY);
    return out;
  } catch {
    return [];
  }
}

async function readQueue(): Promise<OutboxEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(OUTBOX_KEY);
    if (raw) return JSON.parse(raw) as OutboxEntry[];
    return await migrateLegacyQueue();
  } catch {
    return [];
  }
}

async function writeQueue(queue: OutboxEntry[]): Promise<void> {
  await AsyncStorage.setItem(OUTBOX_KEY, JSON.stringify(queue));
}

export async function getPendingCount(): Promise<number> {
  return (await readQueue()).length;
}

const deliveredIncidents = new Set<string>();

/** True once the incident row for this id has been written to the backend during this app session. */
export function wasIncidentDelivered(incidentId: string): boolean {
  return deliveredIncidents.has(incidentId);
}

function fresh(): Pick<BaseEntry, 'attempts' | 'lastAttemptAt' | 'nextAttemptAt' | 'enqueuedAt'> {
  return { attempts: 0, lastAttemptAt: 0, nextAttemptAt: 0, enqueuedAt: Date.now() };
}

function enqueue(entry: OutboxEntry): Promise<void> {
  return withLock(async () => {
    const queue = await readQueue();
    if (queue.some((e) => e.id === entry.id)) return;
    queue.push(entry);
    await writeQueue(queue);
  });
}

export function enqueueIncident(job: IncidentWriteJob): Promise<void> {
  return enqueue({ ...fresh(), type: 'incident', id: `incident:${job.incidentId}`, incidentId: job.incidentId, job });
}

export function enqueueResolve(incidentId: string): Promise<void> {
  return enqueue({ ...fresh(), type: 'resolve', id: `resolve:${incidentId}`, incidentId });
}

/** Countdown expired / user confirmed: promotes the locked pre-alert to an active SOS (runs before media). */
export function enqueueConfirm(incidentId: string): Promise<void> {
  return enqueue({ ...fresh(), type: 'confirm', id: `confirm:${incidentId}`, incidentId });
}

/** User aborted the countdown: closes the locked pre-alert so nobody is notified. */
export function enqueueAbort(incidentId: string): Promise<void> {
  return enqueue({ ...fresh(), type: 'abort', id: `abort:${incidentId}`, incidentId });
}

export function enqueueDuress(incidentId: string): Promise<void> {
  return enqueue({ ...fresh(), type: 'duress', id: `duress:${incidentId}`, incidentId });
}

export function enqueueMedia(media: MediaJob): Promise<void> {
  return enqueue({ ...fresh(), type: 'media', id: mediaEntryId(media), incidentId: media.incidentId, media });
}

/** Coalescing: only the newest heartbeat per incident is kept, and none once a resolve is queued. */
export function enqueueLocation(incidentId: string, heartbeat: LocationHeartbeat): Promise<void> {
  return withLock(async () => {
    const queue = await readQueue();
    if (queue.some((e) => e.type === 'resolve' && e.incidentId === incidentId)) return;
    const id = `location:${incidentId}`;
    const idx = queue.findIndex((e) => e.id === id);
    if (idx >= 0) {
      const cur = queue[idx];
      if (cur.type === 'location') queue[idx] = { ...cur, heartbeat };
    } else {
      queue.push({ ...fresh(), type: 'location', id, incidentId, heartbeat });
    }
    await writeQueue(queue);
  });
}

export interface FlushResult {
  sent: number;
  remaining: number;
  lastError: string | null;
  /** Incident ids whose incident row was written during this pass. */
  deliveredIncidentIds: string[];
}

type ExecResult = LocationWriteResult;

async function execute(entry: OutboxEntry): Promise<ExecResult> {
  switch (entry.type) {
    case 'incident':
      return writeIncident(entry.job);
    case 'media':
      return runMediaJob(entry.media);
    case 'duress':
      return flagDuressRemote(entry.incidentId);
    case 'location':
      return updateIncidentLocationRemote(entry.incidentId, entry.heartbeat);
    case 'resolve':
      return resolveIncidentRemote(entry.incidentId);
    case 'confirm':
      return confirmIncidentRemote(entry.incidentId);
    case 'abort':
      return abortIncidentRemote(entry.incidentId);
  }
}

/** Applies one result to the persisted queue. Returns whether later entries of the same incident may run. */
async function applyResult(
  entry: OutboxEntry,
  result: ExecResult,
  tally: { sent: number; lastError: string | null; delivered: string[] }
): Promise<boolean> {
  return withLock(async () => {
    const queue = await readQueue();
    const idx = queue.findIndex((e) => e.id === entry.id);
    if (idx === -1) return true;

    const em = useEmergencyStore.getState();
    const isActiveIncident = em.activeIncidentId === entry.incidentId;
    const isIncidentRow = entry.type === 'incident';
    // The SOS counts as delivered when an ACTIVE incident row lands, or when a pending one is confirmed.
    // A pending_confirmation insert alone is only the locked pre-alert, not a delivered SOS.
    const marksDelivered =
      (entry.type === 'incident' && entry.job.publicRow.status !== 'pending_confirmation') ||
      entry.type === 'confirm';

    if (result.kind === 'ok' || result.kind === 'closed') {
      queue.splice(idx, 1);
      if (result.kind === 'ok') {
        tally.sent += 1;
        if (marksDelivered) {
          deliveredIncidents.add(entry.incidentId);
          tally.delivered.push(entry.incidentId);
          if (isActiveIncident) {
            em.setDelivery({ cloud: 'ok' });
            em.setCloudError(null);
            em.addTimelineEvent({
              label: 'Delivered to Command Center',
              detail: 'Incident synced to Supabase & AI triage invoked',
              source: 'cloud',
              status: 'ok',
            });
          }
        }
        emit({ type: 'sent', entry });
      } else {
        emit({ type: 'closed', entry });
      }
      await writeQueue(queue);
      return true;
    }

    if (result.kind === 'permanent') {
      tally.lastError = result.message;
      if (isIncidentRow) {
        // Without its incident row nothing queued behind it can ever succeed (FK / ownership checks).
        const dependents = queue.filter((e) => e.incidentId === entry.incidentId);
        const remaining = queue.filter((e) => e.incidentId !== entry.incidentId);

        // The locked pre-alert could not be stored (e.g. backend not migrated yet). If the user already confirmed
        // the SOS, degrade to a direct ACTIVE insert so the alert is never lost; if they aborted, drop everything.
        if (
          entry.type === 'incident' &&
          entry.job.publicRow.status === 'pending_confirmation' &&
          dependents.some((d) => d.type === 'confirm')
        ) {
          const directJob: IncidentWriteJob = {
            ...entry.job,
            publicRow: { ...entry.job.publicRow, status: 'active' },
          };
          remaining.push(
            { ...entry, job: directJob, attempts: 0, lastAttemptAt: 0, nextAttemptAt: 0 },
            ...dependents.filter((d) => d.type !== 'incident' && d.type !== 'confirm' && d.type !== 'abort')
          );
          await writeQueue(remaining);
          tally.lastError = `Pre-alert rejected (${result.message}); sending as direct SOS`;
          return false;
        }
        await writeQueue(remaining);
        if (isActiveIncident) {
          em.setDelivery({ cloud: 'failed' });
          em.setCloudError(result.message);
          em.addTimelineEvent({
            label: 'Cloud sync failed',
            detail: result.message,
            source: 'cloud',
            status: 'error',
          });
        }
        dependents.forEach((d) => emit({ type: 'failed', entry: d, message: result.message }));
        return false;
      }
      queue.splice(idx, 1);
      await writeQueue(queue);
      emit({ type: 'failed', entry, message: result.message });
      return true;
    }

    if (result.kind === 'blocked') {
      tally.lastError = result.message;
      if (marksDelivered && isActiveIncident) {
        em.setDelivery({ cloud: 'unavailable' });
        em.setCloudError(result.message);
      }
      emit({ type: 'blocked', entry, message: result.message });
      return false;
    }

    // retry: exponential backoff, and later entries of this incident wait (FIFO)
    tally.lastError = result.message;
    if (marksDelivered && isActiveIncident) em.setCloudError(result.message);

    const attempts = entry.attempts + 1;
    const exhausted =
      (entry.type === 'media' && attempts >= MAX_MEDIA_ATTEMPTS) ||
      (entry.type === 'location' && attempts >= MAX_LOCATION_ATTEMPTS);
    if (exhausted) {
      queue.splice(idx, 1);
      await writeQueue(queue);
      emit({ type: 'failed', entry, message: result.message });
      return true;
    }

    const now = Date.now();
    queue[idx] = { ...queue[idx], attempts, lastAttemptAt: now, nextAttemptAt: now + backoffMs(attempts) };
    await writeQueue(queue);
    emit({ type: 'retry', entry, message: result.message });
    return false;
  });
}

async function runFlush(force: boolean): Promise<FlushResult> {
  if (!isBackendConfigured) {
    return {
      sent: 0,
      remaining: await getPendingCount(),
      lastError: 'Supabase keys missing in .env',
      deliveredIncidentIds: [],
    };
  }

  const tally = { sent: 0, lastError: null as string | null, delivered: [] as string[] };
  const snapshot = await withLock(readQueue);
  const runnable = selectRunnable(snapshot, Date.now(), force);
  const stalled = new Set<string>();

  for (const entry of runnable) {
    if (stalled.has(entry.incidentId)) continue; // FIFO: an earlier entry of this incident did not complete
    const result = await execute(entry);
    const mayContinue = await applyResult(entry, result, tally);
    if (!mayContinue) stalled.add(entry.incidentId);
  }

  return {
    sent: tally.sent,
    remaining: await getPendingCount(),
    lastError: tally.lastError,
    deliveredIncidentIds: tally.delivered,
  };
}

let inFlight: Promise<FlushResult> | null = null;

/**
 * Single shared flush. A caller that arrives while a flush is running never gets a fake "nothing sent":
 * a plain call joins the running flush, a forced call waits for it and then runs one more pass that
 * ignores backoff (so the Tier-1 SOS path always gets an authoritative result).
 */
export function flushOutbox(force = false): Promise<FlushResult> {
  if (inFlight) {
    const current = inFlight;
    return force ? current.then(() => flushOutbox(true)) : current;
  }
  const run: Promise<FlushResult> = runFlush(force).finally(() => {
    if (inFlight === run) inFlight = null;
  });
  inFlight = run;
  return run;
}

let started = false;

export function startOutboxWatcher(): () => void {
  if (started) return () => undefined;
  started = true;

  const netUnsub = NetInfo.addEventListener((state) => {
    const connected = Boolean(state.isConnected) && state.isInternetReachable !== false;
    if (!connected) {
      useAppStore.getState().setNetworkQuality('offline');
    } else if (state.type === 'cellular' && state.details && 'cellularGeneration' in state.details) {
      const gen = String((state.details as { cellularGeneration?: string }).cellularGeneration ?? '');
      useAppStore.getState().setNetworkQuality(gen === '2g' || gen === '3g' ? 'weak' : 'strong');
      void flushOutbox();
    } else {
      useAppStore.getState().setNetworkQuality('strong');
      void flushOutbox();
    }
  });

  const appSub = AppState.addEventListener('change', (s) => {
    if (s === 'active') void flushOutbox();
  });

  const interval = setInterval(() => {
    void flushOutbox();
  }, 20_000);

  void flushOutbox();

  return () => {
    started = false;
    netUnsub();
    appSub.remove();
    clearInterval(interval);
  };
}
