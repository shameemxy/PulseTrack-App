/**
 * PulseTrack BLE distress packet (manufacturer-specific data, company id 0xFFFF).
 *
 * On-air manufacturer data = company id (FF FF) + this 23-byte payload:
 *   0      version (=1)
 *   1-6    originHash   first 6 bytes of SHA-256("pulsetrack-origin:" + normalized phone)
 *   7-10   incidentPrefix first 4 bytes of the incident UUID
 *   11-14  latitude  int32 big-endian, degrees * 1e7 (0x7FFFFFFF = no fix)
 *   15-18  longitude int32 big-endian, degrees * 1e7 (0x7FFFFFFF = no fix)
 *   19     battery % (255 = unknown)
 *   20     flags: bit0 SOS active, bit1 duress, bit2 location valid
 *   21     minutes since trigger (clamped 0..255)
 *   22     CRC-8 (poly 0x07) over bytes 0..21
 *
 * Why 23 and not 20: the listed fields (1+6+4+4+4+1+1+1+1) are 23 bytes. 2 + 23 = 25 bytes of manufacturer data
 * plus the 2-byte AD header = 27 <= 31, so it still fits one legacy advertisement.
 */

export const BEACON_COMPANY_ID = 0xffff;
export const BEACON_VERSION = 1;
export const BEACON_PAYLOAD_LEN = 23;
const NO_FIX = 0x7fffffff;

export const FLAG_SOS = 1;
export const FLAG_DURESS = 2;
export const FLAG_HAS_FIX = 4;

export interface BeaconPacket {
  originHash: string; // 12 hex chars
  incidentPrefix: string; // 8 hex chars
  latitude: number | null;
  longitude: number | null;
  battery: number | null;
  flags: number;
  minutesSinceTrigger: number;
}

export function crc8(bytes: ArrayLike<number>, length: number = bytes.length): number {
  let crc = 0;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] & 0xff;
    for (let b = 0; b < 8; b++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
}

function hexToBytes(hex: string, expectedBytes: number): number[] {
  if (!new RegExp(`^[0-9a-f]{${expectedBytes * 2}}$`, 'i').test(hex)) throw new Error('bad hex field');
  return Array.from({ length: expectedBytes }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

const bytesToHex = (b: ArrayLike<number>, from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => (b[from + i] & 0xff).toString(16).padStart(2, '0')).join('');

function putInt32(out: number[], offset: number, value: number) {
  const v = value | 0;
  out[offset] = (v >>> 24) & 0xff;
  out[offset + 1] = (v >>> 16) & 0xff;
  out[offset + 2] = (v >>> 8) & 0xff;
  out[offset + 3] = v & 0xff;
}

const getInt32 = (b: ArrayLike<number>, o: number) =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) | 0;

export function encodeBeaconPacket(p: BeaconPacket): number[] {
  const out = new Array<number>(BEACON_PAYLOAD_LEN).fill(0);
  out[0] = BEACON_VERSION;
  hexToBytes(p.originHash, 6).forEach((v, i) => (out[1 + i] = v));
  hexToBytes(p.incidentPrefix, 4).forEach((v, i) => (out[7 + i] = v));
  const fix =
    p.latitude !== null &&
    p.longitude !== null &&
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180;
  putInt32(out, 11, fix ? Math.round(p.latitude! * 1e7) : NO_FIX);
  putInt32(out, 15, fix ? Math.round(p.longitude! * 1e7) : NO_FIX);
  out[19] = p.battery === null || !Number.isFinite(p.battery) ? 255 : Math.max(0, Math.min(100, Math.round(p.battery)));
  out[20] = (p.flags & ~FLAG_HAS_FIX) | (fix ? FLAG_HAS_FIX : 0);
  out[21] = Math.max(0, Math.min(255, Math.floor(p.minutesSinceTrigger)));
  out[22] = crc8(out, 22);
  return out;
}

/** Returns null for anything that is not a valid v1 PulseTrack packet (wrong company id, version, size or CRC). */
export function decodeManufacturerData(bytes: ArrayLike<number>): BeaconPacket | null {
  if (bytes.length !== 2 + BEACON_PAYLOAD_LEN) return null;
  // BLE company ids are little-endian on the wire.
  if (((bytes[1] << 8) | bytes[0]) !== BEACON_COMPANY_ID) return null;
  const p = Array.from(bytes).slice(2);
  if (p[0] !== BEACON_VERSION) return null;
  if (crc8(p, 22) !== p[22]) return null;
  const latRaw = getInt32(p, 11);
  const lngRaw = getInt32(p, 15);
  const hasFix = (p[20] & FLAG_HAS_FIX) !== 0 && latRaw !== NO_FIX && lngRaw !== NO_FIX;
  const latitude = hasFix ? latRaw / 1e7 : null;
  const longitude = hasFix ? lngRaw / 1e7 : null;
  if (hasFix && (Math.abs(latitude!) > 90 || Math.abs(longitude!) > 180)) return null;
  return {
    originHash: bytesToHex(p, 1, 7),
    incidentPrefix: bytesToHex(p, 7, 11),
    latitude,
    longitude,
    battery: p[19] === 255 ? null : Math.min(100, p[19]),
    flags: p[20],
    minutesSinceTrigger: p[21],
  };
}

export const dedupeKey = (p: Pick<BeaconPacket, 'originHash' | 'incidentPrefix'>) => `${p.originHash}${p.incidentPrefix}`;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: ArrayLike<number>): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

export function base64ToBytes(b64: string): number[] {
  const clean = b64.replace(/=+$/, '');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) return [];
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return out;
}
