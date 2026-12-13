/**
 * Rolling peak tracker for the sensor values around an SOS trigger. The SOS is dispatched ~10 s after the
 * trigger (abort countdown), by which time the phone is usually still and the meter reads low, so the
 * server must score the PEAK captured at trigger time, not the reading at dispatch time.
 */

interface Bucket {
  at: number;
  v: number;
}

const BUCKET_MS = 100;
const WINDOW_MS = 12_000;
const MAX_BUCKETS = 200;

let motion: Bucket[] = [];
let noise: Bucket[] = [];

function push(list: Bucket[], v: number, now: number): Bucket[] {
  if (!Number.isFinite(v)) return list;
  const last = list[list.length - 1];
  if (last && now - last.at < BUCKET_MS) {
    if (v > last.v) last.v = v;
  } else {
    list.push({ at: now, v });
  }
  const cutoff = now - WINDOW_MS;
  let drop = 0;
  while (drop < list.length && list[drop].at < cutoff) drop += 1;
  if (drop > 0) list.splice(0, drop);
  if (list.length > MAX_BUCKETS) list.splice(0, list.length - MAX_BUCKETS);
  return list;
}

export function recordMotionPeak(ms2: number, now: number = Date.now()): void {
  motion = push(motion, ms2, now);
}

export function recordNoisePeak(db: number, now: number = Date.now()): void {
  noise = push(noise, db, now);
}

export interface PeakSnapshot {
  peakMs2: number;
  peakDb: number;
}

export function snapshotPeaks(now: number = Date.now(), windowMs: number = WINDOW_MS): PeakSnapshot {
  const cutoff = now - windowMs;
  const max = (list: Bucket[]) => list.reduce((m, b) => (b.at >= cutoff && b.v > m ? b.v : m), 0);
  return {
    peakMs2: Number(max(motion).toFixed(1)),
    peakDb: Math.round(max(noise)),
  };
}

export function resetPeaks(): void {
  motion = [];
  noise = [];
}
