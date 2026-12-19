import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CollapsibleCard } from './CollapsibleCard';
import { useTelemetryStore, ROUTE_DEVIATION_MIN_M, ROUTE_DEVIATION_MAX_M } from '../../stores/useTelemetryStore';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { getDesignTokens, tabular, MIN_TOUCH } from '../../theme/design';
import { tr } from '../../i18n/translations';

/** Fine steps for the short limits used in field tests (20-100 m), 50 m steps above. */
const routeStep = (m: number): number => (m < 50 ? 5 : m < 100 ? 10 : 50);

const STEP_BTN = 34;
const STEP_HIT = (MIN_TOUCH - STEP_BTN) / 2;

/** Motion / audio trigger thresholds, collapsed by default and LOCKED until the user unlocks them. */
export const SensorThresholdsCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const impactThresholdMs2 = useTelemetryStore((s) => s.impactThresholdMs2);
  const noiseThresholdDb = useTelemetryStore((s) => s.noiseThresholdDb);
  const routeDeviationM = useTelemetryStore((s) => s.routeDeviationM);
  const isThresholdLocked = useTelemetryStore((s) => s.isThresholdLocked);
  const setImpactThresholdMs2 = useTelemetryStore((s) => s.setImpactThresholdMs2);
  const setNoiseThreshold = useTelemetryStore((s) => s.setNoiseThreshold);
  const setRouteDeviationM = useTelemetryStore((s) => s.setRouteDeviationM);
  const toggleThresholdLock = useTelemetryStore((s) => s.toggleThresholdLock);
  const t = getDesignTokens(theme, isStealthMode);

  const lockFg = isThresholdLocked ? t.amber : t.crimson;
  const lockBg = isThresholdLocked ? t.amberSoft : t.crimsonSoft;

  const stepper = (label: string, value: number, unit: string, onMinus: () => void, onPlus: () => void) => (
    <View style={styles.row}>
      <Text style={[styles.label, { color: t.textMuted }]} numberOfLines={1}>
        {label}
      </Text>
      <View style={[styles.stepper, { backgroundColor: t.cardInner }]}>
        <Pressable
          disabled={isThresholdLocked}
          onPress={onMinus}
          hitSlop={STEP_HIT}
          accessibilityLabel={`Decrease ${label}`}
          style={styles.stepBtn}
        >
          <MaterialCommunityIcons name="minus" size={15} color={t.textSecondary} />
        </Pressable>
        <Text style={[styles.stepVal, tabular, { color: t.textPrimary }]}>
          {value}
          <Text style={[styles.stepUnit, { color: t.textMuted }]}> {unit}</Text>
        </Text>
        <Pressable
          disabled={isThresholdLocked}
          onPress={onPlus}
          hitSlop={STEP_HIT}
          accessibilityLabel={`Increase ${label}`}
          style={styles.stepBtn}
        >
          <MaterialCommunityIcons name="plus" size={15} color={t.textSecondary} />
        </Pressable>
      </View>
    </View>
  );

  return (
    <CollapsibleCard
      title={tr(language, 'thresholdSettings')}
      subtitle={`Motion ${impactThresholdMs2} m/s² · Audio ${noiseThresholdDb} dB · Route ${routeDeviationM} m`}
      icon="tune-variant"
      right={
        <Pressable
          onPress={toggleThresholdLock}
          hitSlop={10}
          accessibilityRole="switch"
          accessibilityState={{ checked: isThresholdLocked }}
          accessibilityLabel="Lock sensor thresholds"
          style={[styles.lockPill, { backgroundColor: lockBg }]}
        >
          <MaterialCommunityIcons name={isThresholdLocked ? 'lock-outline' : 'lock-open-outline'} size={12} color={lockFg} />
          <Text style={[styles.lockText, { color: lockFg }]}>
            {(isThresholdLocked ? tr(language, 'locked') : tr(language, 'unlocked')).toUpperCase()}
          </Text>
        </Pressable>
      }
    >
      <View style={[styles.body, isThresholdLocked && styles.dim]}>
        {stepper(
          tr(language, 'motionTrigger').toUpperCase(),
          impactThresholdMs2,
          'm/s²',
          () => setImpactThresholdMs2(impactThresholdMs2 - 1),
          () => setImpactThresholdMs2(impactThresholdMs2 + 1)
        )}
        {stepper(
          tr(language, 'audioTrigger').toUpperCase(),
          noiseThresholdDb,
          'dB',
          () => setNoiseThreshold(noiseThresholdDb - 5),
          () => setNoiseThreshold(noiseThresholdDb + 5)
        )}
        {stepper(
          tr(language, 'routeTrigger').toUpperCase(),
          routeDeviationM,
          'm',
          () => setRouteDeviationM(Math.max(ROUTE_DEVIATION_MIN_M, routeDeviationM - routeStep(routeDeviationM - 1))),
          () => setRouteDeviationM(Math.min(ROUTE_DEVIATION_MAX_M, routeDeviationM + routeStep(routeDeviationM)))
        )}
      </View>
    </CollapsibleCard>
  );
};

const styles = StyleSheet.create({
  body: { gap: 12 },
  dim: { opacity: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { flex: 1, fontSize: 11, fontWeight: '500', letterSpacing: 0.6 },
  lockPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  lockText: { fontSize: 10, fontWeight: '500', letterSpacing: 0.6 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: 999, padding: 3, gap: 4 },
  stepBtn: { width: STEP_BTN, height: STEP_BTN, borderRadius: STEP_BTN / 2, alignItems: 'center', justifyContent: 'center' },
  stepVal: { minWidth: 64, textAlign: 'center', fontSize: 15, fontWeight: '600' },
  stepUnit: { fontSize: 11, fontWeight: '500' },
});
