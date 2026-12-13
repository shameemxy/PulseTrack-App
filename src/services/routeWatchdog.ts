import { useEmergencyStore } from '../stores/useEmergencyStore';
import type { LatLngPoint } from '../types';
import {
  RouteWatchdogMachine,
  offsetPerpendicularToRoute,
  type WatchdogFix,
  type WatchdogResult,
} from './routeGeometry';

export interface WatchdogStatus {
  armed: boolean;
  plannedRoute: LatLngPoint[];
  destinationLabel: string | null;
  distanceM: number | null;
  state: 'disarmed' | 'armed' | 'alerted';
  message: string;
  /** Simulated drift points currently shown on the map / attached to the incident. */
  simulatedTrail: LatLngPoint[];
  lastFixWasSimulated: boolean;
}

const IDLE_STATUS: WatchdogStatus = {
  armed: false,
  plannedRoute: [],
  destinationLabel: null,
  distanceM: null,
  state: 'disarmed',
  message: 'Set a destination to arm Route Deviation Watchdog.',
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

  arm(route: LatLngPoint[], destinationLabel: string): void {
    this.route = route;
    this.machine.reset();
    this.publish({
      armed: route.length >= 2,
      plannedRoute: route,
      destinationLabel,
      distanceM: null,
      state: route.length >= 2 ? 'armed' : 'disarmed',
      message: `Watchdog armed to ${destinationLabel}. Monitoring route corridor.`,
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
    const from = this.lastRealPosition ?? this.route[0];
    const point = offsetPerpendicularToRoute(from, this.route, driftM);
    if (!point) return null;

    const now = Date.now();
    const trail = [...this.status.simulatedTrail, point];
    this.publish({ simulatedTrail: trail });

    this.processFix({ ...point, accuracy: 5, timestamp: now }, [], true);
    const result = this.processFix({ ...point, accuracy: 5, timestamp: now + 1 }, [], true);
    return { point, result };
  }

  private processFix(fix: WatchdogFix, breadcrumbs: LatLngPoint[], simulated: boolean): WatchdogResult {
    const result = this.machine.evaluate(fix, this.route);
    const label = this.status.destinationLabel ?? 'Destination';
    const prefix = simulated ? 'SIMULATED · ' : '';
    const dist = Math.round(result.distanceM);

    if (result.event === 'ignored_accuracy') {
      this.publish({ message: `GPS accuracy too low to judge the route (fix ignored).` });
      return result;
    }

    if (result.event === 'deviation') {
      const em = useEmergencyStore.getState();
      em.setRouteContext({
        startLabel: 'Trip Origin',
        destinationLabel: label,
        plannedRoute: this.route,
        deviatedRoute: [...breadcrumbs, ...this.status.simulatedTrail],
      });
      const started = em.startAbortCountdown(simulated ? 'ROUTE_DEVIATION_SIM' : 'ROUTE_DEVIATION_DETECTED', 15);
      if (!started) this.machine.rejectAlert();
      this.publish({
        distanceM: result.distanceM,
        state: started ? 'alerted' : 'armed',
        lastFixWasSimulated: simulated,
        message: started
          ? `${prefix}Off-route by ${dist} m (segment ${result.segmentIndex + 1}, Haversine). Safety check-in triggered.`
          : `${prefix}Off-route by ${dist} m, but a check-in cannot start right now (cooldown or SOS already active). Will retry on the next fix.`,
      });
      return result;
    }

    if (result.event === 'recovered') {
      this.publish({
        distanceM: result.distanceM,
        state: 'armed',
        lastFixWasSimulated: simulated,
        message: `Back on route to ${label} (${dist} m from path). Watchdog re-armed.`,
      });
      return result;
    }

    this.publish({
      distanceM: result.distanceM,
      state: result.state,
      lastFixWasSimulated: simulated,
      message:
        result.state === 'alerted'
          ? `${prefix}Off-route by ${dist} m. Waiting until you are back within 150 m.`
          : `${prefix}On route to ${label} (${dist} m from path).`,
    });
    return result;
  }
}

export const routeWatchdog = new RouteWatchdogController();
