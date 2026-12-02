import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { isBackendConfigured } from '../config/env';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { writeIncident, resolveIncidentRemote, type IncidentWriteJob } from './supabase';

const OUTBOX_KEY = 'pulsetrack.outbox.v2';
const MAX_ATTEMPTS = 12;
const MIN_RETRY_GAP_MS = 4_000;

export type OutboxEntry =
  | { type: 'incident'; id: string; job: IncidentWriteJob; attempts: number; lastAttemptAt: number; enqueuedAt: number }
  | { type: 'resolve'; id: string; incidentId: string; attempts: number; lastAttemptAt: number; enqueuedAt: number };

export type OutboxListener = (event: {
  type: 'sent' | 'failed' | 'blocked' | 'retry';
  entry: OutboxEntry;
  message?: string;
}) => void;

const listeners = new Set<OutboxListener>();
export function subscribeOutbox(listener: OutboxListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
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

let queueLock: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = queueLock.then(fn, fn);
  queueLock = next.catch(() => undefined);
  return next;
}

async function readQueue(): Promise<OutboxEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(OUTBOX_KEY);
    return raw ? (JSON.parse(raw) as OutboxEntry[]) : [];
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

export function enqueueIncident(job: IncidentWriteJob): Promise<void> {
  return withLock(async () => {
    const queue = await readQueue();
    if (queue.some((e) => e.type === 'incident' && e.id === job.incidentId)) return;
    queue.push({
      type: 'incident',
      id: job.incidentId,
      job,
      attempts: 0,
      lastAttemptAt: 0,
      enqueuedAt: Date.now(),
    });
    await writeQueue(queue);
  });
}

export function enqueueResolve(incidentId: string): Promise<void> {
  return withLock(async () => {
    const queue = await readQueue();
    const id = `resolve:${incidentId}`;
    if (queue.some((e) => e.id === id)) return;
    queue.push({
      type: 'resolve',
      id,
      incidentId,
      attempts: 0,
      lastAttemptAt: 0,
      enqueuedAt: Date.now(),
    });
    await writeQueue(queue);
  });
}

let flushing = false;

export async function flushOutbox(
  force = false
): Promise<{ sent: number; remaining: number; lastError: string | null }> {
  if (flushing || !isBackendConfigured) {
    return {
      sent: 0,
      remaining: await getPendingCount(),
      lastError: isBackendConfigured ? null : 'Supabase keys missing in .env',
    };
  }
  flushing = true;
  let sent = 0;
  let lastError: string | null = null;
  try {
    const snapshot = await withLock(readQueue);
    const ordered = [...snapshot].sort((a, b) =>
      a.type === b.type ? a.enqueuedAt - b.enqueuedAt : a.type === 'incident' ? -1 : 1
    );

    for (const entry of ordered) {
      if (!force && Date.now() - entry.lastAttemptAt < MIN_RETRY_GAP_MS) continue;

      const result =
        entry.type === 'incident'
          ? await writeIncident(entry.job)
          : await resolveIncidentRemote(entry.incidentId);

      await withLock(async () => {
        const queue = await readQueue();
        const idx = queue.findIndex((e) => e.id === entry.id);
        if (idx === -1) return;

        const em = useEmergencyStore.getState();

        if (result.kind === 'ok') {
          queue.splice(idx, 1);
          sent += 1;
          if (entry.type === 'incident' && em.activeIncidentId === entry.id) {
            em.setDelivery({ cloud: 'ok' });
            em.setCloudError(null);
            em.addTimelineEvent({
              label: 'Delivered to Command Center',
              detail: 'Incident synced to Supabase & AI triage invoked',
              source: 'cloud',
              status: 'ok',
            });
          }
          emit({ type: 'sent', entry });
        } else if (result.kind === 'permanent') {
          lastError = result.message;
          queue.splice(idx, 1);
          if (entry.type === 'incident' && em.activeIncidentId === entry.id) {
            em.setDelivery({ cloud: 'failed' });
            em.setCloudError(result.message);
            em.addTimelineEvent({
              label: 'Cloud sync failed',
              detail: result.message,
              source: 'cloud',
              status: 'error',
            });
          }
          emit({ type: 'failed', entry, message: result.message });
        } else if (result.kind === 'blocked') {
          lastError = result.message;
          if (entry.type === 'incident' && em.activeIncidentId === entry.id) {
            em.setDelivery({ cloud: 'unavailable' });
            em.setCloudError(result.message);
          }
          emit({ type: 'blocked', entry, message: result.message });
        } else {
          lastError = result.message;
          if (entry.type === 'incident' && em.activeIncidentId === entry.id) {
            em.setCloudError(result.message);
          }
          const attempts = Math.min(MAX_ATTEMPTS - 1, queue[idx].attempts + 1);
          queue[idx] = { ...queue[idx], attempts, lastAttemptAt: Date.now() };
          emit({ type: 'retry', entry, message: result.message });
        }
        await writeQueue(queue);
      });
    }
  } finally {
    flushing = false;
  }
  return { sent, remaining: await getPendingCount(), lastError };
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
