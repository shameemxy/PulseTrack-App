import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import type { LatLngPoint } from '../types';
import {
  RouteWatchdogMachine,
  watchdogOptionsFor,
  offsetPerpendicularToRoute,
  type WatchdogFix,
  type WatchdogResult,
} from './routeGeometry';

export interface WatchdogStatus {
  armed: boolean;
  /** Reduced geometry for payloads and the map. Detection uses the full geometry held privately. */
  plannedRoute: LatLngPoint[];
  destinationLabel: string | null;
  distanceM: number | null;
  /** The limit in force at the last fix (Sensor Thresholds > Route deviation). */
  limitM: number | null;
  /** Horizontal accuracy of the last fix, metres. */
  accuracyM: number | null;
  /** `approaching` = armed but the person has not reached the road yet, so no alert can fire. */
  state: 'disarmed' | 'approaching' | 'armed' | 'alerted';
  message: string;
  /** Live line: "Off route 18 m · limit 30 m · GPS ±8 m". Null until the first usable fix. */
  readout: string | null;
  /** Simulated drift points currently shown on the map / attached to the incident. */
  simulatedTrail: LatLngPoint[];
  lastFixWasSimulated: boolean;
}

const IDLE_STATUS: WatchdogStatus = {
  armed: false,
  plannedRoute: [],
  destinationLabel: null,
  distanceM: null,
  limitM: null,
  accuracyM: null,
  state: 'disarmed',
  message: 'Set a destination to arm Route Deviation Watchdog.',
  readout: null,
  simulatedTrail: [],
  lastFixWasSimulated: false,
};

/**
 * Live route-deviation watchdog. Real GPS fixes arrive from telemetryService.recordLocation(); the
 * "Simulate Off-Route Drift" demo injects a shifted coordinate through the exact same processFix() path,
 * so it exercises the real point-to-segment + Haversine math, the 2-fix confirmation and the 15 s check-in.
 */
class RouteWatchdogController {
  private readonly machine = new RouteWatchdogMachine();
  /** Full road geometry: the only thing a fix is measured against. */
  private route: LatLngPoint[] = [];
  private status: WatchdogStatus = IDLE_STATUS;
  private lastRealPosition: LatLngPoint | null = null;
  private readonly listeners = new Set<(s: WatchdogStatus) => void>();

  getStatus(): WatchdogStatus {
    return this.status;
  }

  subscribe(listener: (s: WatchdogStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private publish(patch: Partial<WatchdogStatus>): void {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((l) => {
      try {
        l(this.status);
      } catch {
        /* ignore listener errors */
      }
    });
  }

  /**
   * Arms on `full` (detection) and publishes `reduced` (payloads / map). Starts in `approaching`: alerts only
   * become possible after the first fix inside the limit, because the route start is snapped to a road.
   */
  arm(full: LatLngPoint[], reduced: LatLngPoint[], destinationLabel: string): void {
    const ok = full.length >= 2;
    this.route = full;
    this.machine.configure(watchdogOptionsFor(useTelemetryStore.getState().routeDeviationM));
    this.machine.reset(true);
    this.publish({
      armed: ok,
      plannedRoute: reduced,
      destinationLabel,
      distanceM: null,
      limitM: useTelemetryStore.getState().routeDeviationM,
      accuracyM: null,
      state: ok ? 'approaching' : 'disarmed',
      message: ok
        ? `Watchdog set for ${destinationLabel}. Alerts start once you are on the route.`
        : 'Route needs at least two points.',
      readout: null,
      simulatedTrail: [],
      lastFixWasSimulated: false,
    });
  }

  disarm(): void {
    this.route = [];
    this.machine.reset();
    this.status = IDLE_STATUS;
    this.publish({});
  }

  clearSimulation(): void {
    if (this.status.simulatedTrail.length === 0) return;
    this.machine.reset();
    this.publish({ simulatedTrail: [], lastFixWasSimulated: false });
  }

  /** Called for every real GPS fix. */
  onFix(fix: WatchdogFix, breadcrumbs: LatLngPoint[]): void {
    this.lastRealPosition = { latitude: fix.latitude, longitude: fix.longitude };
    if (!this.status.armed) return;
    this.processFix(fix, breadcrumbs, false);
  }

  /**
   * Demo/dev: build a coordinate `driftM` metres perpendicular to the planned route (from the user's current
   * position, or the route start indoors), feed it through the real evaluator twice (2-fix confirmation),
   * and show it on the map. Returns null when no route is armed.
   */
  simulateDrift(driftM = 400): { point: LatLngPoint; result: WatchdogResult } | null {
    if (!this.status.armed || this.route.length < 2) return null;
    this.machine.markArmed(); // the demo injects a point without walking to the road first
    const from = this.lastRealPosition ?? this.route[0];
    const point = offsetPerpendicularToRoute(from, this.route, driftM);
    if (!point) return null;

    const now = Date.now();
    const trail = [...this.status.simulatedTrail, point];
    this.publish({ simulatedTrail: trail });

    // One fix per confirmation the live rule needs (2, or 3 for a limit under 100 m).
    const fixes = this.machine.options.confirmFixes;
    let result = this.processFix({ ...point, accuracy: 5, timestamp: now }, [], true);
    for (let i = 1; i < fixes; i++) result = this.processFix({ ...point, accuracy: 5, timestamp: now + i }, [], true);
    return { point, result };
  }

  private processFix(fix: WatchdogFix, breadcrumbs: LatLngPoint[], simulated: boolean): WatchdogResult {
    // The limit can change while armed (Sensor Thresholds): every fix uses the current one.
    const limit = useTelemetryStore.getState().routeDeviationM;
    const opts = watchdogOptionsFor(limit);
    this.machine.configure(opts);

    const result = this.machine.evaluate(fix, this.route);
    const label = this.status.destinationLabel ?? 'Destination';
    const prefix = simulated ? 'SIMULATED · ' : '';
    const dist = Math.round(result.distanceM);
    const acc = fix.accuracy != null ? Math.round(fix.accuracy) : null;
    const gps = acc !== null ? ` · GPS ±${acc} m` : '';
    const common = { limitM: limit, accuracyM: acc, lastFixWasSimulated: simulated };

    if (result.event === 'ignored_accuracy') {
      // Say WHY the fix did not count, so a "nothing happens" test is explainable on the spot.
      this.publish({
        ...common,
        message: `Fix ignored: GPS ±${acc} m is too weak to judge a ${limit} m limit (needs ±${Math.round(
          opts.maxAccuracyM
        )} m or better).`,
        readout: `GPS ±${acc} m · need ±${Math.round(opts.maxAccuracyM)} m`,
      });
      return result;
    }

    const offRoute = result.distanceM > limit;
    const readout = `${offRoute ? 'Off route' : 'On route'} ${dist} m · limit ${limit} m${gps}`;

    if (result.event === 'approaching') {
      this.publish({
        ...common,
        distanceM: result.distanceM,
        state: 'approaching',
        readout,
        message: `Approaching the route to ${label} (${dist} m away). Alerts start once you are within ${limit} m of it.`,
      });
      return result;
    }

    if (result.event === 'armed_on_route') {
      this.publish({
        ...common,
        distanceM: result.distanceM,
        state: 'armed',
        readout,
        message: `On the route to ${label}. Watchdog armed: an alert starts if you stray more than ${limit} m.`,
      });
      return result;
    }

    if (result.event === 'deviation') {
      const em = useEmergencyStore.getState();
      em.setRouteContext({
        startLabel: 'Trip Origin',
        destinationLabel: label,
        plannedRoute: this.status.plannedRoute,
        deviatedRoute: [...breadcrumbs, ...this.status.simulatedTrail],
      });
      const started = em.startAbortCountdown(simulated ? 'ROUTE_DEVIATION_SIM' : 'ROUTE_DEVIATION_DETECTED', 15);
      if (!started) this.machine.rejectAlert();
      this.publish({
        ...common,
        distanceM: result.distanceM,
        state: started ? 'alerted' : 'armed',
        readout,
        message: started
          ? `${prefix}Off-route by ${dist} m (segment ${result.segmentIndex + 1}, Haversine). Safety check-in triggered.`
          : `${prefix}Off-route by ${dist} m, but a check-in cannot start right now (cooldown or SOS already active). Will retry on the next fix.`,
      });
      return result;
    }

    if (result.event === 'recovered') {
      this.publish({
        ...common,
        distanceM: result.distanceM,
        state: 'armed',
        readout,
        message: `Back on route to ${label} (${dist} m from path). Watchdog re-armed.`,
      });
      return result;
    }

    const confirming = result.state === 'armed' && result.offRouteStreak > 0;
    this.publish({
      ...common,
      distanceM: result.distanceM,
      state: result.state,
      readout,
      message:
        result.state === 'alerted'
          ? `${prefix}Off-route by ${dist} m. Waiting until you are back within ${Math.round(opts.hysteresisM)} m.`
          : confirming
          ? `${prefix}Off-route by ${dist} m. Confirming (${result.offRouteStreak}/${opts.confirmFixes} fixes).`
          : `${prefix}On route to ${label} (${dist} m from path).`,
    });
    return result;
  }
}

export const routeWatchdog = new RouteWatchdogController();
