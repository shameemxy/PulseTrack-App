import { Accelerometer } from 'expo-sensors';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useAppStore } from '../stores/useAppStore';
import { fetchNearbyPinsRemote } from './supabase';
import { ImpactDetector } from './impactDetector';
import { recordMotionPeak } from './peakTracker';
import { routeWatchdog } from './routeWatchdog';

/** 25 Hz: real impact spikes last 30-100 ms, the old 200 ms interval usually missed them. */
const ACCEL_INTERVAL_MS = 40;
/** Throttle for pushing samples into the UI store / sparkline. */
const UI_PUSH_MS = 200;

export interface RoutePoint {
  latitude: number;
  longitude: number;
  timestamp: number;
}

class TelemetryService {
  private accelSubscription: { remove: () => void } | null = null;
  private batteryInterval: ReturnType<typeof setInterval> | null = null;
  private pinsInterval: ReturnType<typeof setInterval> | null = null;
  private locationSubscription: { remove: () => void } | null = null;
  private isRunning = false;
  private startedAt = 0;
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

  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    this.startedAt = Date.now();
    this.impactDetector.reset();
    this.uiMaxMotion = 0;
    this.uiMaxG = 1;
    this.lastUiPush = 0;

    // 1. Accelerometer: expo-sensors reports g on both platforms, so |a| - 1 g (x 9.81) is the gravity-free
    //    motion in m/s². (The old ">5.5 means it is m/s²" guard divided real 5 g+ impacts down to ~0.6 g and
    //    silently discarded the strongest events.)
    Accelerometer.setUpdateInterval(ACCEL_INTERVAL_MS);
    this.accelSubscription = Accelerometer.addListener((data) => {
      const now = Date.now();
      const magnitudeG = Math.sqrt(data.x * data.x + data.y * data.y + data.z * data.z);
      const motionMs2 = Math.abs(magnitudeG - 1.0) * 9.81;

      recordMotionPeak(motionMs2, now);

      // The UI shows the peak seen since the last push so a 40 ms spike is still visible at 5 Hz.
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

      if (now - this.startedAt < 2500) return;

      const em = useEmergencyStore.getState();
      if (em.isEmergencyActive || em.abortCountdownSec !== null) {
        this.impactDetector.reset();
        return;
      }

      const activeMode = useAppStore.getState().activeProfile;
      const { impactThresholdMs2 } = useTelemetryStore.getState();
      const multiplier = activeMode === 'disaster' ? 0.85 : 1.0;

      const res = this.impactDetector.push(motionMs2, now, impactThresholdMs2 * multiplier);
      if (res.triggered) {
        em.startAbortCountdown(`IMPACT_${(res.peak ?? motionMs2).toFixed(1)}MS2`, 10);
      }
    });

    // 2. Battery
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

    // 3. Nearby PulseTrack Pins
    const refreshPins = async () => {
      // The pins RPC is radius-bound to the caller's position, so it needs a fix first.
      const { coordinates, hasLocationFix } = useEmergencyStore.getState();
      if (!hasLocationFix) return;
      const pins = await fetchNearbyPinsRemote(coordinates.latitude, coordinates.longitude);
      useEmergencyStore.getState().setNearbyPins(pins);
    };
    void refreshPins();
    this.pinsInterval = setInterval(() => void refreshPins(), 25_000);

    // 4. Location
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      if (!perm.granted) return;

      const initialLoc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      this.recordLocation(initialLoc);

      this.locationSubscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          timeInterval: 5_000,
          distanceInterval: 8,
        },
        (loc) => this.recordLocation(loc)
      );
    } catch (e) {
      console.warn('[PulseTrack Telemetry] Location unavailable:', e);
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
    if (mode === 'travel_solo' || mode === 'travel_multiple') {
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
    this.accelSubscription?.remove();
    this.accelSubscription = null;
    if (this.batteryInterval) clearInterval(this.batteryInterval);
    this.batteryInterval = null;
    if (this.pinsInterval) clearInterval(this.pinsInterval);
    this.pinsInterval = null;
    this.locationSubscription?.remove();
    this.locationSubscription = null;
    this.isRunning = false;
  }
}

export const telemetryService = new TelemetryService();
