import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useProfileStore, NAME_NOT_PROVIDED } from '../stores/useProfileStore';

const RESCUER_NOTIF_ID = 'pulsetrack-lockscreen-rescuer-card';
const CHANNEL_ID = 'pulsetrack-emergency-beacon';

/**
 * On Android: pins a persistent, high-priority lock-screen Rescuer Info Card
 * (similar to Spotify playback controls) showing Victim Name, Phone, Blood Type,
 * Native Place, and ICE Contacts so rescuers can read medical info even when locked.
 * On iOS: no-op per PRD (no lock-screen card on iOS).
 */
export async function showAndroidLockScreenCard(alertId: string): Promise<void> {
  if (Platform.OS !== 'android') return;

  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'PulseTrack Emergency Beacon',
      importance: Notifications.AndroidImportance.MAX,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: true,
      sound: null,
      vibrationPattern: [0, 250, 250, 250],
    });

    const p = useProfileStore.getState();
    const name = p.fullName.trim() || NAME_NOT_PROVIDED;
    const phone = p.phoneNumber.trim() || 'No phone';
    const bg = p.bloodGroup ?? 'Unknown';
    const agePart = p.age !== null ? ` · Age ${p.age}` : '';
    const place = p.nativePlace.trim() || 'Not specified';
    const ice = p.contacts[0]
      ? `${p.contacts[0].name} (${p.contacts[0].phone})`
      : 'None saved';

    await Notifications.scheduleNotificationAsync({
      identifier: RESCUER_NOTIF_ID,
      content: {
        title: `SOS ACTIVE (${alertId}) — ${name}${agePart} · Blood: ${bg}`,
        body: `Phone: ${phone} | Native: ${place} | ICE: ${ice}`,
        sticky: true,
        autoDismiss: false,
        priority: Notifications.AndroidNotificationPriority.MAX,
        color: '#DC2626',
      },
      trigger: null,
    });
  } catch (e) {
    console.warn('[PulseTrack LockCard] Notification error:', e);
  }
}

export async function dismissAndroidLockScreenCard(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.dismissNotificationAsync(RESCUER_NOTIF_ID);
  } catch {
    /* ignore */
  }
}
