import { useSyncExternalStore } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { AudioModule, RecordingPresets, setAudioModeAsync, type RecordingOptions } from 'expo-audio';
import { useTelemetryStore } from '../stores/useTelemetryStore';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { micArbiter, type MicLease } from './micArbiter';
import { recordNoisePeak } from './peakTracker';
import { audioGate, dbfsToSpl, POLL_MS } from './audioGate';

/**
 * App-wide passive microphone level monitor and loud-audio SOS trigger.
 *
 * Lives outside React so the trigger works on every screen (it used to be mounted inside TelemetryStrip, so the
 * audio trigger was silently off whenever the Protection screen was not open). App.tsx decides when it should run
 * via setEnabled(); the monitor keeps itself alive while enabled:
 *  - restarts when the app returns to the foreground (iOS suspends the input in the background)
 *  - stall watchdog: no valid metering sample for STALL_MS → re-arm the audio session and restart the recorder
 *    (e.g. something switched the iOS AVAudioSession to playback-only)
 */

export type AudioMonitorState = 'off' | 'starting' | 'running' | 'stalled' | 'denied';

const METER_WARMUP_MS = 2500;
/** UI store push interval; the gate itself runs at POLL_MS (100 ms) but the sparkline only needs ~3 Hz. */
const UI_PUSH_MS = 300;
const HIGH_SENSITIVITY_AUDIO_DB = 5;
/** No valid sample for this long after warm-up → restart. */
const STALL_MS = 4000;
/** Watchdog restarts allowed per minute before giving up until the next foreground / manual restart. */
const MAX_AUTO_RESTARTS_PER_MIN = 3;
/**
 * Upper bound for each native start step (permission read, mic lease, audio session, prepare). Without it a hung
 * native promise left the state at 'starting' forever ("-- dB STARTING…"), and every later restart (including the
 * foreground restart) queued behind it.
 */
const START_STEP_TIMEOUT_MS = 6000;

function withTimeout<T>(p: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${START_STEP_TIMEOUT_MS} ms`)), START_STEP_TIMEOUT_MS);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

type Recorder = InstanceType<typeof AudioModule.AudioRecorder>;

function meterRecordingOptions(): RecordingOptions {
  return { ...RecordingPresets.LOW_QUALITY, isMeteringEnabled: true };
}

/** Flattened per-platform options, as expo-audio's useAudioRecorder hands them to the native constructor. */
function nativeConstructorOptions(): ConstructorParameters<typeof AudioModule.AudioRecorder>[0] {
  const p = RecordingPresets.LOW_QUALITY;
  const common = {
    extension: p.extension,
    sampleRate: p.sampleRate,
    numberOfChannels: p.numberOfChannels,
    bitRate: p.bitRate,
    isMeteringEnabled: true,
  };
  const platform = Platform.OS === 'ios' ? p.ios : Platform.OS === 'android' ? p.android : p.web;
  return { ...common, ...platform } as ConstructorParameters<typeof AudioModule.AudioRecorder>[0];
}

class AudioMonitor {
  private enabled = false;
  private state: AudioMonitorState = 'off';
  private listeners = new Set<() => void>();

  private recorder: Recorder | null = null;
  private lease: MicLease | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Bumped on every stop; an in-flight start() that sees a different value aborts. */
  private generation = 0;
  /** Serialises start/stop so they never interleave on the native recorder. */
  private queue: Promise<void> = Promise.resolve();

  private startedAt = 0;
  private lastValidSampleAt = 0;
  private uiMaxDb = 0;
  private lastUiPush = 0;
  private restartTimes: number[] = [];
  private appStateSub: { remove: () => void } | null = null;
  private appState: AppStateStatus = AppState.currentState;

  // ---- external store API (useSyncExternalStore) ----
  public getState = (): AudioMonitorState => this.state;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(next: AudioMonitorState): void {
    if (this.state === next) return;
    this.state = next;
    this.listeners.forEach((l) => {
      try {
        l();
      } catch {
        /* ignore */
      }
    });
  }

  // ---- control ----
  /** Desired running state, owned by App.tsx (armed, onboarded, no active SOS, siren silent). */
  public setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.attachAppState();
      this.restartTimes = [];
      this.enqueue(() => this.doStart());
    } else {
      this.detachAppState();
      this.enqueue(() => this.doStop('off'));
    }
  }

  /** Resolves once every queued start/stop has finished (the recorder and mic lease are released after a stop). */
  public whenIdle(): Promise<void> {
    return this.queue;
  }

  /** Manual or automatic restart. No-op while disabled. */
  public restart(opts: { recreateRecorder?: boolean } = {}): void {
    if (!this.enabled) return;
    this.enqueue(async () => {
      await this.doStop('starting');
      if (opts.recreateRecorder) this.releaseRecorder();
      await this.doStart();
    });
  }

  /** User-initiated restart (e.g. tapping the "mic stalled" chip): also resets the watchdog budget. */
  public manualRestart(): void {
    this.restartTimes = [];
    this.restart({ recreateRecorder: true });
  }

  private enqueue(op: () => Promise<void>): void {
    this.queue = this.queue.then(op).catch((err) => console.warn('[AudioMonitor] op failed:', err));
  }

  private attachAppState(): void {
    if (this.appStateSub) return;
    this.appState = AppState.currentState;
    this.appStateSub = AppState.addEventListener('change', (next) => {
      const prev = this.appState;
      this.appState = next;
      if (next === 'active' && prev !== 'active') {
        this.restartTimes = [];
        this.restart();
      }
    });
  }

  private detachAppState(): void {
    this.appStateSub?.remove();
    this.appStateSub = null;
  }

  private getRecorder(): Recorder {
    if (!this.recorder) {
      this.recorder = new AudioModule.AudioRecorder(nativeConstructorOptions());
    }
    return this.recorder;
  }

  private releaseRecorder(): void {
    const r = this.recorder;
    this.recorder = null;
    try {
      (r as unknown as { release?: () => void } | null)?.release?.();
    } catch {
      /* ignore */
    }
  }

  private async doStart(): Promise<void> {
    if (!this.enabled) return;
    const gen = this.generation;
    this.setState('starting');

    try {
      let perm = await withTimeout(AudioModule.getRecordingPermissionsAsync(), 'permission read');
      if (!perm.granted && perm.canAskAgain) {
        // Not timed: the user may legitimately take a while to answer the system prompt.
        perm = await AudioModule.requestRecordingPermissionsAsync();
      }
      if (!perm.granted) {
        this.setState('denied');
        return;
      }
      if (gen !== this.generation || !this.enabled) return;

      // An SOS recording preempts us through onPreempt; we wait here while it holds the mic.
      const lease = await withTimeout(micArbiter.acquire('meter', () => this.preempted()), 'mic lease');
      if (gen !== this.generation || !this.enabled) {
        lease.release();
        return;
      }
      this.lease = lease;

      // Required on iOS: re-arm the AVAudioSession for input (the siren / SOS clip leave it playback-only).
      await withTimeout(setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true }), 'audio session');

      const recorder = this.getRecorder();
      await withTimeout(recorder.prepareToRecordAsync(meterRecordingOptions()), 'recorder prepare');
      // Superseded while preparing: whoever bumped the generation already released the lease; never record().
      if (gen !== this.generation || !this.enabled) return;
      recorder.record();

      this.startedAt = Date.now();
      this.lastValidSampleAt = this.startedAt;
      audioGate.reset();
      this.uiMaxDb = 0;
      this.lastUiPush = 0;
      this.timer = setInterval(() => this.tick(), POLL_MS);
      // Stays 'starting' until the first valid metering sample arrives (see tick), so "running" always means the
      // AUDIO value on screen is live.
    } catch (err) {
      if (gen !== this.generation) return; // a newer start/stop owns the monitor now
      console.warn('[AudioMonitor] start failed:', err);
      // Late-resolving native steps from this attempt must abort at their generation checks.
      this.generation += 1;
      this.lease?.release();
      this.lease = null;
      this.setState('stalled');
      // A broken native recorder is replaced on the next attempt.
      this.releaseRecorder();
      this.scheduleWatchdogRestart();
    }
  }

  private async doStop(nextState: AudioMonitorState): Promise<void> {
    this.generation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    audioGate.reset();
    try {
      if (this.recorder?.isRecording) await this.recorder.stop();
    } catch {
      /* not recording / already stopped */
    }
    this.lease?.release();
    this.lease = null;
    this.setState(nextState);
  }

  /** Called by micArbiter when an SOS recording needs the microphone. */
  private async preempted(): Promise<void> {
    await this.doStop(this.enabled ? 'starting' : 'off');
    // Queue a resume after the SOS recorder has taken the lease; it then waits in micArbiter.acquire() until the
    // SOS recorder releases the mic (App.tsx also disables the monitor once the SOS goes active).
    setTimeout(() => {
      if (this.enabled && this.state !== 'running') this.enqueue(() => this.doStart());
    }, 500);
  }

  private scheduleWatchdogRestart(): void {
    const now = Date.now();
    this.restartTimes = this.restartTimes.filter((t) => now - t < 60_000);
    if (this.restartTimes.length >= MAX_AUTO_RESTARTS_PER_MIN) {
      if (__DEV__) console.warn('[AudioMonitor] restart budget exhausted; waiting for foreground/manual restart');
      return;
    }
    this.restartTimes.push(now);
    setTimeout(() => this.restart({ recreateRecorder: this.restartTimes.length > 1 }), 600);
  }

  private tick(): void {
    const now = Date.now();
    const inWarmup = now - this.startedAt < METER_WARMUP_MS;

    let metering: number | undefined;
    let isRecording = false;
    try {
      const st = this.recorder?.getStatus();
      metering = st?.metering;
      isRecording = Boolean(st?.isRecording);
    } catch {
      /* transient read error: counts as no sample */
    }

    // Ignore invalid buffer init values (<= -159 silence floor / inactive session). Android reports ~0 while the
    // buffer initialises; after warm-up a value near 0 dBFS is a genuine clipping-loud sound.
    const valid =
      isRecording &&
      typeof metering === 'number' &&
      !Number.isNaN(metering) &&
      metering > -159 &&
      !(Platform.OS === 'android' && inWarmup && metering >= -0.1);

    if (!valid) {
      audioGate.reset();
      // Also covers a recorder that started but never delivered a first sample (state still 'starting').
      if (!inWarmup && now - this.lastValidSampleAt > STALL_MS && (this.state === 'running' || this.state === 'starting')) {
        if (__DEV__) console.warn('[AudioMonitor] no valid metering for 4s — restarting');
        this.setState('stalled');
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.scheduleWatchdogRestart();
      }
      return;
    }
    this.lastValidSampleAt = now;
    if (this.state !== 'running') this.setState('running');

    // dBFS (-60..0) -> approximate ambient SPL (0..100 dB); see audioGate.dbfsToSpl for the per-platform curve.
    const spl = dbfsToSpl(metering as number, Platform.OS === 'ios' ? 'ios' : 'android');
    // The UI shows the peak since the last push so a short burst is still visible at ~3 Hz.
    this.uiMaxDb = Math.max(this.uiMaxDb, spl);
    if (now - this.lastUiPush >= UI_PUSH_MS) {
      this.lastUiPush = now;
      useTelemetryStore.getState().setTelemetryData({ noiseDb: this.uiMaxDb });
      this.uiMaxDb = 0;
    }

    if (inWarmup) {
      audioGate.reset();
      return;
    }
    recordNoisePeak(spl);

    // Second layer behind setEnabled(): never trigger while disarmed.
    const app = useAppStore.getState();
    if (!app.protectionArmed) return;

    // High-Sensitivity (Disaster) lowers the audio trigger by 5 dB; always read live state.
    const thresh =
      useTelemetryStore.getState().noiseThresholdDb - (app.highSensitivity ? HIGH_SENSITIVITY_AUDIO_DB : 0);
    const em = useEmergencyStore.getState();

    const gate = audioGate.push(spl, now, thresh);
    if (!gate.triggered) return;

    if (em.isEmergencyActive || em.abortCountdownSec !== null) return;
    if (now < em.abortCooldownUntil) {
      if (__DEV__) {
        console.log(
          `[AudioMonitor] ${spl} dB trigger suppressed by abort cooldown (${Math.ceil(
            (em.abortCooldownUntil - now) / 1000
          )}s left)`
        );
      }
      return;
    }
    if (__DEV__) {
      const t0 = gate.recent?.[0]?.t ?? now;
      console.log(
        `[AudioMonitor] TRIGGER thr=${thresh} dB, last 5 s (t+ms:dB): ` +
          (gate.recent ?? []).map((r) => `${r.t - t0}:${r.db}`).join(' ')
      );
    }
    em.startAbortCountdown(`LOUD_AUDIO_${spl}DB`, 10);
  }
}

export const audioMonitor = new AudioMonitor();

/** React binding: re-renders when the monitor state changes. */
export function useAudioMonitorState(): AudioMonitorState {
  return useSyncExternalStore(audioMonitor.subscribe, audioMonitor.getState, audioMonitor.getState);
}
