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
  duressEnabled: boolean;
  duressPin: string;
  hasHydrated: boolean;
  setTheme: (theme: AppThemeMode) => void;
  setLanguage: (lang: AppLanguage) => void;
  setActiveProfile: (profile: UserProfileMode) => void;
  setMonitoringActive: (active: boolean) => void;
  setNetworkQuality: (q: NetworkQuality) => void;
  setDuressConfig: (enabled: boolean, pin?: string) => void;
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
      duressPin: '9999',
      hasHydrated: false,
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      setActiveProfile: (activeProfile) => set({ activeProfile }),
      setMonitoringActive: (isBackgroundMonitoring) => set({ isBackgroundMonitoring }),
      setNetworkQuality: (networkQuality) => set({ networkQuality }),
      setDuressConfig: (duressEnabled, pin) =>
        set((s) => ({
          duressEnabled,
          duressPin: pin !== undefined ? pin.replace(/[^0-9]/g, '').slice(0, 4) : s.duressPin,
        })),
      toggleTheme: () =>
        set((state) => ({
          theme: state.theme === 'light' ? 'dark' : 'light',
        })),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: 'pulsetrack.app.v2',
      version: 2,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        theme: state.theme,
        language: state.language,
        isBackgroundMonitoring: state.isBackgroundMonitoring,
        duressEnabled: state.duressEnabled,
        duressPin: state.duressPin,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);
