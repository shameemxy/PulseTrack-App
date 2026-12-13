// node scripts/test-phase4.mjs  (Node >= 22.6 strips TS types)
import assert from 'node:assert/strict';
import {
  encodeBeaconPacket, decodeManufacturerData, bytesToBase64, base64ToBytes, crc8, dedupeKey,
  BEACON_PAYLOAD_LEN, FLAG_SOS, FLAG_DURESS, FLAG_HAS_FIX,
} from '../src/services/blePacket.ts';
import { parseRelayRequest, meshKey } from '../supabase/functions/mesh-relay/validate.ts';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
const sample = { originHash: 'a1b2c3d4e5f6', incidentPrefix: '0badcafe', latitude: 12.9715987, longitude: 77.5945627,
  battery: 17, flags: FLAG_SOS, minutesSinceTrigger: 3 };
const onAir = (p) => [0xff, 0xff, ...encodeBeaconPacket(p)];

test('payload is 23 bytes, fits a legacy advert', () => {
  assert.equal(encodeBeaconPacket(sample).length, BEACON_PAYLOAD_LEN);
  assert.ok(2 + 2 + BEACON_PAYLOAD_LEN <= 31);
});
test('round trip keeps every field (1e-7 deg precision)', () => {
  const d = decodeManufacturerData(onAir(sample));
  assert.equal(d.originHash, sample.originHash);
  assert.equal(d.incidentPrefix, sample.incidentPrefix);
  assert.ok(Math.abs(d.latitude - sample.latitude) < 1e-7);
  assert.ok(Math.abs(d.longitude - sample.longitude) < 1e-7);
  assert.equal(d.battery, 17);
  assert.equal(d.minutesSinceTrigger, 3);
  assert.ok(d.flags & FLAG_SOS && d.flags & FLAG_HAS_FIX);
});
test('negative coordinates round trip', () => {
  const d = decodeManufacturerData(onAir({ ...sample, latitude: -33.8688197, longitude: -151.2092955 }));
  assert.ok(Math.abs(d.latitude + 33.8688197) < 1e-7);
});
test('no fix -> null coordinates, flag cleared', () => {
  const d = decodeManufacturerData(onAir({ ...sample, latitude: null, longitude: null }));
  assert.equal(d.latitude, null);
  assert.equal(d.flags & FLAG_HAS_FIX, 0);
});
test('unknown battery, duress flag, minutes clamp', () => {
  const d = decodeManufacturerData(onAir({ ...sample, battery: null, flags: FLAG_SOS | FLAG_DURESS, minutesSinceTrigger: 9999 }));
  assert.equal(d.battery, null);
  assert.ok(d.flags & FLAG_DURESS);
  assert.equal(d.minutesSinceTrigger, 255);
});
test('rejects wrong company id, version, length and corrupted checksum', () => {
  const ok = onAir(sample);
  assert.equal(decodeManufacturerData([0x4c, 0x00, ...ok.slice(2)]), null);
  const badVer = ok.slice(); badVer[2] = 2; assert.equal(decodeManufacturerData(badVer), null);
  assert.equal(decodeManufacturerData(ok.slice(0, 20)), null);
  const flipped = ok.slice(); flipped[14] ^= 0x10; assert.equal(decodeManufacturerData(flipped), null);
});
test('base64 round trip matches Node Buffer', () => {
  const bytes = encodeBeaconPacket(sample);
  assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString('base64'));
  assert.deepEqual(base64ToBytes(Buffer.from(bytes).toString('base64')), bytes);
});
test('dedupe key = originHash + incidentPrefix', () => {
  assert.equal(dedupeKey(sample), 'a1b2c3d4e5f60badcafe');
});
test('crc8 known vector ("123456789" -> 0xF4)', () => {
  assert.equal(crc8(Array.from(Buffer.from('123456789'))), 0xf4);
});
test('mesh-relay validation accepts a good body and drops bad coordinates', () => {
  const r = parseRelayRequest({ origin_hash: 'A1B2C3D4E5F6', incident_prefix: '0badcafe', latitude: 95, longitude: 10, battery: 140, flags: 1, minutes_since_trigger: 2 });
  assert.ok(r.ok);
  assert.equal(r.value.latitude, null);
  assert.equal(r.value.battery, 100);
  assert.equal(meshKey(r.value), 'a1b2c3d4e5f60badcafe');
});
test('mesh-relay validation rejects malformed hashes', () => {
  assert.equal(parseRelayRequest({ origin_hash: 'zz', incident_prefix: '0badcafe' }).ok, false);
  assert.equal(parseRelayRequest({ origin_hash: 'a1b2c3d4e5f6', incident_prefix: '123' }).ok, false);
  assert.equal(parseRelayRequest(null).ok, false);
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
