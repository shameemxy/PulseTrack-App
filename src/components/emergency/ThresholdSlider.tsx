import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { palette, MIN_TOUCH, tabular } from '../../theme/emergency';

export const ThresholdSlider: React.FC = () => {
  const impactThresholdG = useTelemetryStore((s) => s.impactThresholdG);
  const noiseThresholdDb = useTelemetryStore((s) => s.noiseThresholdDb);
  const currentImpactG = useTelemetryStore((s) => s.currentImpactG);
  const currentNoiseDb = useTelemetryStore((s) => s.currentNoiseDb);
  const isThresholdLocked = useTelemetryStore((s) => s.isThresholdLocked);
  const setImpactThreshold = useTelemetryStore((s) => s.setImpactThreshold);
  const setNoiseThreshold = useTelemetryStore((s) => s.setNoiseThreshold);
  const toggleThresholdLock = useTelemetryStore((s) => s.toggleThresholdLock);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <MaterialCommunityIcons name="tune-variant" size={18} color={palette.textSecondary} />
          <Text style={styles.title}>Sensor Trigger Thresholds</Text>
        </View>
        <Pressable
          onPress={toggleThresholdLock}
          accessibilityRole="button"
          accessibilityLabel={isThresholdLocked ? 'Unlock thresholds' : 'Lock thresholds'}
          style={({ pressed }) => [
            styles.lockPill,
            {
              borderColor: isThresholdLocked ? palette.crimson : palette.emerald,
              backgroundColor: isThresholdLocked ? palette.crimsonSoft : palette.emeraldSoft,
            },
            pressed && { opacity: 0.75 },
          ]}
        >
          <MaterialCommunityIcons
            name={isThresholdLocked ? 'lock-outline' : 'lock-open-outline'}
            size={14}
            color={isThresholdLocked ? palette.crimson : palette.emerald}
          />
          <Text
            style={[
              styles.lockText,
              { color: isThresholdLocked ? palette.crimson : palette.emerald },
            ]}
          >
            {isThresholdLocked ? 'LOCKED' : 'UNLOCKED'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.divider} />

      <View style={styles.row}>
        <View style={styles.rowLeft}>
          <Text style={styles.rowLabel}>Structural Impact</Text>
          <Text style={[styles.rowSub, tabular]}>Live: {currentImpactG.toFixed(2)} G</Text>
        </View>
        <View style={styles.stepper}>
          <Pressable
            disabled={isThresholdLocked}
            onPress={() => setImpactThreshold(Math.max(1.5, impactThresholdG - 0.5))}
            style={[styles.stepBtn, isThresholdLocked && styles.disabled]}
          >
            <MaterialCommunityIcons name="minus" size={18} color={palette.textPrimary} />
          </Pressable>
          <Text style={[styles.valueText, tabular, { color: palette.amber }]}>
            {impactThresholdG.toFixed(1)} G
          </Text>
          <Pressable
            disabled={isThresholdLocked}
            onPress={() => setImpactThreshold(Math.min(8.0, impactThresholdG + 0.5))}
            style={[styles.stepBtn, isThresholdLocked && styles.disabled]}
          >
            <MaterialCommunityIcons name="plus" size={18} color={palette.textPrimary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.divider} />

      <View style={styles.row}>
        <View style={styles.rowLeft}>
          <Text style={styles.rowLabel}>Collapse Acoustic</Text>
          <Text style={[styles.rowSub, tabular]}>
            Live: {currentNoiseDb !== null ? `${currentNoiseDb} dB` : 'Mic standby'}
          </Text>
        </View>
        <View style={styles.stepper}>
          <Pressable
            disabled={isThresholdLocked}
            onPress={() => setNoiseThreshold(Math.max(60, noiseThresholdDb - 5))}
            style={[styles.stepBtn, isThresholdLocked && styles.disabled]}
          >
            <MaterialCommunityIcons name="minus" size={18} color={palette.textPrimary} />
          </Pressable>
          <Text style={[styles.valueText, tabular, { color: palette.cyan }]}>
            {noiseThresholdDb} dB
          </Text>
          <Pressable
            disabled={isThresholdLocked}
            onPress={() => setNoiseThreshold(Math.min(120, noiseThresholdDb + 5))}
            style={[styles.stepBtn, isThresholdLocked && styles.disabled]}
          >
            <MaterialCommunityIcons name="plus" size={18} color={palette.textPrimary} />
          </Pressable>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: palette.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.hairlineStrong,
    padding: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  title: {
    color: palette.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  lockText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: palette.hairline,
    marginVertical: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowLeft: { flex: 1 },
  rowLabel: { color: palette.textPrimary, fontSize: 14, fontWeight: '600' },
  rowSub: { color: palette.textMuted, fontSize: 12, marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: {
    width: MIN_TOUCH - 10,
    height: MIN_TOUCH - 10,
    borderRadius: 10,
    backgroundColor: palette.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.hairlineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.35 },
  valueText: { fontSize: 14, fontWeight: '700', minWidth: 50, textAlign: 'center' },
});
