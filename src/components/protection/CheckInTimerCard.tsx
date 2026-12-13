import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, Switch, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CollapsibleCard } from './CollapsibleCard';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { getDesignTokens, tabular } from '../../theme/design';
import { tr } from '../../i18n/translations';

const CHECK_IN_SECONDS = 300;

/** Opt-in 5-minute check-in. If it expires, the standard SOS abort countdown starts. Default OFF. */
export const CheckInTimerCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const enabled = useAppStore((s) => s.checkInTimerEnabled);
  const setEnabled = useAppStore((s) => s.setCheckInTimerEnabled);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const startAbortCountdown = useEmergencyStore((s) => s.startAbortCountdown);
  const t = getDesignTokens(theme, isStealthMode);

  const [timeLeft, setTimeLeft] = useState(CHECK_IN_SECONDS);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || !enabled) return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          startAbortCountdown('AUTO_DEPLOY_TIMEOUT', 10);
          return CHECK_IN_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [paused, enabled, startAbortCountdown]);

  const mins = Math.floor(timeLeft / 60);
  const secs = String(timeLeft % 60).padStart(2, '0');

  return (
    <CollapsibleCard
      title="Check-in Timer"
      subtitle={enabled ? (paused ? tr(language, 'paused') : tr(language, 'monitoring')) : 'Off'}
      icon="timer-outline"
      right={
        <Switch
          value={enabled}
          onValueChange={(v) => {
            setTimeLeft(CHECK_IN_SECONDS);
            setPaused(false);
            setEnabled(v);
          }}
          trackColor={{ false: t.switchOff, true: t.switchOn }}
          thumbColor="#FFFFFF"
        />
      }
    >
      {!enabled ? (
        <Text style={[styles.note, { color: t.textSecondary }]}>
          Turn on to be asked to confirm you are safe every 5 minutes; if you don't respond, an SOS
          countdown starts.
        </Text>
      ) : (
        <View style={styles.center}>
          <Text style={[styles.digits, tabular, { color: t.textPrimary, opacity: paused ? 0.35 : 1 }]}>
            {mins}:{secs}
          </Text>
          <Text style={[styles.label, { color: t.textMuted }]}>{tr(language, 'autoDeploy').toUpperCase()}</Text>
          <View style={styles.btns}>
            <Pressable onPress={() => setTimeLeft(CHECK_IN_SECONDS)} style={[styles.btn, { backgroundColor: t.cardInner }]}>
              <MaterialCommunityIcons name="check-circle-outline" size={16} color={t.textPrimary} />
              <Text style={[styles.btnText, { color: t.textPrimary }]}>{tr(language, 'markSafe')}</Text>
            </Pressable>
            <Pressable
              onPress={() => setPaused((p) => !p)}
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
      )}
    </CollapsibleCard>
  );
};

const styles = StyleSheet.create({
  note: { fontSize: 12, lineHeight: 17 },
  center: { alignItems: 'center' },
  digits: { fontSize: 48, fontWeight: '700', letterSpacing: -2 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 1, marginTop: 2, marginBottom: 14 },
  btns: { flexDirection: 'row', gap: 10, width: '100%' },
  btn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  btnText: { fontSize: 14, fontWeight: '600' },
});
