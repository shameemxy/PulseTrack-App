import React, { useEffect } from 'react';
import { View, Text, Pressable, Platform, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  useAudioRecorder,
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
} from 'expo-audio';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { micArbiter, type MicLease } from '../../services/micArbiter';
import { recordNoisePeak } from '../../services/peakTracker';
import { getDesignTokens, cardShadow, tabular } from '../../theme/design';
import { tr } from '../../i18n/translations';

interface TelemetryStripProps {
  showThresholds?: boolean;
  enableAudioMeter?: boolean;
}

const METER_WARMUP_MS = 2500;
/** Trigger when at least HITS_REQUIRED of the last WINDOW_SIZE samples are at/above the threshold. */
const WINDOW_SIZE = 3;
const HITS_REQUIRED = 2;
/** A single sample at/above this level triggers immediately (genuine loud shout / impact sound). */
const IMMEDIATE_TRIGGER_DB = 92;
const HIGH_SENSITIVITY_AUDIO_DB = 5;

export const TelemetryStrip: React.FC<TelemetryStripProps> = ({
  showThresholds = true,
  enableAudioMeter = true,
}) => {
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const isEmergencyActive = useEmergencyStore((s) => s.isEmergencyActive);

  const motionMs2 = useTelemetryStore((s) => s.currentMotionMs2);
  const noiseDb = useTelemetryStore((s) => s.currentNoiseDb);
  const motionHistory = useTelemetryStore((s) => s.motionHistory);
  const audioHistory = useTelemetryStore((s) => s.audioHistory);
  const impactThresholdMs2 = useTelemetryStore((s) => s.impactThresholdMs2);
  const noiseThresholdDb = useTelemetryStore((s) => s.noiseThresholdDb);
  const isThresholdLocked = useTelemetryStore((s) => s.isThresholdLocked);
  const setImpactThresholdMs2 = useTelemetryStore((s) => s.setImpactThresholdMs2);
  const setNoiseThreshold = useTelemetryStore((s) => s.setNoiseThreshold);
  const toggleThresholdLock = useTelemetryStore((s) => s.toggleThresholdLock);
  const setTelemetryData = useTelemetryStore((s) => s.setTelemetryData);

  const t = getDesignTokens(theme, isStealthMode);

  const meterRecorder = useAudioRecorder({
    ...RecordingPresets.LOW_QUALITY,
    isMeteringEnabled: true,
  } as Parameters<typeof useAudioRecorder>[0]);

  useEffect(() => {
    if (!enableAudioMeter || isEmergencyActive) return;
    let active = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    let lease: MicLease | null = null;
    const startedAt = Date.now();
    let recentSamples: number[] = [];

    // Idempotent: also invoked by the arbiter when an SOS recording preempts the meter.
    const stopMeter = async () => {
      active = false;
      if (timer) clearInterval(timer);
      timer = null;
      try {
        await meterRecorder.stop();
      } catch {
        /* not recording / already stopped */
      }
      lease?.release();
      lease = null;
    };

    const startMeter = async () => {
      try {
        let perm = await AudioModule.getRecordingPermissionsAsync();
        if (!perm.granted) {
          perm = await AudioModule.requestRecordingPermissionsAsync();
        }
        if (!perm.granted || !active) return;

        lease = await micArbiter.acquire('meter', stopMeter);
        if (!active) {
          lease.release();
          lease = null;
          return;
        }

        // Required on iOS AVAudioSession before preparing/recording
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });

        await meterRecorder.prepareToRecordAsync();
        meterRecorder.record();

        timer = setInterval(() => {
          if (!active) return;
          try {
            const st = (
              meterRecorder as unknown as {
                getStatus?: () => { metering?: number; isRecording?: boolean };
              }
            ).getStatus?.();

            if (!st?.isRecording || typeof st.metering !== 'number') return;

            const inWarmup = Date.now() - startedAt < METER_WARMUP_MS;

            // Ignore invalid buffer init values (<= -159 silence floor). Android reports ~0 while the
            // buffer initialises; after warm-up a value near 0 dBFS is a genuine clipping-loud sound,
            // so it must count as maximum level instead of being discarded.
            if (
              Number.isNaN(st.metering) ||
              st.metering <= -159 ||
              (Platform.OS === 'android' && inWarmup && st.metering >= -0.1)
            ) {
              recentSamples = [];
              return;
            }

            // dBFS (-60..0) -> approximate ambient SPL (0..100 dB). Exponents keep normal speech well
            // below 60 dB while a shout/clap (~-7 to -6 dBFS) reaches the 85 dB trigger. Android reports
            // peak amplitude (hotter than iOS average power), hence the steeper curve.
            const clamped = Math.max(-60, Math.min(0, st.metering));
            const normalized = (clamped + 60) / 60;
            const exponent = Platform.OS === 'ios' ? 1.3 : 1.6;
            const spl = Math.round(Math.pow(normalized, exponent) * 100);
            setTelemetryData({ noiseDb: spl });

            if (inWarmup) {
              recentSamples = [];
              return;
            }
            recordNoisePeak(spl);

            // High-Sensitivity (Disaster) lowers the audio trigger by 5 dB; read live, not from a stale closure.
            const thresh =
              useTelemetryStore.getState().noiseThresholdDb -
              (useAppStore.getState().highSensitivity ? HIGH_SENSITIVITY_AUDIO_DB : 0);
            const em = useEmergencyStore.getState();

            recentSamples = [...recentSamples.slice(-(WINDOW_SIZE - 1)), spl];
            const hits = recentSamples.filter((v) => v >= thresh).length;
            const shouldTrigger =
              spl >= Math.max(thresh, IMMEDIATE_TRIGGER_DB) || hits >= HITS_REQUIRED;

            if (shouldTrigger && !em.isEmergencyActive && em.abortCountdownSec === null) {
              if (Date.now() < em.abortCooldownUntil) {
                if (__DEV__) {
                  console.log(
                    `[AudioMeter] ${spl} dB trigger suppressed by abort cooldown (${Math.ceil(
                      (em.abortCooldownUntil - Date.now()) / 1000
                    )}s left)`
                  );
                }
                return;
              }
              recentSamples = [];
              em.startAbortCountdown(`LOUD_AUDIO_${spl}DB`, 10);
            }
          } catch {
            /* ignore transient metering read error */
          }
        }, 350);
      } catch (err) {
        console.warn('[AudioMeter] Failed to start:', err);
        lease?.release();
        lease = null;
      }
    };

    void startMeter();

    return () => {
      void stopMeter();
    };
  }, [enableAudioMeter, isEmergencyActive, meterRecorder, setTelemetryData]);

  return (
    <View style={styles.wrap}>
      <View style={styles.grid}>
        <View style={[styles.metricCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.metricHead}>
            <MaterialCommunityIcons name="pulse" size={14} color={t.textMuted} />
            <Text style={[styles.metricLabel, { color: t.textMuted }]}>
              {tr(language, 'motionPeak').toUpperCase()}
            </Text>
          </View>
          <View style={styles.valueRow}>
            <Text style={[styles.metricVal, tabular, { color: t.textPrimary }]}>
              {motionMs2.toFixed(1)}
            </Text>
            <Text style={[styles.metricUnit, { color: t.textMuted }]}>m/s²</Text>
          </View>
          <View style={styles.sparkRow}>
            {motionHistory.map((v, i) => (
              <View
                key={i}
                style={[
                  styles.sparkBar,
                  {
                    height: Math.max(3, Math.round((v / 100) * 28)),
                    backgroundColor: t.blue,
                  },
                ]}
              />
            ))}
          </View>
        </View>

        <View style={[styles.metricCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.metricHead}>
            <MaterialCommunityIcons name="microphone-outline" size={14} color={t.textMuted} />
            <Text style={[styles.metricLabel, { color: t.textMuted }]}>
              {tr(language, 'audioPeak').toUpperCase()}
            </Text>
          </View>
          <View style={styles.valueRow}>
            <Text style={[styles.metricVal, tabular, { color: t.textPrimary }]}>
              {noiseDb}
            </Text>
            <Text style={[styles.metricUnit, { color: t.textMuted }]}>dB</Text>
          </View>
          <View style={styles.sparkRow}>
            {audioHistory.map((v, i) => (
              <View
                key={i}
                style={[
                  styles.sparkBar,
                  {
                    height: Math.max(3, Math.round((v / 100) * 28)),
                    backgroundColor: t.crimson,
                  },
                ]}
              />
            ))}
          </View>
        </View>
      </View>

      {showThresholds ? (
        <View style={[styles.threshCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.threshHeader}>
            <View style={styles.metricHead}>
              <MaterialCommunityIcons name="tune-variant" size={16} color={t.textPrimary} />
              <Text style={[styles.threshTitle, { color: t.textPrimary }]}>
                {tr(language, 'thresholdSettings')}
              </Text>
            </View>
            <Pressable
              onPress={toggleThresholdLock}
              style={[
                styles.lockPill,
                { backgroundColor: isThresholdLocked ? t.amberSoft : t.crimsonSoft },
              ]}
            >
              <MaterialCommunityIcons
                name={isThresholdLocked ? 'lock-outline' : 'lock-open-outline'}
                size={12}
                color={isThresholdLocked ? t.amber : t.crimson}
              />
              <Text
                style={[
                  styles.lockText,
                  { color: isThresholdLocked ? t.amber : t.crimson },
                ]}
              >
                {(isThresholdLocked ? tr(language, 'locked') : tr(language, 'unlocked')).toUpperCase()}
              </Text>
            </Pressable>
          </View>

          <View style={[styles.threshBody, isThresholdLocked && { opacity: 0.4 }]}>
            <View style={styles.threshRow}>
              <Text style={[styles.threshLabel, { color: t.textMuted }]}>
                {tr(language, 'motionTrigger').toUpperCase()}
              </Text>
              <View style={[styles.stepper, { backgroundColor: t.cardInner }]}>
                <Pressable
                  disabled={isThresholdLocked}
                  onPress={() => setImpactThresholdMs2(impactThresholdMs2 - 1)}
                  style={styles.stepBtn}
                >
                  <MaterialCommunityIcons name="minus" size={15} color={t.textSecondary} />
                </Pressable>
                <Text style={[styles.stepVal, tabular, { color: t.textPrimary }]}>
                  {impactThresholdMs2}
                </Text>
                <Pressable
                  disabled={isThresholdLocked}
                  onPress={() => setImpactThresholdMs2(impactThresholdMs2 + 1)}
                  style={styles.stepBtn}
                >
                  <MaterialCommunityIcons name="plus" size={15} color={t.textSecondary} />
                </Pressable>
              </View>
            </View>

            <View style={styles.threshRow}>
              <Text style={[styles.threshLabel, { color: t.textMuted }]}>
                {tr(language, 'audioTrigger').toUpperCase()}
              </Text>
              <View style={[styles.stepper, { backgroundColor: t.cardInner }]}>
                <Pressable
                  disabled={isThresholdLocked}
                  onPress={() => setNoiseThreshold(noiseThresholdDb - 5)}
                  style={styles.stepBtn}
                >
                  <MaterialCommunityIcons name="minus" size={15} color={t.textSecondary} />
                </Pressable>
                <Text style={[styles.stepVal, tabular, { color: t.textPrimary }]}>
                  {noiseThresholdDb}
                </Text>
                <Pressable
                  disabled={isThresholdLocked}
                  onPress={() => setNoiseThreshold(noiseThresholdDb + 5)}
                  style={styles.stepBtn}
                >
                  <MaterialCommunityIcons name="plus" size={15} color={t.textSecondary} />
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  grid: { flexDirection: 'row', gap: 12 },
  metricCard: {
    flex: 1,
    borderRadius: 24,
    padding: 16,
  },
  metricHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metricLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4, marginTop: 10 },
  metricVal: { fontSize: 30, fontWeight: '700', letterSpacing: -1 },
  metricUnit: { fontSize: 12, fontWeight: '500' },
  sparkRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 30,
    marginTop: 14,
    gap: 2,
  },
  sparkBar: {
    flex: 1,
    borderRadius: 2,
  },
  threshCard: {
    borderRadius: 24,
    padding: 18,
    gap: 16,
  },
  threshHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  threshTitle: { fontSize: 15, fontWeight: '600' },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  lockText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  threshBody: { gap: 14 },
  threshRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  threshLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    padding: 4,
    gap: 6,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepVal: { minWidth: 32, textAlign: 'center', fontSize: 15, fontWeight: '600' },
});
