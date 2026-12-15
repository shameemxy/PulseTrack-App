import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import * as Crypto from 'expo-crypto';
import { env, isFamilyLinkConfigured } from '../config/env';
import { supabase, ensureSession } from './supabase';
import { routeWatchdog } from './routeWatchdog';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore } from '../stores/useProfileStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';

/**
 * PulseTrack Live Share Tracking: a revocable, 12 h link family can open any time (not only during an SOS).
 * The raw 32-byte token lives only on this phone and inside the shared link; Supabase stores its SHA-256 hash and
 * the public page reads through the get_live_share RPC.
 */

const TOKEN_BYTES = 32;
const SHARE_TTL_MS = 12 * 60 * 60 * 1000;
const UPDATE_INTERVAL_MS = 15_000;

interface ActiveShare {
  id: string;
  token: string;
  expiresAt: number;
}

interface LiveShareState {
  share: ActiveShare | null;
  /** Shares stopped on this phone whose "ended" write has not reached the server yet; retried until it does. */
  pendingEnds: string[];
  setShare: (share: ActiveShare | null) => void;
  addPendingEnd: (id: string) => void;
  clearPendingEnd: (id: string) => void;
}

export const useLiveShareStore = create<LiveShareState>()(
  persist(
    (set) => ({
      share: null,
      pendingEnds: [],
      setShare: (share) => set({ share }),
      addPendingEnd: (id) => set((s) => (s.pendingEnds.includes(id) ? s : { pendingEnds: [...s.pendingEnds, id] })),
      clearPendingEnd: (id) => set((s) => ({ pendingEnds: s.pendingEnds.filter((x) => x !== id) })),
    }),
    {
      name: 'pulsetrack.liveshare.v1',
      version: 2,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ share: s.share, pendingEnds: s.pendingEnds }),
      migrate: (persisted) => {
        const p = (persisted ?? {}) as { share?: ActiveShare | null; pendingEnds?: string[] };
        return { share: p.share ?? null, pendingEnds: p.pendingEnds ?? [] } as never;
      },
    }
  )
);

/** The incident the public page should link to: a running SOS, or a silent duress escalation (still an SOS). */
function currentIncidentId(): string | null {
  const em = useEmergencyStore.getState();
  return em.isEmergencyActive || em.isDuressSilent ? em.activeIncidentId : null;
}

export type StartResult =
  | { ok: true; link: string; message: string }
  | { ok: false; reason: 'offline' | 'not_configured' | 'failed'; message: string };

let timer: ReturnType<typeof setInterval> | null = null;
let unsubIncident: (() => void) | null = null;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildLiveShareLink(share: Pick<ActiveShare, 'id' | 'token'>): string {
  return `${env.webBaseUrl}/track/${share.id}?token=${share.token}`;
}

export function composeShareMessage(share: ActiveShare): string {
  const name = useProfileStore.getState().fullName.trim() || 'A PulseTrack user';
  const battery = useTelemetryStore.getState().batteryLevel;
  const sos = currentIncidentId() !== null;
  return [
    `${name} is sharing live location with you on PulseTrack.`,
    `Status: ${sos ? 'SOS ACTIVE' : 'SAFE'}${battery !== null ? ` · Battery ${battery}%` : ''}`,
    buildLiveShareLink(share),
  ].join('\n');
}

/** Pushes the current GPS, battery, network, armed state and route. Silent on failure (next tick retries). */
async function pushUpdate(): Promise<void> {
  const share = useLiveShareStore.getState().share;
  if (!share) return;
  if (Date.now() >= share.expiresAt) {
    await stopLocal();
    return;
  }
  const app = useAppStore.getState();
  if (app.networkQuality === 'offline') return;

  const em = useEmergencyStore.getState();
  const profile = useProfileStore.getState();
  const route = routeWatchdog.getStatus().plannedRoute;
  const patch: Record<string, unknown> = {
    display_name: profile.fullName.trim() || null,
    victim_phone: profile.phoneNumber || null,
    battery_pct: useTelemetryStore.getState().batteryLevel,
    network_state: app.networkQuality,
    protection_armed: app.protectionArmed,
    planned_route: app.watchdog.enabled && route.length > 1 ? route : null,
    active_incident_id: currentIncidentId(),
    updated_at: new Date().toISOString(),
  };
  if (em.hasLocationFix) {
    patch.latitude = em.coordinates.latitude;
    patch.longitude = em.coordinates.longitude;
    patch.accuracy = em.coordinates.accuracy;
  }
  try {
    await ensureSession();
    const { error } = await supabase.from('live_shares').update(patch).eq('id', share.id);
    if (error && __DEV__) console.warn('[LiveShare] update failed:', error.message);
  } catch (err) {
    if (__DEV__) console.warn('[LiveShare] update error:', err);
  }
}

function startLoop(): void {
  stopLoop();
  void pushUpdate();
  timer = setInterval(() => void pushUpdate(), UPDATE_INTERVAL_MS);
  // An SOS starting/ending flips the public badge immediately instead of waiting for the next tick.
  let lastIncident = currentIncidentId();
  unsubIncident = useEmergencyStore.subscribe(() => {
    const next = currentIncidentId();
    if (next !== lastIncident) {
      lastIncident = next;
      void pushUpdate();
    }
  });
}

function stopLoop(): void {
  if (timer) clearInterval(timer);
  timer = null;
  unsubIncident?.();
  unsubIncident = null;
}

async function stopLocal(): Promise<void> {
  stopLoop();
  useLiveShareStore.getState().setShare(null);
}

function resumeLiveShare(): void {
  const share = useLiveShareStore.getState().share;
  if (!share) return;
  if (Date.now() >= share.expiresAt) {
    useLiveShareStore.getState().setShare(null);
    return;
  }
  startLoop();
}

/** What an ended share keeps on the server: nothing that locates or identifies the person. */
const ENDED_PATCH = {
  status: 'ended',
  latitude: null,
  longitude: null,
  accuracy: null,
  victim_phone: null,
  planned_route: null,
  active_incident_id: null,
} as const;

async function endOnServer(id: string): Promise<boolean> {
  try {
    await ensureSession();
    const { error } = await supabase
      .from('live_shares')
      .update({ ...ENDED_PATCH, updated_at: new Date().toISOString() })
      .eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

let flushingEnds = false;

/** Retries every "ended" write that has not reached the server (stopped while offline, app killed, ...). */
export async function flushPendingEnds(): Promise<void> {
  if (flushingEnds) return;
  const store = useLiveShareStore.getState();
  if (store.pendingEnds.length === 0 || useAppStore.getState().networkQuality === 'offline') return;
  flushingEnds = true;
  try {
    for (const id of [...store.pendingEnds]) {
      if (await endOnServer(id)) useLiveShareStore.getState().clearPendingEnd(id);
    }
  } finally {
    flushingEnds = false;
  }
}

/**
 * Call once from App. Resumes a share that survived an app restart only AFTER AsyncStorage has been read (the
 * persisted share is not there on the first render), and retries any unfinished "stop sharing" whenever the app
 * returns to the foreground or the network comes back. Returns the cleanup.
 */
export function initLiveShare(): () => void {
  const begin = () => {
    resumeLiveShare();
    void flushPendingEnds();
  };
  const persistApi = useLiveShareStore.persist;
  let unsubHydration: (() => void) | null = null;
  if (persistApi.hasHydrated()) begin();
  else unsubHydration = persistApi.onFinishHydration(begin);

  const appSub = AppState.addEventListener('change', (state) => {
    if (state === 'active') void flushPendingEnds();
  });
  const unsubNet = useAppStore.subscribe((state, prev) => {
    if (prev.networkQuality === 'offline' && state.networkQuality !== 'offline') void flushPendingEnds();
  });

  return () => {
    unsubHydration?.();
    appSub.remove();
    unsubNet();
    stopLoop();
  };
}

export async function startLiveShare(): Promise<StartResult> {
  if (!isFamilyLinkConfigured) {
    return { ok: false, reason: 'not_configured', message: 'Live tracking links are not configured on this build (missing web base URL).' };
  }
  if (useAppStore.getState().networkQuality === 'offline') {
    return {
      ok: false,
      reason: 'offline',
      message: 'You are offline. Live tracking needs an internet connection to create a link. Try again when you are back online.',
    };
  }
  try {
    await ensureSession();
    const token = bytesToHex(Crypto.getRandomBytes(TOKEN_BYTES));
    const tokenHash = (
      await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token, { encoding: Crypto.CryptoEncoding.HEX })
    ).toLowerCase();
    const id = Crypto.randomUUID();
    const expiresAt = Date.now() + SHARE_TTL_MS;
    const em = useEmergencyStore.getState();
    const app = useAppStore.getState();
    const profile = useProfileStore.getState();

    const { error } = await supabase.from('live_shares').insert({
      id,
      token_hash: tokenHash,
      display_name: profile.fullName.trim() || null,
      victim_phone: profile.phoneNumber || null,
      latitude: em.hasLocationFix ? em.coordinates.latitude : null,
      longitude: em.hasLocationFix ? em.coordinates.longitude : null,
      accuracy: em.hasLocationFix ? em.coordinates.accuracy : null,
      battery_pct: useTelemetryStore.getState().batteryLevel,
      network_state: app.networkQuality,
      protection_armed: app.protectionArmed,
      status: 'active',
      active_incident_id: currentIncidentId(),
      expires_at: new Date(expiresAt).toISOString(),
    });
    if (error) {
      return { ok: false, reason: 'failed', message: `Could not start live tracking: ${error.message}` };
    }
    const share: ActiveShare = { id, token, expiresAt };
    useLiveShareStore.getState().setShare(share);
    startLoop();
    return { ok: true, link: buildLiveShareLink(share), message: composeShareMessage(share) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: 'failed', message: `Could not start live tracking: ${msg}` };
  }
}

/**
 * Stops sharing. Local updates stop immediately; the server row is wiped (no location, phone or route) and marked
 * ended. If that write cannot reach the server it is persisted and retried (returns false so the UI can say so).
 */
export async function stopLiveShare(): Promise<boolean> {
  const share = useLiveShareStore.getState().share;
  if (!share) return true;
  await stopLocal();
  const store = useLiveShareStore.getState();
  store.addPendingEnd(share.id);
  const ok = await endOnServer(share.id);
  if (ok) useLiveShareStore.getState().clearPendingEnd(share.id);
  return ok;
}
