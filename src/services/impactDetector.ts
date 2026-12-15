/**
 * Impact / fall detector fed with 20 ms accelerometer samples.
 *
 * Everyday handling (picking the phone up, setting it down, a bump in a bag) produces single 40-100 ms spikes
 * that overlap with real impacts in peak size, so a threshold alone can never separate them. The detector
 * therefore looks for the PATTERN of a real event, then requires the person to stay still:
 *
 *   fall:  a free-fall (< 0.6 g) long enough to gain >= 1.5 m/s, then an impact peak >= threshold within 400 ms
 *   crash: a 100 ms average of >= 1.5x threshold (a sustained shock, not a one-sample tap)
 *   both then need STILL_HOLD_MS (2.5 s) at <= 3 m/s^2. Any movement restarts that timer; the candidate gives up
 *   after CANDIDATE_TTL_MS.
 *
 * Time comes from the sensor timestamp (not arrival time), so events queued by the OS and delivered late can
 * never look like a burst. A gap in the stream, or an explicit startWarmup(), resets everything and ignores
 * the next 2.5 s (the phone has just been unlocked / picked up).
 */

export interface ImpactSample {
  /** |a| in g (1.0 at rest). */
  magnitudeG: number;
  /** Sample time in ms (sensor timestamp; any monotonic clock). */
  tMs: number;
}

export interface ImpactResult {
  triggered: boolean;
  kind?: 'fall' | 'crash';
  peak?: number;
}

const G = 9.81;
const FREEFALL_G = 0.6;
const FREEFALL_MIN_GAIN_MS = 1.5; // m/s gained during free-fall
const FALL_IMPACT_WINDOW_MS = 400;
const CRASH_WINDOW_MS = 100;
const CRASH_MIN_SAMPLES = 3;
const CRASH_MULTIPLIER = 1.5;
const SETTLE_MS = 300;
const STILL_LIMIT_MS2 = 3;
export const STILL_HOLD_MS = 2_500;
const CANDIDATE_TTL_MS = 8_000;
const GAP_RESET_MS = 500;
export const WARMUP_MS = 2_500;
/** Cap on dt when integrating, so one late sample can't fake a long free-fall. */
const MAX_DT_MS = 60;

interface Candidate {
  kind: 'fall' | 'crash';
  startedAt: number;
  lastLoud: number;
  peak: number;
  stillFrom: number | null;
}

export class ImpactDetector {
  private needsWarmup = true;
  private warmupUntil = 0;
  private lastT: number | null = null;

  private freefallMs2s = 0; // integrated m/s during the current free-fall run
  private inFreefall = false;
  private fallArmedUntil = 0;

  private window: { t: number; v: number }[] = [];
  private candidate: Candidate | null = null;

  /** Clears detection state. Does not change warm-up. */
  reset(): void {
    this.freefallMs2s = 0;
    this.inFreefall = false;
    this.fallArmedUntil = 0;
    this.window = [];
    this.candidate = null;
  }

  /** Ignore everything for the next WARMUP_MS (app resume, sensor restart). */
  startWarmup(): void {
    this.reset();
    this.needsWarmup = true;
    this.lastT = null;
  }

  push(sample: ImpactSample, thresholdMs2: number): ImpactResult {
    const { tMs: t, magnitudeG } = sample;
    const motion = Math.abs(magnitudeG - 1) * G;

    if (this.lastT !== null && t - this.lastT > GAP_RESET_MS) {
      this.startWarmup();
    }
    const prevT = this.lastT;
    this.lastT = t;
    if (this.needsWarmup) {
      this.needsWarmup = false;
      this.warmupUntil = t + WARMUP_MS;
    }
    if (t < this.warmupUntil) return { triggered: false };

    const dt = prevT === null ? 0 : Math.min(MAX_DT_MS, Math.max(0, t - prevT));

    // --- free-fall tracking ---
    if (magnitudeG < FREEFALL_G) {
      this.inFreefall = true;
      this.freefallMs2s += (1 - magnitudeG) * G * (dt / 1000);
    } else if (this.inFreefall) {
      if (this.freefallMs2s >= FREEFALL_MIN_GAIN_MS) this.fallArmedUntil = t + FALL_IMPACT_WINDOW_MS;
      this.inFreefall = false;
      this.freefallMs2s = 0;
    }

    // --- already a candidate: look for stillness ---
    if (this.candidate) return this.advanceCandidate(motion, t, thresholdMs2);

    // --- fall: impact right after a qualifying free-fall ---
    if (t <= this.fallArmedUntil && motion >= thresholdMs2) {
      this.startCandidate('fall', t, motion);
      return { triggered: false };
    }

    // --- crash: 100 ms sustained shock ---
    this.window.push({ t, v: motion });
    while (this.window.length && t - this.window[0].t > CRASH_WINDOW_MS) this.window.shift();
    if (this.window.length >= CRASH_MIN_SAMPLES) {
      const mean = this.window.reduce((s, w) => s + w.v, 0) / this.window.length;
      if (mean >= thresholdMs2 * CRASH_MULTIPLIER) {
        const peak = Math.max(...this.window.map((w) => w.v));
        this.startCandidate('crash', t, peak);
      }
    }
    return { triggered: false };
  }

  private startCandidate(kind: 'fall' | 'crash', t: number, peak: number): void {
    this.candidate = { kind, startedAt: t, lastLoud: t, peak, stillFrom: null };
    this.fallArmedUntil = 0;
    this.window = [];
  }

  private advanceCandidate(motion: number, t: number, thresholdMs2: number): ImpactResult {
    const c = this.candidate!;
    if (t - c.startedAt > CANDIDATE_TTL_MS) {
      this.reset();
      return { triggered: false };
    }
    if (motion >= thresholdMs2) {
      c.lastLoud = t;
      c.peak = Math.max(c.peak, motion);
      c.stillFrom = null;
      return { triggered: false };
    }
    if (t - c.lastLoud < SETTLE_MS) return { triggered: false };
    if (motion > STILL_LIMIT_MS2) {
      c.stillFrom = null; // still moving: not a fall-and-lie-still
      return { triggered: false };
    }
    if (c.stillFrom === null) c.stillFrom = t;
    if (t - c.stillFrom >= STILL_HOLD_MS) {
      const result: ImpactResult = { triggered: true, kind: c.kind, peak: c.peak };
      this.reset();
      return result;
    }
    return { triggered: false };
  }
}
