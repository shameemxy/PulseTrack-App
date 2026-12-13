import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppLanguage, AppThemeMode, NetworkQuality, UserProfileMode } from '../types';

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
  hasHydrated: boolean;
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
      hasHydrated: false,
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
      version: 3,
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
        return state as never;
      },
      partialize: (state) => ({
        theme: state.theme,
        language: state.language,
        isBackgroundMonitoring: state.isBackgroundMonitoring,
        duressEnabled: state.duressEnabled,
        checkInTimerEnabled: state.checkInTimerEnabled,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);
