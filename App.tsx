import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RootNavigator } from './src/navigation/RootNavigator';
import { useAppStore, CHECK_IN_WINDOW_MS } from './src/stores/useAppStore';
import { useProfileStore } from './src/stores/useProfileStore';
import { useEmergencyStore } from './src/stores/useEmergencyStore';
import { telemetryService } from './src/services/telemetry';
import { audioMonitor } from './src/services/audioMonitor';
import { startOutboxWatcher } from './src/services/outbox';
import { startLocationHeartbeat } from './src/services/locationHeartbeat';
import { syncProfileIfNeeded } from './src/services/profileSync';
import { initLiveShare } from './src/services/liveShareService';
import { startCountdownAlert } from './src/services/countdownAlert';
import { startCountdownController } from './src/services/countdownController';

const PROFILE_SYNC_RETRY_MS = 60_000;

export default function App() {
  const theme = useAppStore((state) => state.theme);
  const isStealthMode = useEmergencyStore((state) => state.isStealthMode);
  const isBackgroundMonitoring = useAppStore((state) => state.isBackgroundMonitoring);
  const protectionArmed = useAppStore((state) => state.protectionArmed);
  const isEmergencyActive = useEmergencyStore((state) => state.isEmergencyActive);
  const isCountdownRunning = useEmergencyStore((state) => state.abortCountdownSec !== null);
  const isSirenRinging = useEmergencyStore((state) => state.isSirenRinging);
  const onboardingCompleted = useProfileStore((state) => state.onboardingCompleted);
  const profileRevision = useProfileStore((state) => state.profileRevision);
  const profileHydrated = useProfileStore((state) => state.hasHydrated);

  useEffect(() => startOutboxWatcher(), []);
  useEffect(() => startLocationHeartbeat(), []);
  useEffect(() => initLiveShare(), []);
  useEffect(() => startCountdownAlert(), []);
  useEffect(() => startCountdownController(), []);

  useEffect(() => {
    if (!profileHydrated) return;
    void syncProfileIfNeeded();
    const interval = setInterval(() => {
      void syncProfileIfNeeded();
    }, PROFILE_SYNC_RETRY_MS);
    return () => clearInterval(interval);
  }, [profileHydrated, profileRevision]);

  // Core services (GPS, battery, pins) run regardless of the Protection Armed switch.
  useEffect(() => {
    if (!onboardingCompleted || !isBackgroundMonitoring) return;
    void telemetryService.start();
    return () => {
      telemetryService.stop();
    };
  }, [onboardingCompleted, isBackgroundMonitoring]);

  // Automatic triggers: accelerometer impact detection follows the master Armed switch.
  const motionShouldRun = onboardingCompleted && isBackgroundMonitoring && protectionArmed;
  useEffect(() => {
    if (!motionShouldRun) return;
    telemetryService.startMotion();
    return () => telemetryService.stopMotion();
  }, [motionShouldRun]);

  // App-wide loud-audio monitor. Paused during an active SOS (the SOS recorder owns the mic) and while the
  // siren rings (it would hear itself, and the siren switches the iOS audio session to playback-only).
  // It is also paused during the abort countdown: a recorder running on iOS mutes the countdown vibration.
  const audioShouldRun =
    onboardingCompleted &&
    isBackgroundMonitoring &&
    protectionArmed &&
    !isEmergencyActive &&
    !isSirenRinging &&
    !isCountdownRunning;
  useEffect(() => {
    audioMonitor.setEnabled(audioShouldRun);
  }, [audioShouldRun]);

  // Wall-clock ticker: check-in deadline and timed Protection pause. Lives here (not in a screen component) so
  // both keep working whichever screen is open.
  useEffect(() => {
    if (!onboardingCompleted) return;
    const interval = setInterval(() => {
      const now = Date.now();
      const app = useAppStore.getState();

      if (!app.protectionArmed && app.protectionPausedUntil !== null && now >= app.protectionPausedUntil) {
        app.setProtectionArmed(true);
      }

      if (app.checkInTimerEnabled && app.checkInDeadlineAt !== null && now >= app.checkInDeadlineAt) {
        useEmergencyStore.getState().startAbortCountdown('AUTO_DEPLOY_TIMEOUT', 10);
        useAppStore.setState({ checkInDeadlineAt: now + CHECK_IN_WINDOW_MS });
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [onboardingCompleted]);

  return (
    <SafeAreaProvider>
      <StatusBar style={theme === 'light' && !isStealthMode ? 'dark' : 'light'} />
      <RootNavigator />
    </SafeAreaProvider>
  );
}
