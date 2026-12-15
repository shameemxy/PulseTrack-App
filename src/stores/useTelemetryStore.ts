import { create } from 'zustand';

interface TelemetryState {
  currentImpactG: number;
  currentMotionMs2: number;
  currentNoiseDb: number;
  motionHistory: number[];
  audioHistory: number[];
  impactThresholdMs2: number;
  impactThresholdG: number;
  noiseThresholdDb: number;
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
  toggleThresholdLock: () => void;
  resetTriggers: () => void;
}

export const useTelemetryStore = create<TelemetryState>((set, get) => ({
  currentImpactG: 1.0,
  currentMotionMs2: 0.0,
  currentNoiseDb: 0,
  motionHistory: Array(24).fill(0),
  audioHistory: Array(24).fill(0),
  impactThresholdMs2: 25, // fall / crash pattern detector (impactDetector.ts) needs more than a bump
  impactThresholdG: 3.0,
  noiseThresholdDb: 80, // 1.5 s sustained gate (audioGate.ts); a clap or tap can no longer reach it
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

  toggleThresholdLock: () => set((state) => ({ isThresholdLocked: !state.isThresholdLocked })),
  resetTriggers: () => set({ isImpactTriggered: false, isNoiseTriggered: false }),
}));
