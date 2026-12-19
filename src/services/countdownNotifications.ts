import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

/**
 * Notifications for a countdown that is running while PulseTrack is not on screen. JS timers stop shortly after
 * the app is suspended, so the phone itself has to tell the person. Two notifications:
 *   1. now:      "SOS countdown started, open to cancel"
 *   2. deadline: "Countdown ended, open PulseTrack"  (scheduled by the OS, so it fires even with JS frozen)
 * The second never claims an SOS was sent: when JS is frozen nothing has been sent from this phone yet (the
 * server's dead-man's switch may already have it, and PulseTrack reports that when it reopens).
 * Callers must not call this in Stealth Mode: a lit notification would expose the alert.
 */

const CHANNEL_ID = 'pulsetrack-countdown';
const STARTED_TAG = 'pulsetrack-countdown-started';
const ENDED_TAG = 'pulsetrack-countdown-ended';

let channelReady = false;
let posted = false;

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android' || channelReady) return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'SOS countdown',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 400, 250, 400],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: false,
  });
  channelReady = true;
}

/** Posts the "started" notification immediately and schedules the "ended" one for `deadlineAt` (epoch ms). */
export async function postCountdownNotifications(deadlineAt: number): Promise<void> {
  if (posted) return;
  posted = true; // set first: a quick resume must still cancel what is being scheduled
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return; // honest no-op: the permission is asked for during onboarding
    await ensureChannel();
    if (!posted) return; // cancelled while the channel was being created
    await Notifications.scheduleNotificationAsync({
      identifier: STARTED_TAG,
      content: {
        title: 'SOS countdown started',
        body: 'Open PulseTrack to cancel.',
        sound: true,
        priority: Notifications.AndroidNotificationPriority.HIGH,
      },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
    });
    if (deadlineAt > Date.now() + 1000) {
      await Notifications.scheduleNotificationAsync({
        identifier: ENDED_TAG,
        content: {
          title: 'Countdown ended',
          body: 'Open PulseTrack.',
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(deadlineAt),
          ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
        },
      });
    }
    if (!posted) await cancelCountdownNotifications(); // cancelled mid-flight: remove what just got scheduled
  } catch (err) {
    if (__DEV__) console.warn('[countdown] notification failed:', err);
  }
}

/** Removes both notifications (aborted, dispatched, or the app is back on screen). Safe to call any time. */
export async function cancelCountdownNotifications(): Promise<void> {
  posted = false;
  for (const id of [STARTED_TAG, ENDED_TAG]) {
    try {
      await Notifications.cancelScheduledNotificationAsync(id);
    } catch {
      /* not scheduled */
    }
    try {
      await Notifications.dismissNotificationAsync(id);
    } catch {
      /* not shown */
    }
  }
}
