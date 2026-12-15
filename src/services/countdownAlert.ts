import { Platform, Vibration } from 'react-native';
import { setAudioModeAsync } from 'expo-audio';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { audioMonitor } from './audioMonitor';

/**
 * Repeating vibration for the false-alarm countdown, so an accidental trigger in a pocket is noticed at once.
 *
 * iOS silences vibration and system haptics while the app is recording audio, and the passive audio meter keeps
 * a recorder running. So when a countdown starts: App.tsx pauses the meter (audioShouldRun), we wait for it to
 * release the recorder, switch the audio session to playback-only, and only then does the 1 s pulse reach the
 * motor (pulses fired before that are muted by iOS, which is harmless). Stealth Mode stays completely silent.
 * The meter re-arms its own session when it restarts after the countdown.
 */

const PULSE_MS = 1000;
const IDLE_WAIT_MS = 1500;

let pulseTimer: ReturnType<typeof setInterval> | null = null;
let running = false;

function stopPulse(): void {
  if (pulseTimer) clearInterval(pulseTimer);
  pulseTimer = null;
  running = false;
  Vibration.cancel();
}

async function prepareAudioSession(): Promise<void> {
  try {
    await Promise.race([audioMonitor.whenIdle(), new Promise((r) => setTimeout(r, IDLE_WAIT_MS))]);
    // Also stops any recorder still holding the iOS input, which is what mutes vibration.
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
  } catch {
    /* vibration is best effort; the countdown itself never depends on it */
  }
}

function startPulse(): void {
  if (running) return;
  running = true;
  void prepareAudioSession();
  if (Platform.OS === 'android') {
    // 0 ms wait, 400 ms on, 600 ms off, repeating natively (keeps pulsing even if JS timers are throttled).
    Vibration.vibrate([0, 400, 600], true);
    return;
  }
  // iOS ignores durations and patterns: one system vibration per call.
  Vibration.vibrate();
  pulseTimer = setInterval(() => Vibration.vibrate(), PULSE_MS);
}

/** Starts watching the store for a running countdown. Returns the unsubscribe. */
export function startCountdownAlert(): () => void {
  const sync = () => {
    const em = useEmergencyStore.getState();
    const shouldPulse = em.abortCountdownSec !== null && !em.isStealthMode;
    if (shouldPulse) startPulse();
    else if (running) stopPulse();
  };
  const unsub = useEmergencyStore.subscribe(sync);
  sync();
  return () => {
    unsub();
    stopPulse();
  };
}
