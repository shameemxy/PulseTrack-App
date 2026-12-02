import { Accelerometer } from 'expo-sensors';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useAppStore } from '../stores/useAppStore';
import { fetchNearbyPinsRemote } from './supabase';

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
  private highImpactCount = 0;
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
    this.highImpactCount = 0;

    // 1. Accelerometer (real 3-axis delta m/s² + G)
    Accelerometer.setUpdateInterval(200);
    this.accelSubscription = Accelerometer.addListener((data) => {
      const rawMag = Math.sqrt(data.x * data.x + data.y * data.y + data.z * data.z);
      // Guard against rare Android HALs returning raw m/s² (~9.8) instead of G (~1.0)
      const magnitudeG = rawMag > 5.5 ? rawMag / 9.81 : rawMag;
      const motionMs2 = Math.max(0, Math.abs(magnitudeG - 1.0) * 9.81);
      useTelemetryStore.getState().setTelemetryData({ impactG: magnitudeG, motionMs2 });

      if (Date.now() - this.startedAt < 2500) return;

      const activeMode = useAppStore.getState().activeProfile;
      const { impactThresholdMs2 } = useTelemetryStore.getState();
      const multiplier = activeMode === 'disaster' ? 0.85 : 1.0;

      if (motionMs2 >= impactThresholdMs2 * multiplier) {
        this.highImpactCount += 1;
        if (this.highImpactCount >= 2) {
          const em = useEmergencyStore.getState();
          if (!em.isEmergencyActive && em.abortCountdownSec === null) {
            this.highImpactCount = 0;
            em.startAbortCountdown(`IMPACT_${motionMs2.toFixed(1)}MS2`, 10);
          }
        }
      } else {
        this.highImpactCount = 0;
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
      const pins = await fetchNearbyPinsRemote();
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
