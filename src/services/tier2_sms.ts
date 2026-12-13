import { Platform } from 'react-native';
import * as SMS from 'expo-sms';
import { env } from '../config/env';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore, NAME_NOT_PROVIDED } from '../stores/useProfileStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { triggerTier3BleMesh } from './tier3_ble_mesh';
import { hasNativeSmsPermission, isNativeSmsAvailable, sendDirectSms } from '../../modules/pulsetrack-sms';

export function compileCompressedSmsPayload(familyLink?: string | null): string {
  const { coordinates, hasLocationFix } = useEmergencyStore.getState();
  const { fullName, phoneNumber, bloodGroup } = useProfileStore.getState();
  const { batteryLevel } = useTelemetryStore.getState();

  const loc = hasLocationFix
    ? `${coordinates.latitude.toFixed(5)},${coordinates.longitude.toFixed(5)}`
    : 'GPS_PENDING';
  const batt = batteryLevel !== null ? `${batteryLevel}%` : 'BATT?';
  const name = fullName.trim() || NAME_NOT_PROVIDED;
  const ph = phoneNumber.trim() ? ` (${phoneNumber.trim()})` : '';
  const bg = bloodGroup ? `|Blood:${bloodGroup}` : '';
  const linkPart = familyLink ? `\nTrack live: ${familyLink}` : '';

  return `SOS|${loc}|${batt}|${name}${ph}${bg}${linkPart}`;
}

export async function triggerTier2SmsFallback(
  overrideLink?: string | null,
  forceComposer = false
): Promise<boolean> {
  const emergencyStore = useEmergencyStore.getState();
  const { contacts } = useProfileStore.getState();

  emergencyStore.setActiveTier('tier2_sms');
  emergencyStore.setDelivery({ sms: 'pending' });

  const link = overrideLink ?? emergencyStore.familyLink;
  const payload = compileCompressedSmsPayload(link);

  const contactPhones = contacts.map((c) => c.phone).filter(Boolean);
  const recipients = contactPhones.length > 0 ? contactPhones : [env.emergencyDispatchPhone];
  const afterSmsFailure = () => (Platform.OS === 'android' ? triggerTier3BleMesh() : false);

  try {
    // Android EAS build: silent SMS through the SIM. SEND_SMS is requested during onboarding, never mid-emergency.
    if (Platform.OS === 'android' && !forceComposer && isNativeSmsAvailable() && hasNativeSmsPermission()) {
      try {
        const results = await sendDirectSms(recipients, payload);
        const sent = results.filter((r) => r.status === 'sent');
        const failed = results.filter((r) => r.status === 'failed');
        if (sent.length > 0) {
          emergencyStore.setDelivery({ sms: 'ok' });
          emergencyStore.addTimelineEvent({
            label: `Offline SMS sent to ${sent.length}/${results.length} contact(s)`,
            detail: failed.length ? `Failed: ${failed.map((f) => `${f.phone} ${f.error ?? ''}`).join('; ').slice(0, 140)}` : 'Handed to the carrier (not a delivery receipt)',
            source: 'fallback',
            status: failed.length ? 'warn' : 'ok',
          });
          return true;
        }
        if (results.some((r) => r.status === 'unconfirmed')) {
          emergencyStore.setDelivery({ sms: 'pending' }); // no status from the radio: do not claim success
          return true;
        }
        emergencyStore.addTimelineEvent({
          label: 'Silent SMS failed',
          detail: failed.map((f) => f.error ?? 'unknown').join('; ').slice(0, 140),
          source: 'fallback',
          status: 'warn',
        });
      } catch (e) {
        console.warn('[PulseTrack SMS] Native SMS error:', e);
      }
    }

    // Stealth Mode never opens a visible composer: record the failure and move on to the BLE beacon.
    if (useEmergencyStore.getState().isStealthMode) {
      emergencyStore.setDelivery({ sms: 'failed' });
      return afterSmsFailure();
    }

    // iOS, Expo Go, or Android without the native module / permission: the user finishes sending in the composer.
    const isAvailable = await SMS.isAvailableAsync();
    if (!isAvailable) {
      emergencyStore.setDelivery({ sms: 'unavailable' });
      return afterSmsFailure();
    }

    const { result } = await SMS.sendSMSAsync(recipients, payload);
    if (result === 'sent') {
      emergencyStore.setDelivery({ sms: 'ok' });
      return true;
    }
    if (result === 'unknown') {
      emergencyStore.setDelivery({ sms: 'pending' });
      return true;
    }

    emergencyStore.setDelivery({ sms: 'failed' });
    return afterSmsFailure();
  } catch (error) {
    console.warn('[PulseTrack SMS] Tier 2 error:', error);
    emergencyStore.setDelivery({ sms: 'failed' });
    return afterSmsFailure();
  }
}
