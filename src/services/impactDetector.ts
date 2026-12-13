/**
 * Impact / fall detector fed with high-rate (40-50 ms) motion samples (|a| - 1 g, in m/s^2).
 *
 * The old detector sampled every 200 ms and needed two consecutive over-threshold samples, so a real impact
 * spike (30-100 ms) was usually missed. Triggers now:
 *  - hard:      one sample >= 2x threshold
 *  - burst:     3 samples >= threshold within 500 ms (tumbling / repeated impacts)
 *  - fall_still: a >= threshold peak followed by ~0.9 s of stillness (the "fall, then lie still" pattern)
 * Continued normal movement after a single peak (running, a bump in a bag) lets the candidate expire.
 */

export interface ImpactResult {
  triggered: boolean;
  kind?: 'hard' | 'burst' | 'fall_still';
  peak?: number;
}

const BURST_WINDOW_MS = 500;
const BURST_COUNT = 3;
const SETTLE_MS = 250; // ignore bounce right after the peak
const STILL_LIMIT_MS2 = 3;
const STILL_HOLD_MS = 900;
const CANDIDATE_TTL_MS = 4_000;

export class ImpactDetector {
  private hits: number[] = [];
  private candidate: { lastLoud: number; peak: number; stillFrom: number | null } | null = null;

  reset(): void {
    this.hits = [];
    this.candidate = null;
  }

  push(motionMs2: number, now: number, thresholdMs2: number): ImpactResult {
    if (motionMs2 >= thresholdMs2 * 2) {
      this.reset();
      return { triggered: true, kind: 'hard', peak: motionMs2 };
    }

    if (motionMs2 >= thresholdMs2) {
      this.hits = this.hits.filter((t) => now - t <= BURST_WINDOW_MS);
      this.hits.push(now);
      if (this.candidate) {
        this.candidate.lastLoud = now;
        this.candidate.peak = Math.max(this.candidate.peak, motionMs2);
        this.candidate.stillFrom = null;
      } else {
        this.candidate = { lastLoud: now, peak: motionMs2, stillFrom: null };
      }
      if (this.hits.length >= BURST_COUNT) {
        const peak = this.candidate.peak;
        this.reset();
        return { triggered: true, kind: 'burst', peak };
      }
      return { triggered: false };
    }

    const c = this.candidate;
    if (!c) return { triggered: false };

    const sinceLoud = now - c.lastLoud;
    if (sinceLoud > CANDIDATE_TTL_MS) {
      this.reset();
      return { triggered: false };
    }
    if (sinceLoud < SETTLE_MS) return { triggered: false };

    if (motionMs2 > STILL_LIMIT_MS2) {
      c.stillFrom = null; // still moving: not a fall-and-lie-still
      return { triggered: false };
    }
    if (c.stillFrom === null) c.stillFrom = now;
    if (now - c.stillFrom >= STILL_HOLD_MS) {
      const peak = c.peak;
      this.reset();
      return { triggered: true, kind: 'fall_still', peak };
    }
    return { triggered: false };
  }
}
