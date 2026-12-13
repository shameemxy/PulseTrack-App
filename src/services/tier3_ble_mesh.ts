import { Platform, PermissionsAndroid } from 'react-native';
import { BleManager, type Device } from 'react-native-ble-plx';
import { PULSETRACK_BLE_SERVICE_UUID } from '../config/ble';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useMeshStore } from '../stores/useMeshStore';
import { useGroupStore } from '../stores/useGroupStore';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import type { TrappedNodePayload } from '../types';
import {
  base64ToBytes,
  bytesToBase64,
  decodeManufacturerData,
  encodeBeaconPacket,
  FLAG_DURESS,
  FLAG_SOS,
  type BeaconPacket,
} from './blePacket';
import { computeOriginHash, handleBeaconSighting, setOwnOriginHash } from './meshRelay';
import {
  hasBeaconPermission,
  isBeaconAvailable,
  startBeacon,
  stopBeacon,
  updateBeacon,
} from '../../modules/pulsetrack-ble-beacon';

const BEACON_REFRESH_MS = 30_000;

class BleMeshService {
  private manager: BleManager | null = null;
  private isScanning = false;
  private initFailed = false;

  private getManager(): BleManager | null {
    // Per PRD: BLE Mesh is active on Android; iOS uses live map pins instead.
    if (Platform.OS !== 'android') return null;
    if (this.manager) return this.manager;
    if (this.initFailed) return null;
    try {
      this.manager = new BleManager();
      return this.manager;
    } catch {
      this.initFailed = true;
      return null;
    }
  }

  public isScanningSupported(): boolean {
    return this.getManager() !== null;
  }

  private async requestAndroidBlePermissions(): Promise<boolean> {
    if (Platform.OS !== 'android') return false;
    try {
      const apiLevel = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10);
      if (apiLevel >= 31) {
        const res = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
        ]);
        // Scanning needs SCAN + CONNECT; ADVERTISE is only required to broadcast our own SOS (checked there).
        return (
          res[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] === PermissionsAndroid.RESULTS.GRANTED &&
          res[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] === PermissionsAndroid.RESULTS.GRANTED
        );
      }
      const loc = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
      return loc === PermissionsAndroid.RESULTS.GRANTED;
    } catch {
      return false;
    }
  }

  public async startScanning(scanAllNearbyForGroup = false): Promise<boolean> {
    const mgr = this.getManager();
    if (!mgr) {
      useMeshStore.getState().setRelayActive(false);
      return false;
    }
    if (this.isScanning) return true;

    const granted = await this.requestAndroidBlePermissions();
    if (!granted) return false;

    this.isScanning = true;
    useMeshStore.getState().setRelayActive(true);

    // The distress beacon is manufacturer data (no service UUID), and ble-plx cannot filter on manufacturer id,
    // so scan unfiltered and filter by company id + version byte + CRC in decodeManufacturerData.
    // Duplicates are allowed so an offline relayer can retry the same beacon once it regains internet.
    mgr.startDeviceScan(null, { allowDuplicates: true }, (error, device) => {
      if (error) {
        this.isScanning = false;
        useMeshStore.getState().setRelayActive(false);
        return;
      }
      if (device) {
        this.handleDiscoveredDevice(device, scanAllNearbyForGroup);
      }
    });
    return true;
  }

  public stopScanning(): void {
    const mgr = this.getManager();
    if (mgr && this.isScanning) {
      try {
        mgr.stopDeviceScan();
      } catch {
        /* ignore */
      }
    }
    this.isScanning = false;
    useMeshStore.getState().setRelayActive(false);
  }

  private handleBeaconAdvert(device: Device): boolean {
    if (!device.manufacturerData) return false;
    const packet = decodeManufacturerData(base64ToBytes(device.manufacturerData));
    if (!packet || (packet.flags & FLAG_SOS) === 0) return false;
    this.recordBeaconNode(device, packet);
    void handleBeaconSighting(packet);
    return true;
  }

  private recordBeaconNode(device: Device, packet: BeaconPacket): void {
    if (packet.latitude === null || packet.longitude === null) return;
    useMeshStore.getState().addOrUpdateTrappedNode({
      nodeId: `${packet.originHash}${packet.incidentPrefix}`,
      victimName: 'PulseTrack SOS beacon',
      latitude: packet.latitude,
      longitude: packet.longitude,
      batteryPct: packet.battery ?? 0,
      timestamp: Date.now(),
      rssi: device.rssi ?? undefined,
      hops: 1,
    });
  }

  private handleDiscoveredDevice(device: Device, isGroupMode: boolean): void {
    if (this.handleBeaconAdvert(device)) return;
    const rawData = device.serviceData?.[PULSETRACK_BLE_SERVICE_UUID];

    if (isGroupMode && (device.name || device.localName || rawData)) {
      useGroupStore.getState().upsertPeer({
        peerId: device.id,
        defaultName: device.localName || device.name || `Device ${device.id.slice(-4)}`,
        rssi: device.rssi ?? null,
        lastSeenAt: Date.now(),
        status: rawData ? 'sos' : 'ok',
      });
    }

    if (!rawData) return;

    try {
      const decoded = typeof atob === 'function' ? atob(rawData) : rawData;
      const parts = decoded.split('|');
      const lat = parseFloat(parts[2]);
      const lng = parseFloat(parts[3]);
      if (Number.isNaN(lat) || Number.isNaN(lng)) return;

      const payload: TrappedNodePayload = {
        nodeId: device.id,
        victimName: parts[1] || device.name || 'PulseTrack SOS Node',
        latitude: lat,
        longitude: lng,
        batteryPct: Number.isNaN(parseInt(parts[4], 10)) ? 0 : parseInt(parts[4], 10),
        timestamp: Date.now(),
        rssi: device.rssi ?? undefined,
        hops: 1,
      };
      useMeshStore.getState().addOrUpdateTrappedNode(payload);
    } catch {
      /* ignore malformed */
    }
  }

  private beaconTimer: ReturnType<typeof setInterval> | null = null;
  private beaconUnsub: (() => void) | null = null;

  private async buildBeaconBytes(): Promise<number[]> {
    const em = useEmergencyStore.getState();
    const incidentId = em.activeIncidentId ?? '00000000';
    const originHash = await computeOriginHash(incidentId);
    setOwnOriginHash(originHash);
    const firstEvent = em.timeline.length ? Math.min(...em.timeline.map((e) => e.timestamp)) : Date.now();
    return encodeBeaconPacket({
      originHash,
      incidentPrefix: incidentId.replace(/-/g, '').slice(0, 8).padEnd(8, '0'),
      latitude: em.hasLocationFix ? em.coordinates.latitude : null,
      longitude: em.hasLocationFix ? em.coordinates.longitude : null,
      battery: useTelemetryStore.getState().batteryLevel,
      flags: FLAG_SOS | (em.isDuressSilent ? FLAG_DURESS : 0),
      minutesSinceTrigger: Math.floor((Date.now() - firstEvent) / 60_000),
    });
  }

  /**
   * Starts the native BLE advertiser. `delivery.ble` becomes 'broadcasting' ONLY after Android confirms
   * AdvertiseCallback.onStartSuccess; it is never reported as delivered or relayed (nobody has acknowledged it).
   */
  public async startAdvertisingSOS(): Promise<boolean> {
    const emergencyStore = useEmergencyStore.getState();
    if (Platform.OS !== 'android') {
      emergencyStore.setDelivery({ ble: 'unavailable' });
      return false;
    }
    emergencyStore.setActiveTier('tier3_ble');
    // Also listen: this phone may be the one that relays somebody else's beacon.
    void this.startScanning(false);

    if (!isBeaconAvailable()) {
      emergencyStore.setDelivery({ ble: 'unavailable' }); // Expo Go / build without the native beacon module
      return false;
    }
    if (!hasBeaconPermission()) {
      emergencyStore.setDelivery({ ble: 'failed' });
      emergencyStore.addTimelineEvent({
        label: 'BLE beacon not started',
        detail: 'Bluetooth advertise permission is not granted',
        source: 'fallback',
        status: 'warn',
      });
      return false;
    }

    try {
      const bytes = await this.buildBeaconBytes();
      await startBeacon(bytesToBase64(bytes), emergencyStore.isStealthMode);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      useEmergencyStore.getState().setDelivery({ ble: 'failed' });
      useEmergencyStore.getState().addTimelineEvent({
        label: 'BLE beacon failed to start',
        detail: msg.slice(0, 120),
        source: 'fallback',
        status: 'warn',
      });
      return false;
    }

    useEmergencyStore.getState().setDelivery({ ble: 'broadcasting' });
    useEmergencyStore.getState().addTimelineEvent({
      label: 'BLE distress beacon broadcasting',
      detail: 'Nearby PulseTrack phones with internet can relay it. No receipt is expected.',
      source: 'fallback',
      status: 'ok',
    });

    this.clearBeaconTimers();
    this.beaconTimer = setInterval(() => {
      void this.buildBeaconBytes()
        .then((b) => updateBeacon(bytesToBase64(b)))
        .catch(() => useEmergencyStore.getState().setDelivery({ ble: 'failed' }));
    }, BEACON_REFRESH_MS);
    // Stop broadcasting as soon as the SOS ends (safe / cancelled / resolved).
    this.beaconUnsub = useEmergencyStore.subscribe((state) => {
      if (!state.isEmergencyActive) this.stopAdvertising();
    });
    return true;
  }

  private clearBeaconTimers(): void {
    if (this.beaconTimer) clearInterval(this.beaconTimer);
    this.beaconTimer = null;
    this.beaconUnsub?.();
    this.beaconUnsub = null;
  }

  public stopAdvertising(): void {
    this.clearBeaconTimers();
    void stopBeacon().catch(() => undefined);
    this.stopScanning();
  }
}

export const bleMeshService = new BleMeshService();

export async function triggerTier3BleMesh(): Promise<boolean> {
  return bleMeshService.startAdvertisingSOS();
}
