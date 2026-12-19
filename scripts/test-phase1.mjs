// Standalone checks for the Phase 1 pure logic. No test framework needed (Node >= 22.6 strips TS types):
//   node scripts/test-phase1.mjs
import assert from 'node:assert/strict';
import {
  haversineMeters,
  pointToSegment,
  distanceToPolyline,
  offsetPerpendicularToRoute,
  RouteWatchdogMachine,
  watchdogOptionsFor,
  reduceRoute,
} from '../src/services/routeGeometry.ts';
import { formatShareMessage, trimMedical, SHARE_HEADERS } from '../src/services/shareFormat.ts';
import { backoffMs, selectRunnable } from '../src/services/outboxOrder.ts';
import { recordMotionPeak, recordNoisePeak, snapshotPeaks, resetPeaks } from '../src/services/peakTracker.ts';
import { ImpactDetector, STILL_HOLD_MS, WARMUP_MS } from '../src/services/impactDetector.ts';
import { AudioGate, dbfsToSpl, MOTION_BLANKING_MS } from '../src/services/audioGate.ts';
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

console.log('impact detector (20 ms samples, fall + crash patterns)');
const STEP = 20;
const THR = 25;
/** A scripted run: each item is {n, mag} (n samples of magnitude `mag` in g) or {n, ms2} (n samples of motion ms2). */
const mag = (n, g) => ({ n, g });
const move = (n, ms2) => ({ n, g: 1 + ms2 / 9.81 });
const calm = (ms) => move(Math.round(ms / STEP), 0.3);
function runImpact(script, { threshold = THR, prelude = true, detector } = {}) {
  const d = detector ?? new ImpactDetector();
  let t = 100_000;
  const steps = prelude ? [calm(WARMUP_MS + 500), ...script] : script;
  for (const seg of steps) {
    for (let i = 0; i < seg.n; i += 1) {
      const r = d.push({ magnitudeG: typeof seg.g === 'function' ? seg.g(i) : seg.g, tMs: t }, threshold);
      if (r.triggered) return { ...r, at: t };
      t += STEP;
    }
  }
  return { triggered: false };
}

test('set-down: lowered gently, one 35 m/s2 contact spike, then lying still does NOT trigger', () => {
  assert.equal(runImpact([mag(12, 0.85), move(1, 35), calm(6000)]).triggered, false);
});
test('a single 80 m/s2 sample followed by stillness does NOT trigger (old "hard" rule removed)', () => {
  assert.equal(runImpact([move(1, 80), calm(6000)]).triggered, false);
});
test('three 28 m/s2 samples in 500 ms then stillness do NOT trigger (old "burst" rule removed)', () => {
  assert.equal(runImpact([move(1, 28), calm(120), move(1, 28), calm(120), move(1, 28), calm(6000)]).triggered, false);
});
test('pick-up: lift with a dip to 0.75 g and a 20 m/s2 jolt, then held still does NOT trigger', () => {
  assert.equal(runImpact([move(25, 6), mag(6, 0.75), move(2, 20), move(30, 5), calm(6000)]).triggered, false);
});
test('running: 22 m/s2 foot strikes every 280 ms for 8 s, then stopping, does NOT trigger', () => {
  const stride = [move(1, 40), move(13, 5)];
  const run = Array(28).fill(stride).flat();
  assert.equal(runImpact([...run, calm(6000)]).triggered, false);
});
test('cushion drop: 250 ms free-fall, 30 m/s2 landing, then lying still triggers a FALL', () => {
  const r = runImpact([mag(13, 0.1), move(2, 30), calm(5000)]);
  assert.equal(r.triggered, true);
  assert.equal(r.kind, 'fall');
  near(r.peak, 30, 0.5, 'peak');
});
test('the fall only triggers after >= 2.5 s of stillness (not instantly)', () => {
  const d = new ImpactDetector();
  let t = 100_000;
  const feed = (g, n) => {
    for (let i = 0; i < n; i += 1) {
      const r = d.push({ magnitudeG: g, tMs: t }, THR);
      t += STEP;
      if (r.triggered) return t;
    }
    return null;
  };
  feed(1, 150);
  feed(0.1, 13);
  feed(1 + 30 / 9.81, 2);
  const landed = t;
  const firedAt = feed(1.03, 400);
  assert.ok(firedAt !== null && firedAt - landed >= STILL_HOLD_MS, `fired ${firedAt && firedAt - landed} ms after landing`);
});
test('dropped, then immediately grabbed (movement within 2 s) does NOT trigger', () => {
  assert.equal(runImpact([mag(13, 0.1), move(2, 30), calm(1200), move(20, 8), move(100, 6), calm(1500)]).triggered, false);
});
test('free-fall too short (80 ms) before a 30 m/s2 hit does NOT arm the fall rule', () => {
  assert.equal(runImpact([mag(4, 0.1), move(2, 30), calm(6000)]).triggered, false);
});
test('free-fall followed by an impact after 600 ms does NOT count (window is 400 ms)', () => {
  assert.equal(runImpact([mag(13, 0.1), calm(600), move(2, 30), calm(6000)]).triggered, false);
});
test('crash: 160 ms sustained 60 m/s2 shock, then still triggers a CRASH', () => {
  const r = runImpact([move(8, 60), calm(5000)]);
  assert.equal(r.triggered, true);
  assert.equal(r.kind, 'crash');
});
test('a crash followed by continued movement (walking away) does NOT trigger', () => {
  const walking = Array(400).fill(0).map((_, i) => move(1, 4 + (i % 3)));
  assert.equal(runImpact([move(8, 60), ...walking]).triggered, false);
});
test('ordinary walking (peaks ~10 m/s2) never triggers', () => {
  const walk = Array(400).fill(0).map((_, i) => move(1, i % 25 === 0 ? 10 : 2));
  assert.equal(runImpact(walk).triggered, false);
});
test('a crash inside the first 2.5 s warm-up is ignored', () => {
  assert.equal(runImpact([move(8, 60), calm(6000)], { prelude: false }).triggered, false);
});
test('a sensor-time gap > 500 ms (app resumed) restarts the warm-up, so a crash right after it is ignored', () => {
  const d = new ImpactDetector();
  let t = 100_000;
  for (let i = 0; i < 200; i += 1) d.push({ magnitudeG: 1, tMs: (t += STEP) }, THR);
  t += 30_000; // suspended for 30 s, then events resume
  let fired = false;
  for (let i = 0; i < 8; i += 1) fired = d.push({ magnitudeG: 1 + 60 / 9.81, tMs: (t += STEP) }, THR).triggered || fired;
  for (let i = 0; i < 300; i += 1) fired = d.push({ magnitudeG: 1.03, tMs: (t += STEP) }, THR).triggered || fired;
  assert.equal(fired, false);
});
test('startWarmup() discards a pending candidate', () => {
  const d = new ImpactDetector();
  let t = 100_000;
  for (let i = 0; i < 200; i += 1) d.push({ magnitudeG: 1, tMs: (t += STEP) }, THR);
  for (let i = 0; i < 8; i += 1) d.push({ magnitudeG: 1 + 60 / 9.81, tMs: (t += STEP) }, THR);
  d.startWarmup();
  let fired = false;
  for (let i = 0; i < 300; i += 1) fired = d.push({ magnitudeG: 1.03, tMs: (t += STEP) }, THR).triggered || fired;
  assert.equal(fired, false);
});
test('the High-Sensitivity threshold (x0.85) still needs the pattern', () => {
  const thr = THR * 0.85;
  assert.equal(runImpact([move(1, 30), calm(6000)], { threshold: thr }).triggered, false);
  assert.equal(runImpact([mag(13, 0.1), move(2, 30), calm(5000)], { threshold: thr }).kind, 'fall');
});

console.log('audio gate (100 ms polling, 1.5 s window)');
const IOS = 'ios';
const ANDROID = 'android';
const AUDIO_THR = 80;
function runAudio(dbfsList, platform = IOS, { gate = new AudioGate(), t0 = 0, thr = AUDIO_THR } = {}) {
  let t = t0;
  for (const dbfs of dbfsList) {
    const r = gate.push(dbfsToSpl(dbfs, platform), t, thr);
    if (r.triggered) return { ...r, at: t - t0 };
    t += 100;
  }
  return { triggered: false };
}
const repeat = (pattern, times) => Array(times).fill(pattern).flat();

test('iOS speech (about -30..-22 dBFS) reads ~40-50 dB and never triggers in 30 s', () => {
  const speech = Array(300).fill(0).map((_, i) => -30 + (i % 9));
  near(dbfsToSpl(-25, IOS), 45, 5, 'speech dB');
  assert.equal(runAudio(speech).triggered, false);
});
test('a single clap (-3 dBFS for one poll, then decaying) never triggers', () => {
  assert.equal(runAudio([...Array(20).fill(-40), -3, -18, -30, ...Array(30).fill(-45)]).triggered, false);
});
test('a clap that clips two polls in a row still does not trigger', () => {
  assert.equal(runAudio([...Array(20).fill(-40), -2, -2, -20, -35, ...Array(30).fill(-45)]).triggered, false);
});
test('5 Hz clapping (loud poll, quiet poll, repeat) for 6 s never triggers', () => {
  assert.equal(runAudio(repeat([-4, -26], 30)).triggered, false);
});
test('desk taps (one loud poll per 300 ms) never trigger', () => {
  assert.equal(runAudio(repeat([-3, -35, -40], 40)).triggered, false);
});
test('a 2 s scream (about -5..-8 dBFS, one dip) triggers once the 1.5 s window fills', () => {
  const scream = [-6, -5, -7, -6, -8, -5, -6, -12, -6, -7, -5, -6, -8, -6, -5, -7, -6, -6, -5, -7];
  const r = runAudio([...Array(10).fill(-45), ...scream]);
  assert.equal(r.triggered, true);
  assert.ok(r.recent.length > 10, 'carries the recent-sample log for the __DEV__ trace');
});
test('a scream with 3 consecutive dropouts does NOT trigger', () => {
  const broken = [-6, -5, -7, -6, -8, -5, -6, -20, -20, -20, -6, -7, -5, -6, -8, -6, -5, -7];
  assert.equal(runAudio(broken).triggered, false);
});
test('a loud stretch containing a near-silent dip (> 12 dB under the threshold) does NOT trigger', () => {
  const dip = [-6, -5, -7, -6, -8, -5, -6, -45, -6, -7, -5, -6, -8, -6, -5, -7, -6, -5];
  assert.equal(runAudio(dip).triggered, false);
});
test('11 loud samples of 15 (one short of the 12 needed, misses never consecutive) does NOT trigger', () => {
  const eleven = [-6, -6, -12, -6, -6, -12, -6, -6, -12, -6, -6, -12, -6, -6, -6]; // 4 misses -> 11 hits
  assert.equal(runAudio(eleven).triggered, false);
});
test('12 loud samples of 15 (the minimum, misses never consecutive) triggers', () => {
  const twelve = [-6, -6, -12, -6, -6, -12, -6, -6, -12, -6, -6, -6, -6, -6, -6]; // 3 misses -> 12 hits
  assert.equal(runAudio(twelve).triggered, true);
});
test('audio is ignored for 1 s after a handling jolt, then needs a fresh full window', () => {
  const gate = new AudioGate();
  gate.noteMotionSpike(0);
  const r = runAudio(Array(40).fill(-5), IOS, { gate });
  assert.equal(r.triggered, true);
  assert.ok(r.at >= MOTION_BLANKING_MS + 1400, `fired at ${r.at} ms`);
});
test('Android: a peak-hold clap (about -6 dBFS) stays under the 80 dB trigger; a -4 dBFS shout passes', () => {
  assert.ok(dbfsToSpl(-6.5, ANDROID) < 80);
  assert.ok(dbfsToSpl(-4, ANDROID) >= 80);
  assert.equal(runAudio(repeat([-6.5, -30], 40), ANDROID).triggered, false);
  assert.equal(runAudio(Array(20).fill(-4), ANDROID).triggered, true);
});
test('High-Sensitivity (75 dB threshold) lets a slightly quieter sustained shout through', () => {
  assert.equal(runAudio(Array(20).fill(-9), IOS, { thr: AUDIO_THR - 5 }).triggered, true);
  assert.equal(runAudio(Array(20).fill(-9), IOS).triggered, false);
});


console.log('phase 3: dynamic watchdog options, approaching state, route reduction');
test('watchdogOptionsFor(300) equals the old fixed defaults', () => {
  const o = watchdogOptionsFor(300);
  assert.deepEqual([o.deviationM, o.hysteresisM, o.maxAccuracyM, o.confirmFixes], [300, 150, 75, 2]);
});
test('watchdogOptionsFor(25): re-arm 12.5 m, accuracy gate 15 m, 3 confirming fixes', () => {
  const o = watchdogOptionsFor(25);
  assert.deepEqual([o.deviationM, o.hysteresisM, o.maxAccuracyM, o.confirmFixes], [25, 12.5, 15, 3]);
});
test('accuracy gate is min(75, max(15, 0.5x limit)) and confirmations switch at 100 m', () => {
  assert.equal(watchdogOptionsFor(20).maxAccuracyM, 15);
  assert.equal(watchdogOptionsFor(60).maxAccuracyM, 30);
  assert.equal(watchdogOptionsFor(500).maxAccuracyM, 75);
  assert.equal(watchdogOptionsFor(99).confirmFixes, 3);
  assert.equal(watchdogOptionsFor(100).confirmFixes, 2);
});
test('25 m limit needs 3 confirming off-route fixes and ignores a GPS +/-30 m fix', () => {
  const m = new RouteWatchdogMachine(watchdogOptionsFor(25));
  const off40 = offsetPerpendicularToRoute(mid, route, 40);
  assert.equal(m.evaluate(fixAt(off40, 1000, 30), route).event, 'ignored_accuracy');
  assert.equal(m.evaluate(fixAt(off40, 3000, 8), route).event, 'none');
  assert.equal(m.evaluate(fixAt(off40, 5000, 8), route).event, 'none');
  assert.equal(m.evaluate(fixAt(off40, 7000, 8), route).event, 'deviation');
});
test('re-arms below 0.5x the limit, not before', () => {
  const m = new RouteWatchdogMachine(watchdogOptionsFor(40));
  const off60 = offsetPerpendicularToRoute(mid, route, 60);
  const off30 = offsetPerpendicularToRoute(mid, route, 30);
  const off10 = offsetPerpendicularToRoute(mid, route, 10);
  for (let i = 0; i < 3; i++) m.evaluate(fixAt(off60, 1000 + i * 2000, 5), route);
  assert.equal(m.evaluate(fixAt(off30, 9000, 5), route).event, 'none'); // 30 m is inside 40 but above 20
  assert.equal(m.evaluate(fixAt(off10, 11000, 5), route).event, 'recovered');
});
test('approaching: off-route fixes never alert until one lands inside the limit', () => {
  const m = new RouteWatchdogMachine();
  m.reset(true);
  assert.equal(m.evaluate(fixAt(off400, 1000), route).event, 'approaching');
  assert.equal(m.evaluate(fixAt(off400, 2000), route).event, 'approaching');
  assert.equal(m.evaluate(fixAt(off400, 3000), route).event, 'approaching');
  assert.equal(m.evaluate(fixAt(near100, 4000), route).event, 'armed_on_route');
  assert.equal(m.evaluate(fixAt(off400, 5000), route).event, 'none');
  assert.equal(m.evaluate(fixAt(off400, 6000), route).event, 'deviation');
});
test('approaching still honours the accuracy gate (a bad fix cannot arm it)', () => {
  const m = new RouteWatchdogMachine();
  m.reset(true);
  assert.equal(m.evaluate(fixAt(mid, 1000, 200), route).event, 'ignored_accuracy');
});
test('configure() applies a new limit to the next fix', () => {
  const m = new RouteWatchdogMachine();
  const off100 = offsetPerpendicularToRoute(mid, route, 100);
  assert.equal(m.evaluate(fixAt(off100, 1000), route).event, 'none');
  m.configure(watchdogOptionsFor(50));
  m.evaluate(fixAt(off100, 2000), route);
  m.evaluate(fixAt(off100, 3000), route);
  assert.equal(m.evaluate(fixAt(off100, 4000), route).event, 'deviation');
});
test('reduceRoute keeps the ends and caps the count; detection geometry is untouched', () => {
  const long = Array.from({ length: 1000 }, (_, i) => ({ latitude: 12 + i * 1e-4, longitude: 74 }));
  const r = reduceRoute(long, 80);
  assert.equal(r.length, 80);
  assert.deepEqual(r[0], long[0]);
  assert.deepEqual(r[79], long[999]);
  assert.equal(long.length, 1000);
  assert.equal(reduceRoute(long.slice(0, 10), 80).length, 10);
});

console.log('phase 3: shared share message');
const base = { header: SHARE_HEADERS.live, name: 'Asha', age: 34, blood: 'O+', medical: 'Asthma', latitude: 12.9141, longitude: 74.856, accuracyM: 12.4, batteryPct: 75, link: 'https://x/track/1?token=t' };
test('full message has every field in order', () => {
  assert.equal(
    formatShareMessage(base, 'live'),
    ['PulseTrack Live Location', 'Name: Asha · Age: 34 · Blood: O+', 'Medical: Asthma', 'Location: 12.91410, 74.85600 (±12 m)', 'Battery: 75%', 'Live tracking: https://x/track/1?token=t'].join('\n')
  );
});
test('empty fields are omitted, not shown as Unknown', () => {
  const msg = formatShareMessage({ ...base, name: '', age: null, blood: null, medical: '', latitude: null, longitude: null, accuracyM: null, batteryPct: null }, 'live');
  assert.equal(msg, 'PulseTrack Live Location\nLive tracking: https://x/track/1?token=t');
});
test('age 0 is kept (a newborn is a valid age), missing accuracy drops the +/- part', () => {
  const msg = formatShareMessage({ ...base, age: 0, accuracyM: null }, 'live');
  assert.ok(msg.includes('Age: 0'));
  assert.ok(msg.includes('Location: 12.91410, 74.85600\n'));
});
test('medical notes trim to 160 characters with an ellipsis, whitespace collapsed', () => {
  const t = trimMedical('a   b\n'.repeat(100));
  assert.ok(t.length <= 160 && t.endsWith('…'));
  assert.equal(trimMedical('  short   note '), 'short note');
  assert.ok(trimMedical('x'.repeat(500), 80).length <= 80);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
