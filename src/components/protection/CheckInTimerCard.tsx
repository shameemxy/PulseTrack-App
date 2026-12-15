import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, Switch, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CollapsibleCard } from './CollapsibleCard';
import { useAppStore, CHECK_IN_WINDOW_MS } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { getDesignTokens, ON_FILL, tabular, MIN_TOUCH, LAYOUT } from '../../theme/design';
import { tr } from '../../i18n/translations';

/**
 * Opt-in 5-minute check-in. Display + controls only: the deadline lives in useAppStore and the expiry is enforced
 * by the app-level ticker in App.tsx, so the timer keeps running when this screen is not open. Default OFF.
 */
export const CheckInTimerCard: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const enabled = useAppStore((s) => s.checkInTimerEnabled);
  const deadlineAt = useAppStore((s) => s.checkInDeadlineAt);
  const pausedRemainingMs = useAppStore((s) => s.checkInPausedRemainingMs);
  const setEnabled = useAppStore((s) => s.setCheckInTimerEnabled);
  const markSafe = useAppStore((s) => s.checkInMarkSafe);
  const togglePause = useAppStore((s) => s.checkInTogglePause);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const t = getDesignTokens(theme, isStealthMode);

  const paused = pausedRemainingMs !== null;
  const [now, setNow] = useState(Date.now());

  // Re-render once a second for the display only.
  useEffect(() => {
    if (!enabled || paused) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [enabled, paused]);

  const remainingMs = paused
    ? pausedRemainingMs
    : deadlineAt !== null
    ? Math.max(0, deadlineAt - now)
    : CHECK_IN_WINDOW_MS;
  const timeLeft = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(timeLeft / 60);
  const secs = String(timeLeft % 60).padStart(2, '0');

  return (
    <CollapsibleCard
      title="Check-in Timer"
      subtitle={
        enabled ? (paused ? tr(language, 'paused') : tr(language, 'monitoring')) : 'Off · confirm safety every 5 min'
      }
      icon="timer-outline"
      tone="amber"
      embedded={embedded}
      open={enabled}
      right={
        <Switch
          value={enabled}
          onValueChange={setEnabled}
          trackColor={{ false: t.switchOff, true: t.switchOn }}
          thumbColor={ON_FILL}
          accessibilityLabel="Check-in Timer"
        />
      }
    >
      {/* Body renders only while enabled (CollapsibleCard open={enabled}). */}
      <View style={styles.center}>
        <Text style={[styles.digits, tabular, { color: t.textPrimary, opacity: paused ? 0.35 : 1 }]}>
          {mins}:{secs}
        </Text>
        <Text style={[styles.label, { color: t.textMuted }]}>{tr(language, 'autoDeploy').toUpperCase()}</Text>
        <View style={styles.btns}>
          <Pressable onPress={markSafe} style={[styles.btn, { backgroundColor: t.cardInner }]}>
            <MaterialCommunityIcons name="check-circle-outline" size={16} color={t.textPrimary} />
            <Text style={[styles.btnText, { color: t.textPrimary }]}>{tr(language, 'markSafe')}</Text>
          </Pressable>
          <Pressable
            onPress={togglePause}
            style={[styles.btn, { backgroundColor: paused ? t.primaryBg : t.cardInner }]}
          >
            <MaterialCommunityIcons
              name={paused ? 'play-outline' : 'pause'}
              size={16}
              color={paused ? t.primaryText : t.textPrimary}
            />
            <Text style={[styles.btnText, { color: paused ? t.primaryText : t.textPrimary }]}>
              {paused ? tr(language, 'resume') : tr(language, 'pause')}
            </Text>
          </Pressable>
        </View>
      </View>
    </CollapsibleCard>
  );
};

const styles = StyleSheet.create({
  center: { alignItems: 'center' },
  digits: { fontSize: 40, fontWeight: '600', letterSpacing: -1.5 },
  label: { fontSize: 11, fontWeight: '500', letterSpacing: 0.6, marginTop: 2, marginBottom: 12 },
  btns: { flexDirection: 'row', gap: 10, width: '100%' },
  btn: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: LAYOUT.compactRadius,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  btnText: { fontSize: 14, fontWeight: '600' },
});
