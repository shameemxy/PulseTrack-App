import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppLanguage, AppThemeMode, NetworkQuality, UserProfileMode } from '../types';

export type WatchdogSubMode = 'solo' | 'group';

export interface WatchdogSettings {
  enabled: boolean;
  subMode: WatchdogSubMode;
}

/** Database mode values stay unchanged; the unified Protection screen derives them from its toggles. */
export const deriveActiveProfile = (
  highSensitivity: boolean,
  watchdog: WatchdogSettings
): UserProfileMode => {
  if (watchdog.enabled) return watchdog.subMode === 'group' ? 'travel_multiple' : 'travel_solo';
  if (highSensitivity) return 'disaster';
  return 'default';
};

interface AppState {
  theme: AppThemeMode;
  language: AppLanguage;
  activeProfile: UserProfileMode;
  isBackgroundMonitoring: boolean;
  networkQuality: NetworkQuality;
  /** When on, cancelling an active SOS requires the Safe PIN (kept hashed in secure storage). */
  duressEnabled: boolean;
  /** Opt-in 5-minute auto-deploy check-in timer on the standby screen. */
  checkInTimerEnabled: boolean;
  /** High-Sensitivity (Disaster) toggle: impact x0.85, audio -5 dB, siren + live pins. */
  highSensitivity: boolean;
  /** Route Watchdog toggle plus Solo/Group sub-mode. */
  watchdog: WatchdogSettings;
  /** Shows developer demo tools (e.g. Simulate Off-Route Drift) outside __DEV__ builds. */
  demoToolsEnabled: boolean;
  hasHydrated: boolean;
  setHighSensitivity: (enabled: boolean) => void;
  setWatchdog: (patch: Partial<WatchdogSettings>) => void;
  setDemoToolsEnabled: (enabled: boolean) => void;
  setTheme: (theme: AppThemeMode) => void;
  setLanguage: (lang: AppLanguage) => void;
  setActiveProfile: (profile: UserProfileMode) => void;
  setMonitoringActive: (active: boolean) => void;
  setNetworkQuality: (q: NetworkQuality) => void;
  setDuressEnabled: (enabled: boolean) => void;
  setCheckInTimerEnabled: (enabled: boolean) => void;
  toggleTheme: () => void;
  setHasHydrated: (value: boolean) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      theme: 'light', // Default is Light Mode per PRD
      language: 'English',
      activeProfile: 'default',
      isBackgroundMonitoring: true,
      networkQuality: 'strong',
      duressEnabled: false,
      checkInTimerEnabled: false,
      highSensitivity: false,
      watchdog: { enabled: false, subMode: 'solo' },
      demoToolsEnabled: false,
      hasHydrated: false,
      setHighSensitivity: (highSensitivity) =>
        set((state) => ({
          highSensitivity,
          activeProfile: deriveActiveProfile(highSensitivity, state.watchdog),
        })),
      setWatchdog: (patch) =>
        set((state) => {
          const watchdog = { ...state.watchdog, ...patch };
          return { watchdog, activeProfile: deriveActiveProfile(state.highSensitivity, watchdog) };
        }),
      setDemoToolsEnabled: (demoToolsEnabled) => set({ demoToolsEnabled }),
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      setActiveProfile: (activeProfile) => set({ activeProfile }),
      setMonitoringActive: (isBackgroundMonitoring) => set({ isBackgroundMonitoring }),
      setNetworkQuality: (networkQuality) => set({ networkQuality }),
      setDuressEnabled: (duressEnabled) => set({ duressEnabled }),
      setCheckInTimerEnabled: (checkInTimerEnabled) => set({ checkInTimerEnabled }),
      toggleTheme: () =>
        set((state) => ({
          theme: state.theme === 'light' ? 'dark' : 'light',
        })),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: 'pulsetrack.app.v2',
      version: 4,
      storage: createJSONStorage(() => AsyncStorage),
      // v2 kept a plaintext duress PIN (default 9999) in AsyncStorage and its inverted semantics.
      // Drop it and switch duress off until the user sets a Safe PIN.
      migrate: (persisted, fromVersion) => {
        const state = (persisted ?? {}) as Record<string, unknown>;
        if (fromVersion < 3) {
          delete state.duressPin;
          state.duressEnabled = false;
          state.checkInTimerEnabled = false;
        }
        if (fromVersion < 4) {
          state.highSensitivity = false;
          state.watchdog = { enabled: false, subMode: 'solo' };
          state.demoToolsEnabled = false;
        }
        return state as never;
      },
      partialize: (state) => ({
        theme: state.theme,
        language: state.language,
        isBackgroundMonitoring: state.isBackgroundMonitoring,
        duressEnabled: state.duressEnabled,
        checkInTimerEnabled: state.checkInTimerEnabled,
        highSensitivity: state.highSensitivity,
        watchdog: state.watchdog,
        demoToolsEnabled: state.demoToolsEnabled,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.setActiveProfile(deriveActiveProfile(state.highSensitivity, state.watchdog));
          state.setHasHydrated(true);
        }
      },
    }
  )
);
