import { Platform, PermissionsAndroid } from 'react-native';
import { BleManager, type Device } from 'react-native-ble-plx';
import { PULSETRACK_BLE_SERVICE_UUID } from '../config/ble';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useMeshStore } from '../stores/useMeshStore';
import { useGroupStore } from '../stores/useGroupStore';
import type { TrappedNodePayload } from '../types';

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
        ]);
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

    const filterUuids = scanAllNearbyForGroup ? null : [PULSETRACK_BLE_SERVICE_UUID];
    mgr.startDeviceScan(filterUuids, { allowDuplicates: false }, (error, device) => {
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

  private handleDiscoveredDevice(device: Device, isGroupMode: boolean): void {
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
      useMeshStore.getState().incrementRelayedCount();
    } catch {
      /* ignore malformed */
    }
  }

  public async startAdvertisingSOS(): Promise<boolean> {
    const emergencyStore = useEmergencyStore.getState();
    if (Platform.OS !== 'android') {
      emergencyStore.setDelivery({ ble: 'unavailable' });
      return false;
    }
    emergencyStore.setActiveTier('tier3_ble');
    // react-native-ble-plx is central/scan-only: this phone can LISTEN for nearby PulseTrack beacons but cannot
    // broadcast its own SOS until the native advertiser ships. Never report that as a delivery.
    const scanning = await this.startScanning(false);
    emergencyStore.setDelivery({ ble: 'unavailable' });
    return scanning;
  }

  public stopAdvertising(): void {
    this.stopScanning();
  }
}

export const bleMeshService = new BleMeshService();

export async function triggerTier3BleMesh(): Promise<boolean> {
  return bleMeshService.startAdvertisingSOS();
}
