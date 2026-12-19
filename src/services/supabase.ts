import 'react-native-url-polyfill/auto';
import { AppState } from 'react-native';
import { createClient, type Session } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { env, isBackendConfigured } from '../config/env';
import type {
  ContactNotification,
  DispatchedHelpline,
  EmergencyContact,
  IncidentPrivate,
  IncidentPublic,
  NearbyPin,
} from '../types';

const UNCONFIGURED_URL = 'https://unconfigured.invalid';

export const supabase = createClient(
  isBackendConfigured ? env.supabaseUrl : UNCONFIGURED_URL,
  isBackendConfigured ? env.supabasePublishableKey : 'unconfigured',
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
    realtime: { params: { eventsPerSecond: 3 } },
  }
);

if (isBackendConfigured) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}

export class BackendNotConfiguredError extends Error {
  constructor() {
    super('Supabase is not configured: set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
    this.name = 'BackendNotConfiguredError';
  }
}

let pendingSignIn: Promise<Session> | null = null;

export async function ensureSession(): Promise<Session> {
  if (!isBackendConfigured) throw new BackendNotConfiguredError();

  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session;

  if (!pendingSignIn) {
    pendingSignIn = (async () => {
      const { data: signIn, error } = await supabase.auth.signInAnonymously();
      if (error || !signIn.session) {
        throw error ?? new Error('Anonymous sign-in returned no session. Enable Anonymous Sign-ins in Supabase Auth > Providers.');
      }
      return signIn.session;
    })().finally(() => {
      pendingSignIn = null;
    });
  }
  return pendingSignIn;
}

export type WriteResult =
  | { kind: 'ok' }
  | { kind: 'retry'; message: string }
  | { kind: 'permanent'; message: string }
  | { kind: 'blocked'; message: string };

interface ErrorLike {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
}

const PG_UNIQUE_VIOLATION = '23505';

export function classifyError(err: ErrorLike, status?: number): WriteResult {
  const message = err.message ?? 'Unknown error';
  if (err instanceof BackendNotConfiguredError || err.name === 'BackendNotConfiguredError') {
    return { kind: 'blocked', message };
  }
  const http = status ?? err.status ?? 0;
  const looksLikeNetwork =
    http === 0 ||
    /network request failed|failed to fetch|network error|timeout|timed out|fetch/i.test(message) ||
    err.name === 'AuthRetryableFetchError';
  if (looksLikeNetwork) return { kind: 'retry', message };
  if (http === 401 || err.code === 'PGRST301' || /jwt/i.test(message)) {
    return { kind: 'retry', message };
  }
  if (http === 408 || http === 429 || http >= 500) return { kind: 'retry', message };
  return { kind: 'permanent', message: `${err.code ?? http}: ${message}` };
}

export type IncidentPublicInsert = Pick<
  IncidentPublic,
  | 'victim_phone'
  | 'victim_name'
  | 'latitude'
  | 'longitude'
  | 'altitude'
  | 'accuracy'
  | 'battery_pct'
  | 'impact_g'
  | 'audio_db'
  | 'network_state'
  | 'mode'
  | 'trigger_reason'
  | 'transmission_tier'
  | 'trapped_count'
  | 'route_start'
  | 'route_destination'
  | 'route_planned'
  | 'route_deviated'
  | 'trigger_peak_ms2'
  | 'trigger_peak_db'
> & {
  /** `pending_confirmation` = locked pre-alert written at countdown t=0; omitted/`active` = direct SOS. */
  status?: 'active' | 'pending_confirmation';
};

export type IncidentPrivateInsert = Pick<
  IncidentPrivate,
  'victim_name' | 'victim_phone' | 'age' | 'blood_group' | 'native_place' | 'medical_notes' | 'ice_contacts'
>;

export interface FamilyLinkInsert {
  id: string;
  token_hash: string;
  expires_at: string;
}

export interface IncidentWriteJob {
  incidentId: string;
  publicRow: IncidentPublicInsert;
  privateRow: IncidentPrivateInsert;
  familyLinks: FamilyLinkInsert[];
}

export async function writeIncident(job: IncidentWriteJob): Promise<WriteResult> {
  try {
    const session = await ensureSession();
    const uid = session.user.id;

    // Attempt full v2 insert first; if v2 migration hasn't been applied yet, fall back to v1 columns cleanly!
    let pub = await supabase
      .from('incidents_public')
      .insert({ id: job.incidentId, user_id: uid, ...job.publicRow });

    if (pub.error && pub.error.code === 'PGRST204') {
      pub = await supabase.from('incidents_public').insert({
        id: job.incidentId,
        user_id: uid,
        latitude: job.publicRow.latitude,
        longitude: job.publicRow.longitude,
        altitude: job.publicRow.altitude,
        accuracy: job.publicRow.accuracy,
        battery_pct: job.publicRow.battery_pct,
        impact_g: job.publicRow.impact_g,
        audio_db: job.publicRow.audio_db,
        mode: job.publicRow.mode,
        trigger_reason: job.publicRow.trigger_reason,
        transmission_tier: job.publicRow.transmission_tier,
        trapped_count: job.publicRow.trapped_count,
      });
    }

    if (pub.error && pub.error.code !== PG_UNIQUE_VIOLATION) {
      return classifyError(pub.error, pub.status);
    }

    let priv = await supabase
      .from('incidents_private')
      .insert({ incident_id: job.incidentId, user_id: uid, ...job.privateRow });

    if (priv.error && priv.error.code === 'PGRST204') {
      priv = await supabase.from('incidents_private').insert({
        incident_id: job.incidentId,
        user_id: uid,
        victim_name: job.privateRow.victim_name,
        blood_group: job.privateRow.blood_group,
        medical_notes: job.privateRow.medical_notes,
        ice_contacts: job.privateRow.ice_contacts,
      });
    }

    if (priv.error && priv.error.code !== PG_UNIQUE_VIOLATION) {
      return classifyError(priv.error, priv.status);
    }

    for (const link of job.familyLinks) {
      const res = await supabase.from('family_links').insert({
        id: link.id,
        incident_id: job.incidentId,
        user_id: uid,
        token_hash: link.token_hash,
        expires_at: link.expires_at,
      });
      if (res.error && res.error.code !== PG_UNIQUE_VIOLATION) {
        return classifyError(res.error, res.status);
      }
    }

    // AI triage + contact notification are started server-side by the incidents_public activation trigger
    // (pending_confirmation rows are triaged only once they become active).

    return { kind: 'ok' };
  } catch (err) {
    return classifyError(err as ErrorLike);
  }
}

/** pending_confirmation -> active. Idempotent: already-active (e.g. promoted by the dead-man's switch) is success. */
export async function confirmIncidentRemote(incidentId: string): Promise<WriteResult> {
  try {
    await ensureSession();
    const { data, error, status } = await supabase.rpc('confirm_my_incident', { p_incident_id: incidentId });
    if (error) return classifyError(error, status);
    const result = data as RpcResult | null;
    if (result?.success) return { kind: 'ok' };
    if (result?.code === 'NOT_FOUND' || result?.code === 'UNAUTHENTICATED') {
      return { kind: 'retry', message: 'Incident not synced yet' };
    }
    return { kind: 'permanent', message: result?.code ?? 'confirm_my_incident failed' };
  } catch (err) {
    return classifyError(err as ErrorLike);
  }
}

/** pending_confirmation -> aborted (or the 120 s device-lost grace abort). Too-late aborts are not errors. */
export async function abortIncidentRemote(incidentId: string): Promise<WriteResult> {
  try {
    await ensureSession();
    const { data, error, status } = await supabase.rpc('abort_my_incident', { p_incident_id: incidentId });
    if (error) return classifyError(error, status);
    const result = data as RpcResult | null;
    if (result?.success || result?.code === 'NOT_PENDING') return { kind: 'ok' };
    if (result?.code === 'NOT_FOUND' || result?.code === 'UNAUTHENTICATED') {
      return { kind: 'retry', message: 'Incident not synced yet' };
    }
    return { kind: 'permanent', message: result?.code ?? 'abort_my_incident failed' };
  } catch (err) {
    return classifyError(err as ErrorLike);
  }
}

export type IncidentRemoteStatus =
  | { kind: 'found'; status: string; deviceLost: boolean }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

/**
 * What the server currently says about one of this phone's own incidents (RLS lets the owner read it). Used when
 * the app returns after a long background gap, to learn whether the dead-man's switch already promoted the alert.
 */
export async function fetchIncidentStatusRemote(incidentId: string): Promise<IncidentRemoteStatus> {
  if (!isBackendConfigured) return { kind: 'error', message: 'Backend not configured' };
  try {
    await ensureSession();
    const { data, error } = await supabase
      .from('incidents_public')
      .select('status, device_lost')
      .eq('id', incidentId)
      .maybeSingle();
    if (error) return { kind: 'error', message: error.message };
    if (!data) return { kind: 'missing' };
    return { kind: 'found', status: String(data.status), deviceLost: data.device_lost === true };
  } catch (err) {
    return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchContactNotifications(incidentId: string): Promise<ContactNotification[]> {
  if (!isBackendConfigured) return [];
  try {
    await ensureSession();
    const { data, error } = await supabase
      .from('contact_notifications')
      .select('*')
      .eq('incident_id', incidentId)
      .order('created_at', { ascending: true });
    if (error || !data) return [];
    return data as ContactNotification[];
  } catch {
    return [];
  }
}

export async function resolveIncidentRemote(incidentId: string): Promise<WriteResult> {
  try {
    await ensureSession();
    // Within 120 s of the dead-man's switch promoting this incident (device_lost), closing it is a
    // "False alarm, I am safe" abort that also notifies the contacts. For any other incident this is a no-op.
    const abort = await supabase.rpc('abort_my_incident', { p_incident_id: incidentId });
    const abortResult = abort.data as (RpcResult & { status?: string }) | null;
    if (!abort.error && abortResult?.success) return { kind: 'ok' };

    const { data, error, status } = await supabase.rpc('resolve_my_incident', {
      p_incident_id: incidentId,
    });
    if (error) return classifyError(error, status);
    const result = data as { success: boolean; code?: string } | null;
    if (result && (result.success || result.code === 'NOT_OPEN')) return { kind: 'ok' };
    return { kind: 'permanent', message: result?.code ?? 'resolve_my_incident failed' };
  } catch (err) {
    return classifyError(err as ErrorLike);
  }
}

interface RpcResult {
  success?: boolean;
  code?: string;
}

/**
 * Silently escalates an incident to duress. Idempotent. NOT_FOUND (the incident row has not been written yet)
 * is a retry, never a success, so the flag can't be lost when the phone is offline.
 */
export async function flagDuressRemote(incidentId: string): Promise<WriteResult> {
  try {
    await ensureSession();
    const { data, error, status } = await supabase.rpc('flag_duress_incident', {
      p_incident_id: incidentId,
    });
    if (error) return classifyError(error, status);
    const result = data as RpcResult | null;
    if (result?.success) return { kind: 'ok' };
    if (result?.code === 'NOT_FOUND') return { kind: 'retry', message: 'Incident not synced yet' };
    if (result?.code === 'NOT_OPEN') return { kind: 'ok' }; // already resolved/rescued: nothing left to escalate
    return { kind: 'permanent', message: result?.code ?? 'flag_duress_incident failed' };
  } catch (err) {
    return classifyError(err as ErrorLike);
  }
}

export interface LocationHeartbeat {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  battery: number | null;
}

export type LocationWriteResult = WriteResult | { kind: 'closed' };

/** Live location + battery heartbeat while an SOS (or silent duress) is active. */
export async function updateIncidentLocationRemote(
  incidentId: string,
  hb: LocationHeartbeat
): Promise<LocationWriteResult> {
  try {
    await ensureSession();
    const { data, error, status } = await supabase.rpc('update_my_incident_location', {
      p_incident_id: incidentId,
      p_latitude: hb.latitude,
      p_longitude: hb.longitude,
      p_accuracy: hb.accuracy,
      p_altitude: hb.altitude,
      p_battery: hb.battery,
    });
    if (error) return classifyError(error, status);
    const result = data as RpcResult | null;
    if (result?.success) return { kind: 'ok' };
    if (result?.code === 'NOT_OPEN' || result?.code === 'NOT_FOUND') return { kind: 'closed' };
    return { kind: 'permanent', message: result?.code ?? 'update_my_incident_location failed' };
  } catch (err) {
    return classifyError(err as ErrorLike);
  }
}

export async function fetchNearbyPinsRemote(latitude: number, longitude: number): Promise<NearbyPin[]> {
  if (!isBackendConfigured) return [];
  try {
    const { data, error } = await supabase.rpc('get_nearby_pulsetrack_pins', {
      p_latitude: latitude,
      p_longitude: longitude,
      p_radius_km: 5,
    });
    if (error || !data) return [];
    return data as NearbyPin[];
  } catch {
    return [];
  }
}

export async function fetchDispatchedHelplines(incidentId: string): Promise<DispatchedHelpline[]> {
  if (!isBackendConfigured) return [];
  try {
    await ensureSession();
    const { data, error } = await supabase
      .from('incident_dispatches')
      .select('*')
      .eq('incident_id', incidentId)
      .order('created_at', { ascending: false });
    if (error || !data) return [];
    return data as DispatchedHelpline[];
  } catch {
    return [];
  }
}

export interface ProfileSyncPayload {
  phoneNumber: string;
  fullName: string;
  age: number | null;
  bloodGroup: string | null;
  nativePlace: string | null;
  medicalNotes: string | null;
  contacts: EmergencyContact[];
}

export async function syncProfileRemote(payload: ProfileSyncPayload): Promise<WriteResult> {
  try {
    const session = await ensureSession();
    const uid = session.user.id;

    let profileRes = await supabase.from('user_profiles').upsert(
      {
        user_id: uid,
        phone: payload.phoneNumber || null,
        full_name: payload.fullName,
        age: payload.age,
        blood_group: payload.bloodGroup,
        native_place: payload.nativePlace,
        medical_notes: payload.medicalNotes,
      },
      { onConflict: 'user_id' }
    );

    if (profileRes.error && profileRes.error.code === 'PGRST204') {
      profileRes = await supabase.from('user_profiles').upsert(
        {
          user_id: uid,
          full_name: payload.fullName,
          blood_group: payload.bloodGroup,
          medical_notes: payload.medicalNotes,
        },
        { onConflict: 'user_id' }
      );
    }

    if (profileRes.error) return classifyError(profileRes.error, profileRes.status);

    if (payload.contacts.length > 0) {
      const upsertRes = await supabase.from('emergency_contacts').upsert(
        payload.contacts.map((c) => ({
          id: c.id,
          user_id: uid,
          name: c.name,
          relationship: c.relationship || null,
          phone: c.phone,
        })),
        { onConflict: 'id' }
      );
      if (upsertRes.error) return classifyError(upsertRes.error, upsertRes.status);
    }

    const keepIds = payload.contacts.map((c) => c.id);
    let del = supabase.from('emergency_contacts').delete().eq('user_id', uid);
    if (keepIds.length > 0) {
      del = del.not('id', 'in', `(${keepIds.join(',')})`);
    }
    const delRes = await del;
    if (delRes.error) return classifyError(delRes.error, delRes.status);

    return { kind: 'ok' };
  } catch (err) {
    return classifyError(err as ErrorLike);
  }
}
