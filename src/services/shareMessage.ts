import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore } from '../stores/useProfileStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import {
  formatShareMessage,
  trimMedical,
  MEDICAL_MAX_CHARS,
  MEDICAL_MAX_CHARS_SMS,
  SHARE_HEADERS,
  type ShareKind,
} from './shareFormat';

export type { ShareKind } from './shareFormat';
export { formatShareMessage, trimMedical, MEDICAL_MAX_CHARS, MEDICAL_MAX_CHARS_SMS } from './shareFormat';

/**
 * The one place that words what PulseTrack sends to people: Home "Share Tracking", the SOS "Share Live Link"
 * and the SMS fallback all build their text here, so every channel carries the same fields. Fields with no
 * value are omitted (never "Unknown" / "Not set"). The server-side twin lives in the notify-contacts function.
 */

/** Snapshots the profile / GPS / battery stores into the message for one channel. */
export function buildShareMessage(kind: ShareKind, link: string | null): string {
  const profile = useProfileStore.getState();
  const em = useEmergencyStore.getState();
  const battery = useTelemetryStore.getState().batteryLevel;
  const fix = em.hasLocationFix ? em.coordinates : null;

  return formatShareMessage(
    {
      header: SHARE_HEADERS[kind],
      name: profile.fullName.trim(),
      age: profile.age,
      blood: profile.bloodGroup,
      medical: trimMedical(profile.medicalNotes, kind === 'sms' ? MEDICAL_MAX_CHARS_SMS : MEDICAL_MAX_CHARS),
      latitude: fix ? fix.latitude : null,
      longitude: fix ? fix.longitude : null,
      accuracyM: fix?.accuracy ?? null,
      batteryPct: battery,
      link,
    },
    kind
  );
}

// ---- One-time privacy notice before the first Home share --------------------------------------------------

export const SHARE_PRIVACY_NOTICE =
  'The message includes your name, age, blood group and medical notes, and stays in that chat after the link expires.';

const NOTICE_KEY = 'pulsetrack.shareNoticeSeen.v1';

export async function hasSeenShareNotice(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(NOTICE_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function markShareNoticeSeen(): Promise<void> {
  try {
    await AsyncStorage.setItem(NOTICE_KEY, '1');
  } catch {
    /* worst case the notice shows once more */
  }
}
