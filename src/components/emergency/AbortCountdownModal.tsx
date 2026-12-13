import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, Modal, Vibration, AppState, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useAppStore } from '../../stores/useAppStore';
import { executeTier1Alert } from '../../services/tier1_internet';
import { audioSirenService } from '../../services/audioSiren';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../../theme/design';
import { tr } from '../../i18n/translations';

interface AbortCountdownModalProps {
  onDispatched: () => void;
}

export const AbortCountdownModal: React.FC<AbortCountdownModalProps> = ({ onDispatched }) => {
  const sec = useEmergencyStore((s) => s.abortCountdownSec);
  const reason = useEmergencyStore((s) => s.abortReason);
  const tickAbortCountdown = useEmergencyStore((s) => s.tickAbortCountdown);
  const cancelAbortCountdown = useEmergencyStore((s) => s.cancelAbortCountdown);
  const completeAbortCountdown = useEmergencyStore((s) => s.completeAbortCountdown);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  // Stealth-aware: a bright native Modal sits above the OLED blackout veil and would expose the alert.
  const t = getDesignTokens(theme, isStealthMode);

  const dispatchedRef = useRef(false);
  const lastVibratedRef = useRef<number | null>(null);
  const counting = sec !== null;

  // The countdown is derived from a wall-clock deadline, so it can't stall or drift when JS timers are
  // throttled (screen off / app backgrounded). Re-derive 4x per second and again the moment the app resumes.
  useEffect(() => {
    if (!counting) {
      dispatchedRef.current = false;
      lastVibratedRef.current = null;
      return;
    }
    const interval = setInterval(() => {
      tickAbortCountdown();
    }, 250);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tickAbortCountdown();
    });
    return () => {
      clearInterval(interval);
      appSub.remove();
    };
  }, [counting, tickAbortCountdown]);

  useEffect(() => {
    if (sec === null) return;
    if (sec === 0) {
      if (dispatchedRef.current) return;
      dispatchedRef.current = true;
      const triggerReason = reason ?? 'AUTO_COUNTDOWN';
      completeAbortCountdown();
      void executeTier1Alert(triggerReason);
      if (!isStealthMode) audioSirenService.scheduleSirenAfterAutoClip();
      onDispatched();
      return;
    }

    if (!isStealthMode && lastVibratedRef.current !== sec) {
      lastVibratedRef.current = sec;
      Vibration.vibrate(250);
    }
  }, [sec, reason, isStealthMode, completeAbortCountdown, onDispatched]);

  if (sec === null) return null;

  const isRouteDev = Boolean(reason && reason.includes('ROUTE'));

  return (
    <Modal visible animationType="fade" transparent statusBarTranslucent>
      <View style={[styles.backdrop, { backgroundColor: t.bg }]}>
        <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={[styles.iconCircle, { backgroundColor: t.crimsonSoft }]}>
            <MaterialCommunityIcons name="alert-outline" size={32} color={t.crimson} />
          </View>
          <Text style={[styles.title, { color: t.textPrimary }]}>
            {isRouteDev ? 'Route Deviation — Are You Safe?' : tr(language, 'impactDetected')}
          </Text>
          {reason ? (
            <View style={[styles.reasonPill, { backgroundColor: t.cardInner }]}>
              <Text style={[styles.reasonText, tabular, { color: t.textSecondary }]}>
                {reason.replace(/_/g, ' ')}
              </Text>
            </View>
          ) : null}
          <Text style={[styles.sub, { color: t.textSecondary }]}>
            {isRouteDev
              ? 'You drifted off your planned route. Tap Abort if you are safe, or SOS will dispatch automatically.'
              : 'Auto-capturing location and telemetry. Emergency alert dispatches in:'}
          </Text>

          <Text style={[styles.digits, tabular, { color: t.textPrimary }]}>{sec}</Text>

          <Pressable
            onPress={() => cancelAbortCountdown()}
            style={({ pressed }) => [
              styles.abortBtn,
              { backgroundColor: t.primaryBg },
              pressed && { opacity: 0.85 },
            ]}
          >
            <MaterialCommunityIcons name="close-circle-outline" size={20} color={t.primaryText} />
            <Text style={[styles.abortText, { color: t.primaryText }]}>
              {isRouteDev ? 'I Am Safe — Abort' : tr(language, 'abortAlert')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 28,
    padding: 28,
    alignItems: 'center',
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  title: { fontSize: 22, fontWeight: '700', textAlign: 'center', letterSpacing: -0.3 },
  reasonPill: { marginTop: 8, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  reasonText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  sub: { fontSize: 13, textAlign: 'center', lineHeight: 20, marginTop: 10 },
  digits: { fontSize: 72, fontWeight: '800', marginVertical: 20, letterSpacing: -2 },
  abortBtn: {
    width: '100%',
    minHeight: MIN_TOUCH + 6,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  abortText: { fontSize: 15, fontWeight: '700' },
});
