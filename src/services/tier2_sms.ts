import { Platform, NativeModules, PermissionsAndroid } from 'react-native';
import * as SMS from 'expo-sms';
import { env } from '../config/env';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore, NAME_NOT_PROVIDED } from '../stores/useProfileStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { triggerTier3BleMesh } from './tier3_ble_mesh';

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

  try {
    // Android automatic silent offline SMS via native SmsManager (when present in Android build)
    if (Platform.OS === 'android' && !forceComposer) {
      const nativeSms =
        NativeModules.PulseTrackSmsManager?.sendDirectSms ||
        NativeModules.ExpoAndroidSmsSender?.sendSms;

      if (nativeSms) {
        const perm = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.SEND_SMS);
        if (perm === PermissionsAndroid.RESULTS.GRANTED) {
          for (const phone of recipients) {
            await nativeSms(phone, payload);
          }
          emergencyStore.setDelivery({ sms: 'ok' });
          return true;
        }
      }
    }

    // Manual SMS composer (iOS always, or Android fallback)
    const isAvailable = await SMS.isAvailableAsync();
    if (!isAvailable) {
      emergencyStore.setDelivery({ sms: 'unavailable' });
      return Platform.OS === 'android' ? triggerTier3BleMesh() : false;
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
    return Platform.OS === 'android' ? triggerTier3BleMesh() : false;
  } catch (error) {
    console.warn('[PulseTrack SMS] Tier 2 error:', error);
    emergencyStore.setDelivery({ sms: 'failed' });
    return Platform.OS === 'android' ? triggerTier3BleMesh() : false;
  }
}
