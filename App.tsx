import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RootNavigator } from './src/navigation/RootNavigator';
import { useAppStore } from './src/stores/useAppStore';
import { useProfileStore } from './src/stores/useProfileStore';
import { useEmergencyStore } from './src/stores/useEmergencyStore';
import { telemetryService } from './src/services/telemetry';
import { bleMeshService } from './src/services/tier3_ble_mesh';
import { startOutboxWatcher } from './src/services/outbox';
import { startLocationHeartbeat } from './src/services/locationHeartbeat';
import { syncProfileIfNeeded } from './src/services/profileSync';

const PROFILE_SYNC_RETRY_MS = 60_000;

export default function App() {
  const theme = useAppStore((state) => state.theme);
  const isStealthMode = useEmergencyStore((state) => state.isStealthMode);
  const isBackgroundMonitoring = useAppStore((state) => state.isBackgroundMonitoring);
  const onboardingCompleted = useProfileStore((state) => state.onboardingCompleted);
  const profileRevision = useProfileStore((state) => state.profileRevision);
  const profileHydrated = useProfileStore((state) => state.hasHydrated);

  useEffect(() => startOutboxWatcher(), []);
  useEffect(() => startLocationHeartbeat(), []);

  useEffect(() => {
    if (!profileHydrated) return;
    void syncProfileIfNeeded();
    const interval = setInterval(() => {
      void syncProfileIfNeeded();
    }, PROFILE_SYNC_RETRY_MS);
    return () => clearInterval(interval);
  }, [profileHydrated, profileRevision]);

  useEffect(() => {
    if (!onboardingCompleted || !isBackgroundMonitoring) return;
    void telemetryService.start();
    void bleMeshService.startScanning(false);
    return () => {
      telemetryService.stop();
      bleMeshService.stopScanning();
    };
  }, [onboardingCompleted, isBackgroundMonitoring]);

  return (
    <SafeAreaProvider>
      <StatusBar style={theme === 'light' && !isStealthMode ? 'dark' : 'light'} />
      <RootNavigator />
    </SafeAreaProvider>
  );
}
