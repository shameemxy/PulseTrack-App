import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const ROUTE_DEVIATION_MIN_M = 20;
export const ROUTE_DEVIATION_MAX_M = 500;
export const ROUTE_DEVIATION_DEFAULT_M = 300;

const clampNum = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback;

interface TelemetryState {
  currentImpactG: number;
  currentMotionMs2: number;
  currentNoiseDb: number;
  motionHistory: number[];
  audioHistory: number[];
  impactThresholdMs2: number;
  impactThresholdG: number;
  noiseThresholdDb: number;
  /** Route Watchdog: metres from the planned road before a check-in starts (20-500). */
  routeDeviationM: number;
  isThresholdLocked: boolean;
  batteryLevel: number | null;
  isImpactTriggered: boolean;
  isNoiseTriggered: boolean;
  setTelemetryData: (data: {
    impactG?: number;
    motionMs2?: number;
    noiseDb?: number;
    batteryLevel?: number | null;
  }) => void;
  setImpactThresholdMs2: (val: number) => void;
  setImpactThreshold: (thresholdG: number) => void;
  setNoiseThreshold: (threshold: number) => void;
  setRouteDeviationM: (val: number) => void;
  toggleThresholdLock: () => void;
  resetTriggers: () => void;
}

export const useTelemetryStore = create<TelemetryState>()(
  persist(
    (set, get) => ({
  currentImpactG: 1.0,
  currentMotionMs2: 0.0,
  currentNoiseDb: 0,
  motionHistory: Array(24).fill(0),
  audioHistory: Array(24).fill(0),
  impactThresholdMs2: 25, // fall / crash pattern detector (impactDetector.ts) needs more than a bump
  impactThresholdG: 3.0,
  noiseThresholdDb: 80, // 1.5 s sustained gate (audioGate.ts); a clap or tap can no longer reach it
  routeDeviationM: ROUTE_DEVIATION_DEFAULT_M,
  isThresholdLocked: true,
  batteryLevel: null,
  isImpactTriggered: false,
  isNoiseTriggered: false,

  setTelemetryData: (data) => {
    const state = get();
    const impactG = data.impactG !== undefined ? data.impactG : state.currentImpactG;
    const motionMs2 =
      data.motionMs2 !== undefined
        ? data.motionMs2
        : data.impactG !== undefined
        ? Math.max(0, Math.abs(impactG - 1.0) * 9.81)
        : state.currentMotionMs2;
    const noiseDb = data.noiseDb !== undefined ? data.noiseDb : state.currentNoiseDb;
    const batteryLevel = data.batteryLevel !== undefined ? data.batteryLevel : state.batteryLevel;

    const nextMotionHist =
      data.impactG !== undefined || data.motionMs2 !== undefined
        ? [...state.motionHistory.slice(1), Math.min(100, (motionMs2 / 30) * 100)]
        : state.motionHistory;

    const nextAudioHist =
      data.noiseDb !== undefined
        ? [...state.audioHistory.slice(1), Math.min(100, (noiseDb / 110) * 100)]
        : state.audioHistory;

    set({
      currentImpactG: Number(impactG.toFixed(2)),
      currentMotionMs2: Number(motionMs2.toFixed(1)),
      currentNoiseDb: Math.round(noiseDb),
      motionHistory: nextMotionHist,
      audioHistory: nextAudioHist,
      batteryLevel,
      isImpactTriggered: motionMs2 >= state.impactThresholdMs2,
      isNoiseTriggered: noiseDb >= state.noiseThresholdDb,
    });
  },

  setImpactThresholdMs2: (val) => {
    if (get().isThresholdLocked) return;
    const clamped = Math.max(15, Math.min(60, Math.round(val)));
    set({
      impactThresholdMs2: clamped,
      impactThresholdG: Number((1 + clamped / 9.81).toFixed(1)),
    });
  },

  setImpactThreshold: (thresholdG) => {
    if (get().isThresholdLocked) return;
    set({ impactThresholdG: Number(thresholdG.toFixed(1)) });
  },

  setNoiseThreshold: (threshold) => {
    if (get().isThresholdLocked) return;
    set({ noiseThresholdDb: Math.max(40, Math.min(120, Math.round(threshold))) });
  },

  setRouteDeviationM: (val) => {
    if (get().isThresholdLocked) return;
    set({ routeDeviationM: clampNum(val, ROUTE_DEVIATION_MIN_M, ROUTE_DEVIATION_MAX_M, ROUTE_DEVIATION_DEFAULT_M) });
  },

  toggleThresholdLock: () => set((state) => ({ isThresholdLocked: !state.isThresholdLocked })),
  resetTriggers: () => set({ isImpactTriggered: false, isNoiseTriggered: false }),
    }),
    {
      name: 'pulsetrack.telemetry.v1',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      // Only the chosen thresholds survive a restart. The lock is NOT persisted, so thresholds are always
      // locked again on launch (an unlocked slider can never be left behind by accident).
      partialize: (s) => ({
        impactThresholdMs2: s.impactThresholdMs2,
        impactThresholdG: s.impactThresholdG,
        noiseThresholdDb: s.noiseThresholdDb,
        routeDeviationM: s.routeDeviationM,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Record<string, unknown>;
        const impactThresholdMs2 = clampNum(p.impactThresholdMs2, 15, 60, current.impactThresholdMs2);
        return {
          ...current,
          impactThresholdMs2,
          impactThresholdG: Number((1 + impactThresholdMs2 / 9.81).toFixed(1)),
          noiseThresholdDb: clampNum(p.noiseThresholdDb, 40, 120, current.noiseThresholdDb),
          routeDeviationM: clampNum(p.routeDeviationM, ROUTE_DEVIATION_MIN_M, ROUTE_DEVIATION_MAX_M, current.routeDeviationM),
          isThresholdLocked: true,
        };
      },
    }
  )
);
