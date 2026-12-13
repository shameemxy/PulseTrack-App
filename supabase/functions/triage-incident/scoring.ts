// Pure scoring + geometry helpers for triage-incident. No Deno or network imports so the same file
// can be unit-tested under Node (see scripts/test-phase1.mjs).

export interface LatLng {
  latitude: number;
  longitude: number;
}

const EARTH_R_M = 6371000;
const RAD = Math.PI / 180;

export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = (b.latitude - a.latitude) * RAD;
  const dLon = (b.longitude - a.longitude) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Shortest distance (m) from point p to segment a-b. The nearest point on the segment is found in a
 * local equirectangular plane centred on p, then the final distance is a true Haversine distance.
 */
export function pointToSegmentM(p: LatLng, a: LatLng, b: LatLng): number {
  const cosLat = Math.cos(p.latitude * RAD);
  const toXY = (q: LatLng) => ({
    x: (q.longitude - p.longitude) * RAD * EARTH_R_M * cosLat,
    y: (q.latitude - p.latitude) * RAD * EARTH_R_M,
  });
  const A = toXY(a);
  const B = toXY(b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : (-A.x * dx + -A.y * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = A.x + t * dx;
  const cy = A.y + t * dy;
  const nearest: LatLng = {
    latitude: p.latitude + cy / EARTH_R_M / RAD,
    longitude: cosLat === 0 ? p.longitude : p.longitude + cx / (EARTH_R_M * cosLat) / RAD,
  };
  return haversineM(p, nearest);
}

export function distanceToPolylineM(p: LatLng, route: LatLng[]): number {
  if (route.length === 0) return 0;
  if (route.length === 1) return haversineM(p, route[0]);
  let min = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    const d = pointToSegmentM(p, route[i], route[i + 1]);
    if (d < min) min = d;
  }
  return min;
}

export function isPoint(p: unknown): p is LatLng {
  const o = p as LatLng | null;
  return (
    !!o &&
    typeof o.latitude === 'number' &&
    typeof o.longitude === 'number' &&
    Number.isFinite(o.latitude) &&
    Number.isFinite(o.longitude)
  );
}

/** Worst-case distance (m) from any deviated breadcrumb to the planned polyline. 0 if unknown. */
export function routeDeviationM(planned: unknown, deviated: unknown): number {
  if (!Array.isArray(planned) || !Array.isArray(deviated)) return 0;
  const plan = planned.filter(isPoint);
  const dev = deviated.filter(isPoint);
  if (plan.length < 2 || dev.length === 0) return 0;
  let worst = 0;
  for (const d of dev) {
    worst = Math.max(worst, distanceToPolylineM(d, plan));
  }
  return worst;
}

export function labelForScore(score: number): 'critical' | 'high' | 'medium' | 'low' {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  return 'low';
}

export interface BaseScoreInput {
  /** Peak motion (m/s^2) captured around the trigger. Preferred over impactG. */
  peakMs2?: number | null;
  /** Legacy single-sample impact in g (dispatch-time reading). */
  impactG?: number | null;
  /** Peak audio level (0-100 scale) captured around the trigger. Preferred over audioDb. */
  peakDb?: number | null;
  audioDb?: number | null;
  battery?: number | null;
  deviationM?: number;
  duress?: boolean;
}

export interface BaseScore {
  score: number;
  factors: string[];
  impactMs2: number;
  audioDb: number;
}

/** Base 3; +2 impact > 15 m/s^2; +2 audio >= 85; +1 battery < 20%; +2 route deviation > 300 m; duress = 10. */
export function computeBaseScore(input: BaseScoreInput): BaseScore {
  const legacyImpact = Math.abs((Number(input.impactG ?? 1) || 1) - 1) * 9.81;
  const impactMs2 = Math.max(Number(input.peakMs2 ?? 0) || 0, legacyImpact);
  const audioDb = Math.max(Number(input.peakDb ?? 0) || 0, Number(input.audioDb ?? 0) || 0);
  const factors: string[] = [];
  let score = 3;

  if (impactMs2 > 15) {
    score += 2;
    factors.push(`impact ${impactMs2.toFixed(1)} m/s²`);
  }
  if (audioDb >= 85) {
    score += 2;
    factors.push(`audio ${Math.round(audioDb)} dB`);
  }
  if (input.battery !== null && input.battery !== undefined && input.battery < 20) {
    score += 1;
    factors.push(`battery ${input.battery}%`);
  }
  if ((input.deviationM ?? 0) > 300) {
    score += 2;
    factors.push(`route deviation ${Math.round(input.deviationM ?? 0)} m`);
  }
  if (input.duress) {
    score = 10;
    factors.push('duress');
  }
  return { score: Math.min(10, score), factors, impactMs2, audioDb };
}

export function clampFinalScore(base: number, adjustment: number, duress: boolean): number {
  if (duress) return 10;
  const adj = Number.isFinite(adjustment) ? Math.max(-2, Math.min(3, Math.round(adjustment))) : 0;
  return Math.max(1, Math.min(10, base + adj));
}
