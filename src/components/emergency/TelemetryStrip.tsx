import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { audioMonitor, useAudioMonitorState } from '../../services/audioMonitor';
import { getDesignTokens, tabular, MIN_TOUCH, TYPE } from '../../theme/design';
import { tr } from '../../i18n/translations';

const SPARK_H = 18;

/**
 * Display-only live telemetry, rendered inline inside the Protection hero card (2 columns: MOTION PEAK, AUDIO PEAK).
 * The sensors themselves run app-wide (telemetryService for motion, audioMonitor for the microphone), so the
 * triggers keep working on every screen. Threshold steppers live in SensorThresholdsCard.
 */
export const TelemetryStrip: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const protectionArmed = useAppStore((s) => s.protectionArmed);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const isEmergencyActive = useEmergencyStore((s) => s.isEmergencyActive);
  const isSirenRinging = useEmergencyStore((s) => s.isSirenRinging);
  const micState = useAudioMonitorState();

  const motionMs2 = useTelemetryStore((s) => s.currentMotionMs2);
  const noiseDb = useTelemetryStore((s) => s.currentNoiseDb);
  const motionHistory = useTelemetryStore((s) => s.motionHistory);
  const audioHistory = useTelemetryStore((s) => s.audioHistory);

  const t = getDesignTokens(theme, isStealthMode);

  // Honest mic status: only "running" means the AUDIO value is live.
  const micNote: { text: string; tappable: boolean } | null = !protectionArmed
    ? { text: 'PAUSED', tappable: false }
    : isEmergencyActive
    ? { text: 'SOS RECORDING', tappable: false }
    : isSirenRinging
    ? { text: 'SIREN ON', tappable: false }
    : micState === 'denied'
    ? { text: 'MIC PERMISSION OFF', tappable: false }
    : micState === 'stalled'
    ? { text: 'MIC STALLED · TAP TO RESTART', tappable: true }
    : micState === 'starting'
    ? { text: 'STARTING…', tappable: false }
    : micState === 'off'
    ? { text: 'MIC OFF', tappable: false }
    : null;
  const audioLive = micNote === null;

  // bff5315 sparkline colours: Apple blue for MOTION PEAK, Apple red for AUDIO PEAK, in light and dark.
  const spark = (history: number[], color: string) => (
    <View style={styles.sparkRow}>
      {history.map((v, i) => (
        <View
          key={i}
          style={[styles.sparkBar, { height: Math.max(3, Math.round((v / 100) * SPARK_H)), backgroundColor: color }]}
        />
      ))}
    </View>
  );

  return (
    <View style={styles.grid}>
      <View style={[styles.metric, { backgroundColor: t.cardInner }]}>
        <View style={styles.head}>
          <MaterialCommunityIcons name="pulse" size={13} color={t.textMuted} />
          <Text style={[styles.label, { color: t.textMuted }]} numberOfLines={1}>
            {tr(language, 'motionPeak').toUpperCase()}
          </Text>
        </View>
        <View style={styles.valueRow}>
          <Text
            style={[styles.value, tabular, { color: protectionArmed ? t.textPrimary : t.textMuted }]}
            numberOfLines={1}
          >
            {protectionArmed ? motionMs2.toFixed(1) : '--'}
          </Text>
          <Text style={[styles.unit, { color: t.textMuted }]}>m/s²</Text>
        </View>
        {protectionArmed ? (
          spark(motionHistory, t.blue)
        ) : (
          <Text style={[styles.note, { color: t.textMuted }]} numberOfLines={1}>
            PAUSED
          </Text>
        )}
      </View>

      <View style={[styles.metric, { backgroundColor: t.cardInner }]}>
        <View style={styles.head}>
          <MaterialCommunityIcons name="microphone-outline" size={13} color={t.textMuted} />
          <Text style={[styles.label, { color: t.textMuted }]} numberOfLines={1}>
            {tr(language, 'audioPeak').toUpperCase()}
          </Text>
        </View>
        <View style={styles.valueRow}>
          <Text style={[styles.value, tabular, { color: audioLive ? t.textPrimary : t.textMuted }]} numberOfLines={1}>
            {audioLive ? noiseDb : '--'}
          </Text>
          <Text style={[styles.unit, { color: t.textMuted }]}>dB</Text>
        </View>
        {micNote ? (
          <Pressable
            disabled={!micNote.tappable}
            onPress={() => audioMonitor.manualRestart()}
            accessibilityRole={micNote.tappable ? 'button' : undefined}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
            style={[styles.noteHit, micNote.tappable && [styles.chip, { backgroundColor: t.crimsonSoft }]]}
          >
            {/* 2 lines max so "MIC STALLED · TAP TO RESTART" never clips in a 375 px half-width column. */}
            {/* Passive notes are muted; only the actionable "MIC STALLED" chip uses Apple red. */}
            <Text style={[styles.note, { color: micNote.tappable ? t.crimson : t.textMuted }]} numberOfLines={2}>
              {micNote.text}
            </Text>
          </Pressable>
        ) : (
          spark(audioHistory, t.crimson)
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', gap: 10 },
  metric: { flex: 1, minWidth: 0, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { ...TYPE.micro, flexShrink: 1 },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4, marginTop: 6 },
  value: { fontSize: 26, fontWeight: '600', letterSpacing: -0.8 },
  unit: { fontSize: 12, fontWeight: '500' },
  sparkRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: SPARK_H,
    marginTop: 8,
    gap: 2,
  },
  sparkBar: { flex: 1, borderRadius: 2 },
  noteHit: { minHeight: SPARK_H, marginTop: 8, justifyContent: 'center', minWidth: MIN_TOUCH },
  chip: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  note: { fontSize: 10, lineHeight: 13, fontWeight: '500', letterSpacing: 0.6 },
});
