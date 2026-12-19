/**
 * Pure route geometry + the route-deviation state machine. No React / Expo / store imports so it can be
 * unit-tested under plain Node (see scripts/test-phase1.mjs) and reused by the live watchdog and the
 * "Simulate 400 m Off-Route Drift" demo, which both feed the SAME evaluate() path.
 */
import type { LatLngPoint } from '../types';

const EARTH_R_M = 6371000;
const RAD = Math.PI / 180;

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const dLat = (b.latitude - a.latitude) * RAD;
  const dLng = (b.longitude - a.longitude) * RAD;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R_M * Math.asin(Math.min(1, Math.sqrt(x)));
}

export interface SegmentHit {
  meters: number;
  nearest: LatLngPoint;
}

/**
 * Closest point on segment a-b to p. The projection is solved in a local equirectangular plane centred on p
 * (accurate for city-scale segments); the reported distance is a true Haversine distance to that point.
 */
export function pointToSegment(p: LatLngPoint, a: LatLngPoint, b: LatLngPoint): SegmentHit {
  const cosLat = Math.cos(p.latitude * RAD);
  const toXY = (q: LatLngPoint) => ({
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
  const nearest: LatLngPoint = {
    latitude: p.latitude + cy / EARTH_R_M / RAD,
    longitude: cosLat === 0 ? p.longitude : p.longitude + cx / (EARTH_R_M * cosLat) / RAD,
  };
  return { meters: haversineMeters(p, nearest), nearest };
}

export interface PolylineHit extends SegmentHit {
  segmentIndex: number;
}

export function distanceToPolyline(p: LatLngPoint, route: LatLngPoint[]): PolylineHit {
  if (route.length === 0) return { meters: 0, nearest: p, segmentIndex: -1 };
  if (route.length === 1) {
    return { meters: haversineMeters(p, route[0]), nearest: route[0], segmentIndex: 0 };
  }
  let best: PolylineHit = { meters: Infinity, nearest: route[0], segmentIndex: 0 };
  for (let i = 0; i < route.length - 1; i++) {
    const hit = pointToSegment(p, route[i], route[i + 1]);
    if (hit.meters < best.meters) best = { ...hit, segmentIndex: i };
  }
  return best;
}

/** Point reached by travelling `distanceM` from `origin` along initial `bearingDeg` (great-circle). */
export function destinationPoint(origin: LatLngPoint, bearingDeg: number, distanceM: number): LatLngPoint {
  const ang = distanceM / EARTH_R_M;
  const brg = bearingDeg * RAD;
  const lat1 = origin.latitude * RAD;
  const lon1 = origin.longitude * RAD;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(brg));
  const lon2 =
    lon1 +
    Math.atan2(Math.sin(brg) * Math.sin(ang) * Math.cos(lat1), Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2));
  return { latitude: lat2 / RAD, longitude: ((lon2 / RAD + 540) % 360) - 180 };
}

export function bearingDegrees(a: LatLngPoint, b: LatLngPoint): number {
  const lat1 = a.latitude * RAD;
  const lat2 = b.latitude * RAD;
  const dLon = (b.longitude - a.longitude) * RAD;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/**
 * A coordinate exactly `driftM` metres perpendicular to the planned route, measured from the route point
 * nearest to `from`. Used by the "Simulate Off-Route Drift" button; it is then fed through the real evaluator.
 */
export function offsetPerpendicularToRoute(
  from: LatLngPoint,
  route: LatLngPoint[],
  driftM: number
): LatLngPoint | null {
  if (route.length < 2) return null;
  const hit = distanceToPolyline(from, route);
  const a = route[hit.segmentIndex];
  const b = route[hit.segmentIndex + 1];
  const heading = bearingDegrees(a, b);
  return destinationPoint(hit.nearest, (heading + 90) % 360, driftM);
}

// ---------------------------------------------------------------------------------------------
// Route deviation state machine
// ---------------------------------------------------------------------------------------------

export interface WatchdogOptions {
  /** Off-route when farther than this from the polyline. */
  deviationM: number;
  /** After an alert, must come back inside this before the watchdog re-arms. */
  hysteresisM: number;
  /** GPS fixes worse than this are ignored (indoor / cold-start fixes). */
  maxAccuracyM: number;
  /** Consecutive off-route fixes required before alerting. */
  confirmFixes: number;
  /** If still off-route this long after an alert, alert again. */
  realertAfterMs: number;
}

export const DEFAULT_WATCHDOG_OPTIONS: WatchdogOptions = {
  deviationM: 300,
  hysteresisM: 150,
  maxAccuracyM: 75,
  confirmFixes: 2,
  realertAfterMs: 10 * 60 * 1000,
};

/**
 * Every threshold derives from the one the user sets (Sensor Thresholds, 20-500 m):
 *  - re-arm at 0.5x the limit,
 *  - GPS accuracy gate min(75, max(15, 0.5x limit)), so a 25 m test is not judged on a +/-75 m fix,
 *  - 3 confirming fixes below 100 m (a short limit is easier to cross by GPS noise), otherwise 2.
 */
export function watchdogOptionsFor(deviationM: number): WatchdogOptions {
  const limit = Math.max(1, deviationM);
  return {
    deviationM: limit,
    hysteresisM: limit * 0.5,
    maxAccuracyM: Math.min(75, Math.max(15, limit * 0.5)),
    confirmFixes: limit < 100 ? 3 : 2,
    realertAfterMs: DEFAULT_WATCHDOG_OPTIONS.realertAfterMs,
  };
}

/**
 * Thins a long road geometry to at most `maxPoints` for payloads (incident row, live share, map). Always keeps
 * the first and last point. Detection must use the FULL geometry: a straight chord between thinned points can
 * miss the real road by more than a 30 m limit.
 */
export function reduceRoute(route: LatLngPoint[], maxPoints = 80): LatLngPoint[] {
  if (route.length <= maxPoints || maxPoints < 2) return route;
  const out: LatLngPoint[] = [];
  const stride = (route.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints - 1; i++) out.push(route[Math.round(i * stride)]);
  out.push(route[route.length - 1]);
  return out;
}

export interface WatchdogFix {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  timestamp: number;
}

export type WatchdogEvent =
  | 'none'
  | 'ignored_accuracy'
  | 'approaching'
  | 'armed_on_route'
  | 'deviation'
  | 'recovered'
  | 'disarmed';

export interface WatchdogResult {
  event: WatchdogEvent;
  state: 'disarmed' | 'approaching' | 'armed' | 'alerted';
  distanceM: number;
  offRouteStreak: number;
  segmentIndex: number;
}

export class RouteWatchdogMachine {
  private state: 'approaching' | 'armed' | 'alerted' = 'armed';
  private streak = 0;
  private alertedAt = 0;
  options: WatchdogOptions;

  constructor(options: Partial<WatchdogOptions> = {}) {
    this.options = { ...DEFAULT_WATCHDOG_OPTIONS, ...options };
  }

  /**
   * `approaching`: the person has not reached the road yet (OSRM snaps the start to the nearest road, so a trip
   * can begin tens of metres away from it). No alert is possible until a fix lands inside the limit.
   */
  reset(approaching = false): void {
    this.state = approaching ? 'approaching' : 'armed';
    this.streak = 0;
    this.alertedAt = 0;
  }

  /** Use new thresholds from now on (the user changed the limit while armed). */
  configure(options: Partial<WatchdogOptions>): void {
    this.options = { ...this.options, ...options };
  }

  /** Skips the approaching phase (demo drift injects a point without walking to the road first). */
  markArmed(): void {
    if (this.state === 'approaching') this.state = 'armed';
  }

  /** The alert could not be shown (cooldown / SOS already active): retry on the next off-route fix. */
  rejectAlert(): void {
    this.state = 'armed';
    this.streak = Math.max(0, this.options.confirmFixes - 1);
  }

  evaluate(fix: WatchdogFix, route: LatLngPoint[]): WatchdogResult {
    if (route.length < 2) {
      return { event: 'disarmed', state: 'disarmed', distanceM: 0, offRouteStreak: 0, segmentIndex: -1 };
    }
    const hit = distanceToPolyline(fix, route);
    const base = { distanceM: hit.meters, segmentIndex: hit.segmentIndex };

    if (fix.accuracy != null && fix.accuracy > this.options.maxAccuracyM) {
      return { event: 'ignored_accuracy', state: this.state, offRouteStreak: this.streak, ...base };
    }

    if (this.state === 'approaching') {
      if (hit.meters <= this.options.deviationM) {
        this.state = 'armed';
        this.streak = 0;
        return { event: 'armed_on_route', state: this.state, offRouteStreak: 0, ...base };
      }
      return { event: 'approaching', state: this.state, offRouteStreak: 0, ...base };
    }

    if (this.state === 'alerted') {
      if (hit.meters < this.options.hysteresisM) {
        this.state = 'armed';
        this.streak = 0;
        return { event: 'recovered', state: this.state, offRouteStreak: 0, ...base };
      }
      if (hit.meters > this.options.deviationM && fix.timestamp - this.alertedAt >= this.options.realertAfterMs) {
        this.alertedAt = fix.timestamp;
        return { event: 'deviation', state: this.state, offRouteStreak: this.streak, ...base };
      }
      return { event: 'none', state: this.state, offRouteStreak: this.streak, ...base };
    }

    if (hit.meters > this.options.deviationM) {
      this.streak += 1;
      if (this.streak >= this.options.confirmFixes) {
        this.state = 'alerted';
        this.alertedAt = fix.timestamp;
        return { event: 'deviation', state: this.state, offRouteStreak: this.streak, ...base };
      }
    } else {
      this.streak = 0;
    }
    return { event: 'none', state: this.state, offRouteStreak: this.streak, ...base };
  }
}
