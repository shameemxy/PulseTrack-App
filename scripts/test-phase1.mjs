// Standalone checks for the Phase 1 pure logic. No test framework needed (Node >= 22.6 strips TS types):
//   node scripts/test-phase1.mjs
import assert from 'node:assert/strict';
import {
  haversineMeters,
  pointToSegment,
  distanceToPolyline,
  offsetPerpendicularToRoute,
  RouteWatchdogMachine,
} from '../src/services/routeGeometry.ts';
import { backoffMs, selectRunnable } from '../src/services/outboxOrder.ts';
import { recordMotionPeak, recordNoisePeak, snapshotPeaks, resetPeaks } from '../src/services/peakTracker.ts';
import { ImpactDetector } from '../src/services/impactDetector.ts';
import { normalizePhone } from '../supabase/functions/notify-contacts/phone.ts';
import {
  computeBaseScore,
  clampFinalScore,
  labelForScore,
  routeDeviationM,
  distanceToPolylineM,
} from '../supabase/functions/triage-incident/scoring.ts';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
}
const near = (actual, expected, tol, label = '') =>
  assert.ok(Math.abs(actual - expected) <= tol, `${label} expected ${expected} ±${tol}, got ${actual}`);

console.log('route geometry');
const A = { latitude: 12.9, longitude: 74.85 };
const B = { latitude: 12.9, longitude: 74.86 };
const mid = { latitude: 12.9, longitude: 74.855 };
const north200 = { latitude: 12.9 + 200 / 111195, longitude: 74.855 };

test('point 200 m off a segment midpoint measures ~200 m', () => {
  near(pointToSegment(north200, A, B).meters, 200, 3);
});
test('point past the segment end measures to the endpoint', () => {
  const past = { latitude: 12.9, longitude: 74.87 };
  near(pointToSegment(past, A, B).meters, haversineMeters(past, B), 1);
});
test('long sparse route: standing on the road mid-segment is ~0 m (vertex-only math would say ~20 km)', () => {
  const far = { latitude: 12.9, longitude: 75.04 }; // ~20 km east of A
  const route = [A, far, { latitude: 12.95, longitude: 75.2 }];
  const onRoad = { latitude: 12.9, longitude: 74.945 };
  const seg = distanceToPolyline(onRoad, route).meters;
  const vertexOnly = Math.min(...route.map((p) => haversineMeters(onRoad, p)));
  near(seg, 0, 5, 'segment');
  assert.ok(vertexOnly > 9000, `vertex-only distance should be huge, got ${vertexOnly}`);
});
test('server scoring.ts agrees with the client geometry', () => {
  near(distanceToPolylineM(north200, [A, B]), pointToSegment(north200, A, B).meters, 0.5);
});
test('offsetPerpendicularToRoute(400) lands 400 m off the route', () => {
  const route = [A, B, { latitude: 12.91, longitude: 74.87 }];
  const p = offsetPerpendicularToRoute(mid, route, 400);
  near(distanceToPolyline(p, route).meters, 400, 4);
});

console.log('route watchdog state machine');
const route = [A, B, { latitude: 12.91, longitude: 74.87 }];
const fixAt = (point, t, accuracy = 10) => ({ ...point, accuracy, timestamp: t });
const off400 = offsetPerpendicularToRoute(mid, route, 400);
const off200 = offsetPerpendicularToRoute(mid, route, 200);
const near100 = offsetPerpendicularToRoute(mid, route, 100);

test('needs 2 consecutive off-route fixes (1st is none, 2nd alerts)', () => {
  const m = new RouteWatchdogMachine();
  assert.equal(m.evaluate(fixAt(off400, 1000), route).event, 'none');
  const r = m.evaluate(fixAt(off400, 6000), route);
  assert.equal(r.event, 'deviation');
  near(r.distanceM, 400, 4);
});
test('a single on-route fix resets the streak', () => {
  const m = new RouteWatchdogMachine();
  m.evaluate(fixAt(off400, 1000), route);
  m.evaluate(fixAt(mid, 6000), route);
  assert.equal(m.evaluate(fixAt(off400, 11000), route).event, 'none');
});
test('fixes with accuracy > 75 m are ignored', () => {
  const m = new RouteWatchdogMachine();
  assert.equal(m.evaluate(fixAt(off400, 1000, 120), route).event, 'ignored_accuracy');
  assert.equal(m.evaluate(fixAt(off400, 2000, 120), route).event, 'ignored_accuracy');
  assert.equal(m.evaluate(fixAt(off400, 3000, 10), route).event, 'none'); // streak only 1
});
test('after an alert it stays quiet until back under 150 m, then re-arms', () => {
  const m = new RouteWatchdogMachine();
  m.evaluate(fixAt(off400, 1000), route);
  assert.equal(m.evaluate(fixAt(off400, 2000), route).event, 'deviation');
  assert.equal(m.evaluate(fixAt(off400, 3000), route).event, 'none'); // no nag loop
  assert.equal(m.evaluate(fixAt(off200, 4000), route).event, 'none'); // 200 m: inside corridor but above hysteresis
  assert.equal(m.evaluate(fixAt(near100, 5000), route).event, 'recovered');
  assert.equal(m.evaluate(fixAt(off400, 6000), route).event, 'none');
  assert.equal(m.evaluate(fixAt(off400, 7000), route).event, 'deviation');
});
test('re-alerts after 10 min still off-route', () => {
  const m = new RouteWatchdogMachine();
  m.evaluate(fixAt(off400, 0), route);
  m.evaluate(fixAt(off400, 1000), route);
  assert.equal(m.evaluate(fixAt(off400, 5 * 60_000), route).event, 'none');
  assert.equal(m.evaluate(fixAt(off400, 11 * 60_000), route).event, 'deviation');
});
test('rejectAlert() lets the next off-route fix alert again', () => {
  const m = new RouteWatchdogMachine();
  m.evaluate(fixAt(off400, 1000), route);
  assert.equal(m.evaluate(fixAt(off400, 2000), route).event, 'deviation');
  m.rejectAlert();
  assert.equal(m.evaluate(fixAt(off400, 3000), route).event, 'deviation');
});
test('no route => disarmed', () => {
  assert.equal(new RouteWatchdogMachine().evaluate(fixAt(off400, 1), []).event, 'disarmed');
});

console.log('priority scoring (peak-based)');
test('base score is 3 with nothing elevated', () => {
  assert.equal(computeBaseScore({ impactG: 1, audioDb: 0 }).score, 3);
});
test('peak telemetry counts even when the dispatch-time reading is calm', () => {
  const s = computeBaseScore({ peakMs2: 25, impactG: 1.0, peakDb: 91, audioDb: 12, battery: 55 });
  assert.equal(s.score, 7); // 3 + impact 2 + audio 2
  assert.deepEqual(s.factors.length, 2);
});
test('battery < 20 adds 1, route deviation > 300 adds 2, cap is 10', () => {
  assert.equal(computeBaseScore({ battery: 15 }).score, 4);
  assert.equal(computeBaseScore({ deviationM: 400 }).score, 5);
  assert.equal(computeBaseScore({ peakMs2: 30, peakDb: 95, battery: 10, deviationM: 500 }).score, 10);
});
test('thresholds: 15 m/s2 and 85 dB are exclusive / inclusive as specified', () => {
  assert.equal(computeBaseScore({ peakMs2: 15 }).score, 3); // > 15 only
  assert.equal(computeBaseScore({ peakMs2: 15.1 }).score, 5);
  assert.equal(computeBaseScore({ peakDb: 85 }).score, 5); // >= 85
  assert.equal(computeBaseScore({ peakDb: 84 }).score, 3);
});
test('duress forces 10 regardless of AI adjustment', () => {
  assert.equal(computeBaseScore({ duress: true }).score, 10);
  assert.equal(clampFinalScore(10, -2, true), 10);
});
test('AI adjustment is clamped to -2..+3 and the final score to 1..10', () => {
  assert.equal(clampFinalScore(5, 9, false), 8);
  assert.equal(clampFinalScore(5, -9, false), 3);
  assert.equal(clampFinalScore(9, 3, false), 10);
  assert.equal(clampFinalScore(1, -2, false), 1);
  assert.equal(clampFinalScore(5, Number.NaN, false), 5);
});
test('labels', () => {
  assert.deepEqual([10, 9, 8, 7, 5, 4, 3, 1].map(labelForScore), [
    'critical', 'critical', 'high', 'high', 'medium', 'medium', 'low', 'low',
  ]);
});
test('server routeDeviationM uses segments: on-road points do not count as deviation', () => {
  const planned = [A, { latitude: 12.9, longitude: 75.04 }];
  assert.ok(routeDeviationM(planned, [{ latitude: 12.9, longitude: 74.945 }]) < 5);
  assert.ok(routeDeviationM(planned, [north200]) > 150);
  assert.equal(routeDeviationM(null, [north200]), 0);
});

console.log('outbox FIFO + backoff');
const E = (id, type, incidentId, enqueuedAt, nextAttemptAt = 0) => ({ id, type, incidentId, enqueuedAt, nextAttemptAt });
test('backoff doubles from 4 s and caps at 60 s', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(backoffMs), [4000, 8000, 16000, 32000, 60000, 60000]);
});
test('FIFO within an incident, incident row first, resolve last', () => {
  const q = [
    E('r', 'resolve', 'A', 5),
    E('m', 'media', 'A', 3),
    E('i', 'incident', 'A', 1),
    E('d', 'duress', 'A', 4),
  ];
  assert.deepEqual(selectRunnable(q, 100).map((e) => e.id), ['i', 'm', 'd', 'r']);
});
test('same-timestamp tiebreak puts incident before its dependents', () => {
  const q = [E('d', 'duress', 'A', 7), E('i', 'incident', 'A', 7)];
  assert.deepEqual(selectRunnable(q, 100).map((e) => e.id), ['i', 'd']);
});
test('a backing-off entry blocks only later entries of the SAME incident', () => {
  const q = [
    E('iA', 'incident', 'A', 1, 5000), // retrying until t=5000
    E('mA', 'media', 'A', 2),
    E('iB', 'incident', 'B', 3),
  ];
  assert.deepEqual(selectRunnable(q, 1000).map((e) => e.id), ['iB']);
  assert.deepEqual(selectRunnable(q, 6000).map((e) => e.id), ['iA', 'mA', 'iB']);
});
test('force ignores backoff but keeps order; older incident first', () => {
  const q = [E('iB', 'incident', 'B', 9, 99999), E('iA', 'incident', 'A', 2, 99999), E('rA', 'resolve', 'A', 3, 99999)];
  assert.deepEqual(selectRunnable(q, 0, true).map((e) => e.id), ['iA', 'rA', 'iB']);
});

test('confirm runs before media and abort runs last (locked pre-alert ordering)', () => {
  const q = [
    E('a', 'abort', 'A', 9),
    E('m', 'media', 'A', 5),
    E('c', 'confirm', 'A', 5),
    E('i', 'incident', 'A', 1),
  ];
  assert.deepEqual(selectRunnable(q, 100).map((e) => e.id), ['i', 'c', 'm', 'a']);
});

console.log('notify-contacts phone normalisation');
test('10-digit Indian numbers get +91', () => {
  assert.equal(normalizePhone('9480486500'), '+919480486500');
  assert.equal(normalizePhone('94804 86500'), '+919480486500');
  assert.equal(normalizePhone('09480486500'), '+919480486500');
  assert.equal(normalizePhone('919480486500'), '+919480486500');
});
test('E.164 numbers pass through, junk is rejected', () => {
  assert.equal(normalizePhone('+91 94804-86500'), '+919480486500');
  assert.equal(normalizePhone('+14155238886'), '+14155238886');
  assert.equal(normalizePhone('0091 9480486500'), '+919480486500');
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone(''), null);
  assert.equal(normalizePhone('abc'), null);
});

console.log('peak tracker');
test('keeps the max inside the window and forgets old peaks', () => {
  resetPeaks();
  recordMotionPeak(22, 1_000);
  recordMotionPeak(8, 1_200);
  recordNoisePeak(91, 1_100);
  recordNoisePeak(40, 9_000);
  assert.deepEqual(snapshotPeaks(10_000), { peakMs2: 22, peakDb: 91 });
  assert.deepEqual(snapshotPeaks(25_000), { peakMs2: 0, peakDb: 0 }); // everything > 12 s old
});

console.log('impact detector (40 ms samples)');
function run(samples, threshold = 15) {
  const d = new ImpactDetector();
  let now = 10_000;
  for (const v of samples) {
    const r = d.push(v, now, threshold);
    if (r.triggered) return { ...r, at: now - 10_000 };
    now += 40;
  }
  return { triggered: false };
}
const still = (n) => Array(n).fill(0.4);
test('a single 40 ms spike of 18 m/s2 followed by stillness triggers (old 200 ms / 2-sample logic missed it)', () => {
  const r = run([...still(10), 18, ...still(60)]);
  assert.equal(r.triggered, true);
  assert.equal(r.kind, 'fall_still');
});
test('a hard impact >= 2x threshold triggers immediately', () => {
  const r = run([...still(5), 34]);
  assert.equal(r.kind, 'hard');
});
test('strong impacts that old code divided by 9.81 are no longer discarded (raw 6 g = 49 m/s2)', () => {
  assert.equal(run([...still(5), (6 - 1) * 9.81]).kind, 'hard');
});
test('three over-threshold samples in 500 ms trigger a burst', () => {
  assert.equal(run([...still(5), 16, 17, 16]).kind, 'burst');
});
test('a spike followed by continued movement does NOT trigger', () => {
  const walking = Array(80).fill(0).map((_, i) => 4 + (i % 3));
  assert.equal(run([...still(5), 18, ...walking]).triggered, false);
});
test('ordinary walking (peaks ~10 m/s2) never triggers', () => {
  const walk = Array(250).fill(0).map((_, i) => (i % 25 === 0 ? 10 : 2));
  assert.equal(run(walk).triggered, false);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
