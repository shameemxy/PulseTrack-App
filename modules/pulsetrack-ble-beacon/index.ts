import { requireOptionalNativeModule } from 'expo';

interface PulseTrackBleBeaconNative {
  isSupported(): boolean;
  isAdvertising(): boolean;
  hasPermission(): boolean;
  startBeacon(packetBase64: string, discreet: boolean): Promise<boolean>;
  updateBeacon(packetBase64: string): Promise<boolean>;
  stopBeacon(): Promise<boolean>;
}

/** null in Expo Go, on iOS and in builds without the local module. */
const native = requireOptionalNativeModule<PulseTrackBleBeaconNative>('PulseTrackBleBeacon');

export const isBeaconAvailable = (): boolean => native !== null && native.isSupported();
export const hasBeaconPermission = (): boolean => native !== null && native.hasPermission();
export const isBeaconAdvertising = (): boolean => native !== null && native.isAdvertising();

/** Resolves only once the radio really started advertising. Rejects with an ERR_BLE_* code otherwise. */
export function startBeacon(packetBase64: string, discreet: boolean): Promise<boolean> {
  if (!native) return Promise.reject(new Error('PulseTrackBleBeacon native module is not in this build'));
  return native.startBeacon(packetBase64, discreet);
}

export function updateBeacon(packetBase64: string): Promise<boolean> {
  if (!native) return Promise.reject(new Error('PulseTrackBleBeacon native module is not in this build'));
  return native.updateBeacon(packetBase64);
}

export async function stopBeacon(): Promise<void> {
  if (native) await native.stopBeacon();
}
