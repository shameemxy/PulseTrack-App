import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppLanguage, AppThemeMode, NetworkQuality, UserProfileMode } from '../types';

/** Check-in window: if the user doesn't confirm they are safe within this time, an SOS countdown starts. */
export const CHECK_IN_WINDOW_MS = 5 * 60 * 1000;

export interface WatchdogSettings {
  enabled: boolean;
}

/** Database mode values stay unchanged; the unified Protection screen derives them from its toggles. */
export const deriveActiveProfile = (
  highSensitivity: boolean,
  watchdog: WatchdogSettings
): UserProfileMode => {
  if (watchdog.enabled) return 'travel_solo';
  return highSensitivity ? 'disaster' : 'default';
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
  /** Wall-clock deadline (epoch ms) of the running check-in; null while paused or disabled. */
  checkInDeadlineAt: number | null;
  /** Remaining ms captured when the check-in was paused; null while running or disabled. */
  checkInPausedRemainingMs: number | null;
  /**
   * Master switch for automatic triggers (accelerometer impact + loud audio). Disarmed never affects manual SOS,
   * GPS, the outbox, Route Watchdog or the check-in timer.
   */
  protectionArmed: boolean;
  /** When disarmed with a time limit: epoch ms at which protection re-arms automatically (null = until re-armed). */
  protectionPausedUntil: number | null;
  /** High-Sensitivity (Disaster) toggle: impact x0.85, audio -5 dB, siren + live pins. */
  highSensitivity: boolean;
  /** Route Watchdog toggle. */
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
  /** "I'm safe": restart the 5-minute check-in window. */
  checkInMarkSafe: () => void;
  checkInTogglePause: () => void;
  /** Arm, or disarm (optionally for pauseMs before auto re-arm). */
  setProtectionArmed: (armed: boolean, pauseMs?: number) => void;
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
      checkInDeadlineAt: null,
      checkInPausedRemainingMs: null,
      protectionArmed: true,
      protectionPausedUntil: null,
      highSensitivity: false,
      watchdog: { enabled: false },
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
      setCheckInTimerEnabled: (checkInTimerEnabled) =>
        set({
          checkInTimerEnabled,
          checkInDeadlineAt: checkInTimerEnabled ? Date.now() + CHECK_IN_WINDOW_MS : null,
          checkInPausedRemainingMs: null,
        }),
      checkInMarkSafe: () =>
        set((state) => {
          if (!state.checkInTimerEnabled) return state;
          return state.checkInPausedRemainingMs !== null
            ? { checkInPausedRemainingMs: CHECK_IN_WINDOW_MS }
            : { checkInDeadlineAt: Date.now() + CHECK_IN_WINDOW_MS };
        }),
      checkInTogglePause: () =>
        set((state) => {
          if (!state.checkInTimerEnabled) return state;
          if (state.checkInPausedRemainingMs !== null) {
            return {
              checkInDeadlineAt: Date.now() + state.checkInPausedRemainingMs,
              checkInPausedRemainingMs: null,
            };
          }
          const remaining = Math.max(1000, (state.checkInDeadlineAt ?? Date.now()) - Date.now());
          return { checkInDeadlineAt: null, checkInPausedRemainingMs: remaining };
        }),
      setProtectionArmed: (armed, pauseMs) =>
        set({
          protectionArmed: armed,
          protectionPausedUntil: !armed && pauseMs ? Date.now() + pauseMs : null,
        }),
      toggleTheme: () =>
        set((state) => ({
          theme: state.theme === 'light' ? 'dark' : 'light',
        })),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: 'pulsetrack.app.v2',
      version: 6,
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
          state.watchdog = { enabled: false };
          state.demoToolsEnabled = false;
        }
        if (fromVersion < 5) {
          state.protectionArmed = true;
          state.protectionPausedUntil = null;
          // The old check-in countdown lived in component state; restart a fresh window if it was on.
          state.checkInDeadlineAt = state.checkInTimerEnabled ? Date.now() + CHECK_IN_WINDOW_MS : null;
          state.checkInPausedRemainingMs = null;
        }
        if (fromVersion < 6) {
          // Group travel was removed: keep only the on/off flag so a persisted subMode never leaks back in.
          const wd = (state.watchdog ?? {}) as { enabled?: unknown };
          state.watchdog = { enabled: wd.enabled === true };
        }
        return state as never;
      },
      partialize: (state) => ({
        theme: state.theme,
        language: state.language,
        isBackgroundMonitoring: state.isBackgroundMonitoring,
        duressEnabled: state.duressEnabled,
        checkInTimerEnabled: state.checkInTimerEnabled,
        checkInDeadlineAt: state.checkInDeadlineAt,
        checkInPausedRemainingMs: state.checkInPausedRemainingMs,
        protectionArmed: state.protectionArmed,
        protectionPausedUntil: state.protectionPausedUntil,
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
