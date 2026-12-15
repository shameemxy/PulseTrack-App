/**
 * Pure loud-sound gate for the passive microphone monitor (no React / Expo imports, unit-tested under Node).
 *
 * A clap, a desk tap or a dropped phone is a 30-300 ms burst with silence on both sides; a genuine shout or
 * scream stays loud for a second or more. Samples arrive every POLL_MS and the gate fires only when, over the
 * last WINDOW_SAMPLES (1.5 s):
 *   - at least HITS_REQUIRED samples are at/above the threshold,
 *   - there are never more than MAX_CONSECUTIVE_MISSES misses in a row,
 *   - and no sample dips more than MAX_DROP_DB below the threshold (a gap of near-silence means "not a scream").
 */

export const POLL_MS = 100;
export const WINDOW_SAMPLES = 15; // 1.5 s at 100 ms
export const HITS_REQUIRED = 12;
export const MAX_CONSECUTIVE_MISSES = 2;
export const MAX_DROP_DB = 12;
export const DEFAULT_NOISE_THRESHOLD_DB = 80;
/** Audio is ignored for this long after the phone itself was jolted (handling noise, not a sound event). */
export const MOTION_BLANKING_MS = 1_000;
/** Motion above this (m/s^2) counts as a handling spike for blanking. Walking peaks are ~10. */
export const MOTION_SPIKE_MS2 = 12;
const LOG_WINDOW_MS = 5_000;

/** dBFS -> approximate SPL. Android reports peak amplitude (hotter than iOS average power), hence the steeper curve. */
export const AUDIO_EXPONENT = { ios: 1.5, android: 2.2 } as const;

export function dbfsToSpl(dbfs: number, platform: 'ios' | 'android'): number {
  const clamped = Math.max(-60, Math.min(0, dbfs));
  const normalized = (clamped + 60) / 60;
  return Math.round(Math.pow(normalized, AUDIO_EXPONENT[platform]) * 100);
}

export interface GateResult {
  triggered: boolean;
  /** Last ~5 s of (time, dB) samples, only when triggered (for the __DEV__ log). */
  recent?: { t: number; db: number }[];
}

export class AudioGate {
  private window: number[] = [];
  private log: { t: number; db: number }[] = [];
  private blankUntil = 0;

  /** The accelerometer saw a handling spike: ignore audio for the next MOTION_BLANKING_MS. */
  noteMotionSpike(tMs: number): void {
    this.blankUntil = Math.max(this.blankUntil, tMs + MOTION_BLANKING_MS);
  }

  reset(): void {
    this.window = [];
  }

  push(db: number, tMs: number, thresholdDb: number): GateResult {
    this.log.push({ t: tMs, db });
    while (this.log.length && tMs - this.log[0].t > LOG_WINDOW_MS) this.log.shift();

    if (tMs < this.blankUntil) {
      this.window = [];
      return { triggered: false };
    }

    this.window.push(db);
    if (this.window.length > WINDOW_SAMPLES) this.window.shift();
    if (this.window.length < WINDOW_SAMPLES) return { triggered: false };

    let hits = 0;
    let run = 0;
    let longestMissRun = 0;
    let lowest = Infinity;
    for (const v of this.window) {
      lowest = Math.min(lowest, v);
      if (v >= thresholdDb) {
        hits += 1;
        run = 0;
      } else {
        run += 1;
        longestMissRun = Math.max(longestMissRun, run);
      }
    }

    const ok =
      hits >= HITS_REQUIRED && longestMissRun <= MAX_CONSECUTIVE_MISSES && lowest >= thresholdDb - MAX_DROP_DB;
    if (!ok) return { triggered: false };

    const recent = [...this.log];
    this.window = [];
    return { triggered: true, recent };
  }
}

/** Shared instance so telemetry (motion spikes) and the audio monitor see the same blanking state. */
export const audioGate = new AudioGate();
