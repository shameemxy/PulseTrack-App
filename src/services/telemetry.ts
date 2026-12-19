import { AppState } from 'react-native';
import { Accelerometer } from 'expo-sensors';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useAppStore } from '../stores/useAppStore';
import { fetchNearbyPinsRemote } from './supabase';
import { ImpactDetector } from './impactDetector';
import { recordMotionPeak } from './peakTracker';
import { audioGate, MOTION_SPIKE_MS2 } from './audioGate';
import { routeWatchdog } from './routeWatchdog';

/** 50 Hz: real impact spikes last 30-100 ms, the detector's fall/crash rules need the finer timing. */
const ACCEL_INTERVAL_MS = 20;
/** Events delivered this much later than the fastest delivery seen are stale (the OS queued them): dropped. */
const STALE_EVENT_MS = 400;
/** Throttle for pushing samples into the UI store / sparkline. */
const UI_PUSH_MS = 200;

export interface RoutePoint {
  latitude: number;
  longitude: number;
  timestamp: number;
}

class TelemetryService {
  private accelSubscription: { remove: () => void } | null = null;
  private appStateSub: { remove: () => void } | null = null;
  private batteryInterval: ReturnType<typeof setInterval> | null = null;
  private pinsInterval: ReturnType<typeof setInterval> | null = null;
  private locationSubscription: { remove: () => void } | null = null;
  /** True once location permission is granted and the watch should be (re)opened when its options change. */
  private locationWanted = false;
  /** Armed Route Watchdog: GPS runs at navigation grade, every 2 s, with no distance filter. */
  private navigationGps = false;
  /** Guards a watch that finished opening after it was superseded or after stop(). */
  private locationWatchToken = 0;
  private watchdogUnsub: (() => void) | null = null;
  private isRunning = false;
  private minClockOffsetMs = Infinity;
  private readonly impactDetector = new ImpactDetector();
  private uiMaxMotion = 0;
  private uiMaxG = 1;
  private lastUiPush = 0;
  private routeBreadcrumbs: RoutePoint[] = [];
  private breadcrumbListeners = new Set<(points: RoutePoint[]) => void>();

  public getBreadcrumbs(): RoutePoint[] {
    return this.routeBreadcrumbs;
  }

  public clearBreadcrumbs(): void {
    this.routeBreadcrumbs = [];
    this.emitBreadcrumbs();
  }

  public subscribeBreadcrumbs(listener: (points: RoutePoint[]) => void): () => void {
    this.breadcrumbListeners.add(listener);
    listener(this.routeBreadcrumbs);
    return () => this.breadcrumbListeners.delete(listener);
  }

  private emitBreadcrumbs(): void {
    this.breadcrumbListeners.forEach((l) => {
      try {
        l(this.routeBreadcrumbs);
      } catch {
        /* ignore */
      }
    });
  }

  /**
   * Accelerometer impact trigger. Started/stopped separately from the core services so the master
   * Protection Armed switch can pause it without stopping GPS (needed by manual SOS), battery or pins.
   */
  public startMotion(): void {
    if (this.accelSubscription) return;
    this.minClockOffsetMs = Infinity;
    this.impactDetector.startWarmup();
    this.uiMaxMotion = 0;
    this.uiMaxG = 1;
    this.lastUiPush = 0;

    // Coming back to the foreground means the phone was just unlocked / picked up: skip the next 2.5 s.
    this.appStateSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') this.impactDetector.startWarmup();
    });

    // expo-sensors reports g on both platforms, so |a| - 1 g (x 9.81) is the gravity-free motion in m/s².
    Accelerometer.setUpdateInterval(ACCEL_INTERVAL_MS);
    this.accelSubscription = Accelerometer.addListener((data) => {
      const now = Date.now();
      const magnitudeG = Math.sqrt(data.x * data.x + data.y * data.y + data.z * data.z);
      const motionMs2 = Math.abs(magnitudeG - 1.0) * 9.81;

      // Sensor time (seconds since boot, both platforms). Arrival time is only a fallback.
      const sensorMs = Number.isFinite(data.timestamp) && data.timestamp > 0 ? data.timestamp * 1000 : null;
      const tMs = sensorMs ?? now;
      if (sensorMs !== null) {
        // Events the OS queued while the app was suspended arrive late; they must not be judged as live motion.
        this.minClockOffsetMs = Math.min(this.minClockOffsetMs, now - sensorMs);
        if (now - sensorMs - this.minClockOffsetMs > STALE_EVENT_MS) {
          this.impactDetector.startWarmup();
          return;
        }
      }

      recordMotionPeak(motionMs2, now);
      // A jolt to the phone itself (pick-up, set-down) makes the microphone's next second meaningless.
      if (motionMs2 >= MOTION_SPIKE_MS2) audioGate.noteMotionSpike(now);

      // The UI shows the peak seen since the last push so a 20 ms spike is still visible at 5 Hz.
      if (motionMs2 > this.uiMaxMotion) {
        this.uiMaxMotion = motionMs2;
        this.uiMaxG = magnitudeG;
      }
      if (now - this.lastUiPush >= UI_PUSH_MS) {
        this.lastUiPush = now;
        useTelemetryStore.getState().setTelemetryData({ impactG: this.uiMaxG, motionMs2: this.uiMaxMotion });
        this.uiMaxMotion = 0;
        this.uiMaxG = magnitudeG;
      }

      // Second layer behind stopMotion(): never trigger while disarmed.
      if (!useAppStore.getState().protectionArmed) {
        this.impactDetector.reset();
        return;
      }

      const em = useEmergencyStore.getState();
      if (em.isEmergencyActive || em.abortCountdownSec !== null) {
        this.impactDetector.reset();
        return;
      }

      const { impactThresholdMs2 } = useTelemetryStore.getState();
      const multiplier = useAppStore.getState().highSensitivity ? 0.85 : 1.0;

      const res = this.impactDetector.push({ magnitudeG, tMs }, impactThresholdMs2 * multiplier);
      if (res.triggered && res.kind) {
        em.startAbortCountdown(`IMPACT_${res.kind.toUpperCase()}_${(res.peak ?? motionMs2).toFixed(1)}MS2`, 10);
      }
    });
  }

  public stopMotion(): void {
    this.accelSubscription?.remove();
    this.accelSubscription = null;
    this.appStateSub?.remove();
    this.appStateSub = null;
    this.impactDetector.reset();
    useTelemetryStore.getState().setTelemetryData({ impactG: 1, motionMs2: 0 });
  }

  /** Core services: battery, nearby pins and GPS (also drives the route watchdog). */
  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    // 1. Battery
    const readBattery = async () => {
      try {
        const level = await Battery.getBatteryLevelAsync();
        if (level >= 0) {
          useTelemetryStore.getState().setTelemetryData({
            batteryLevel: Math.round(level * 100),
          });
        }
      } catch {
        /* ignore */
      }
    };
    void readBattery();
    this.batteryInterval = setInterval(() => void readBattery(), 30_000);

    // 2. Nearby PulseTrack Pins
    const refreshPins = async () => {
      // The pins RPC is radius-bound to the caller's position, so it needs a fix first.
      const { coordinates, hasLocationFix } = useEmergencyStore.getState();
      if (!hasLocationFix) return;
      const pins = await fetchNearbyPinsRemote(coordinates.latitude, coordinates.longitude);
      useEmergencyStore.getState().setNearbyPins(pins);
    };
    void refreshPins();
    this.pinsInterval = setInterval(() => void refreshPins(), 25_000);

    // 3. Location
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      if (!perm.granted) return;

      const initialLoc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      this.recordLocation(initialLoc);

      this.locationWanted = true;
      await this.openLocationWatch();
      // Navigation-grade GPS only while a route is armed (battery), Balanced otherwise.
      this.watchdogUnsub?.();
      this.watchdogUnsub = routeWatchdog.subscribe((st) => this.setNavigationGps(st.armed));
    } catch (e) {
      console.warn('[PulseTrack Telemetry] Location unavailable:', e);
    }
  }

  /**
   * (Re)opens the GPS watch with the options for the current mode. Armed watchdog: BestForNavigation, no
   * distance filter, 2 s (a 25 m limit needs fixes while standing still and a quick second confirming fix).
   * Otherwise Balanced / 5 s / 8 m. A newer call supersedes an older one still opening.
   */
  private async openLocationWatch(): Promise<void> {
    const token = ++this.locationWatchToken;
    const nav = this.navigationGps;
    const sub = await Location.watchPositionAsync(
      nav
        ? { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 2_000, distanceInterval: 0 }
        : { accuracy: Location.Accuracy.Balanced, timeInterval: 5_000, distanceInterval: 8 },
      (loc) => this.recordLocation(loc)
    );
    if (token !== this.locationWatchToken || !this.isRunning) {
      sub.remove();
      return;
    }
    this.locationSubscription?.remove();
    this.locationSubscription = sub;
  }

  private setNavigationGps(enabled: boolean): void {
    if (this.navigationGps === enabled) return;
    this.navigationGps = enabled;
    if (this.locationWanted && this.isRunning) {
      void this.openLocationWatch().catch((e) => console.warn('[PulseTrack Telemetry] GPS mode switch failed:', e));
    }
  }

  private recordLocation(loc: Location.LocationObject): void {
    const coords = {
      latitude: loc.coords.latitude,
      longitude: loc.coords.longitude,
      altitude: loc.coords.altitude,
      accuracy: loc.coords.accuracy,
      timestamp: loc.timestamp,
    };
    useEmergencyStore.getState().updateCoordinates(coords);

    const mode = useAppStore.getState().activeProfile;
    if (mode === 'travel_solo') {
      this.routeBreadcrumbs = [
        ...this.routeBreadcrumbs.slice(-199),
        { latitude: coords.latitude, longitude: coords.longitude, timestamp: coords.timestamp },
      ];
      this.emitBreadcrumbs();
    }

    // Live GPS drives the route watchdog even when the Travel screen is not mounted.
    routeWatchdog.onFix(
      {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy ?? null,
        timestamp: Date.now(),
      },
      this.routeBreadcrumbs.map((b) => ({ latitude: b.latitude, longitude: b.longitude }))
    );
  }

  public stop(): void {
    this.stopMotion();
    if (this.batteryInterval) clearInterval(this.batteryInterval);
    this.batteryInterval = null;
    if (this.pinsInterval) clearInterval(this.pinsInterval);
    this.pinsInterval = null;
    this.locationWatchToken++;
    this.locationWanted = false;
    this.navigationGps = false;
    this.watchdogUnsub?.();
    this.watchdogUnsub = null;
    this.locationSubscription?.remove();
    this.locationSubscription = null;
    this.isRunning = false;
  }
}

export const telemetryService = new TelemetryService();
