/**
 * PulseTrack BLE identifiers.
 *
 * The previous service UUID 0xFD6F belongs to the Bluetooth SIG-assigned
 * COVID-19 Exposure Notification service, so other apps and OS components may
 * advertise or scan it. PulseTrack uses its own random 128-bit UUID instead.
 *
 * Do not change these values after devices are deployed: peers match on them.
 *
 * Roles: the distress beacon is advertised by the local native module modules/pulsetrack-ble-beacon
 * (manufacturer data, company id 0xFFFF, see services/blePacket.ts). react-native-ble-plx is the scanner only.
 * This service UUID is kept for the legacy service-data path and for group-mode peers.
 */
export const PULSETRACK_BLE_SERVICE_UUID = '80E47C9C-99FF-404E-B689-99C6D3219139';

/** Characteristic carrying the compact SOS payload. */
export const PULSETRACK_BLE_SOS_CHAR_UUID = '80E47C9D-99FF-404E-B689-99C6D3219139';
