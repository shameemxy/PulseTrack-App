import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import { isBackendConfigured } from '../config/env';
import { useProfileStore, normalizePhone } from '../stores/useProfileStore';
import { useMeshStore } from '../stores/useMeshStore';
import { supabase, ensureSession } from './supabase';
import { dedupeKey, type BeaconPacket } from './blePacket';

/** originHash = first 6 bytes of SHA-256("pulsetrack-origin:" + normalized phone), as 12 hex chars. */
export async function computeOriginHash(fallbackSeed: string): Promise<string> {
  const phone = normalizePhone(useProfileStore.getState().phoneNumber.trim());
  const seed = phone ? `pulsetrack-origin:${phone}` : `pulsetrack-origin:uid:${fallbackSeed}`;
  const hex = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, seed, {
    encoding: Crypto.CryptoEncoding.HEX,
  });
  return hex.slice(0, 12);
}

interface Seen {
  lastAttemptAt: number;
  relayed: boolean;
  inFlight: boolean;
}

const seen = new Map<string, Seen>();
const RETRY_AFTER_MS = 20_000;
const RELAYED_TTL_MS = 10 * 60_000;
let ownOriginHash: string | null = null;

export function setOwnOriginHash(hash: string | null): void {
  ownOriginHash = hash;
}

async function isOnline(): Promise<boolean> {
  const s = await NetInfo.fetch();
  return s.isConnected === true && s.isInternetReachable !== false;
}

/**
 * Called for every valid beacon sighting. Deduplicates on incidentPrefix + originHash, and relays through the
 * authenticated mesh-relay Edge Function only when this phone is online. A failed attempt is retried on a later
 * sighting (not more often than every 20 s); a successful relay is not repeated for 10 minutes.
 */
export async function handleBeaconSighting(packet: BeaconPacket): Promise<void> {
  if (ownOriginHash && packet.originHash === ownOriginHash) return; // our own beacon
  const key = dedupeKey(packet);
  const now = Date.now();
  const prev = seen.get(key);
  if (prev) {
    if (prev.inFlight) return;
    if (prev.relayed ? now - prev.lastAttemptAt < RELAYED_TTL_MS : now - prev.lastAttemptAt < RETRY_AFTER_MS) return;
  }
  const entry: Seen = { lastAttemptAt: now, relayed: false, inFlight: false };
  seen.set(key, entry);

  if (!isBackendConfigured || !(await isOnline())) return; // stays un-relayed; a later sighting retries

  entry.inFlight = true;
  try {
    await ensureSession();
    const { data, error } = await supabase.functions.invoke('mesh-relay', {
      body: {
        origin_hash: packet.originHash,
        incident_prefix: packet.incidentPrefix,
        latitude: packet.latitude,
        longitude: packet.longitude,
        battery: packet.battery,
        flags: packet.flags,
        minutes_since_trigger: packet.minutesSinceTrigger,
      },
    });
    if (error) throw error;
    if (data?.ok) {
      entry.relayed = true;
      useMeshStore.getState().incrementRelayedCount(); // counts only confirmed server acceptance
    }
  } catch (e) {
    console.warn('[PulseTrack Mesh] relay failed:', e);
  } finally {
    entry.inFlight = false;
    entry.lastAttemptAt = Date.now();
  }
}
