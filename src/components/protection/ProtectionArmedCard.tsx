import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, Modal, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { getDesignTokens, SCRIM, cardShadow, tabular, MIN_TOUCH, LAYOUT, TYPE } from '../../theme/design';
import { TelemetryStrip } from '../emergency/TelemetryStrip';
import { ProtectionHealthCard } from '../common/ProtectionHealthCard';

const PAUSE_OPTIONS: { label: string; ms?: number }[] = [
  { label: 'Pause for 30 minutes', ms: 30 * 60 * 1000 },
  { label: 'Pause for 2 hours', ms: 2 * 60 * 60 * 1000 },
  { label: 'Pause until I re-arm' },
];

function formatRemaining(ms: number): string {
  const totalMin = Math.max(1, Math.ceil(ms / 60_000));
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * Master Protection Armed / Paused control. Pausing stops only the automatic triggers (motion impact + loud
 * audio); manual SOS, GPS, Route Watchdog and the check-in timer keep working. Pausing takes a deliberate
 * choice in a sheet; re-arming is a single tap.
 *
 * This is the ONE top card of the Protection screen: shield badge + Armed/Paused + Pause/Re-arm pill, then the
 * embedded ALL READY health row, then inline MOTION PEAK / AUDIO PEAK.
 */
export const ProtectionArmedCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const armed = useAppStore((s) => s.protectionArmed);
  const pausedUntil = useAppStore((s) => s.protectionPausedUntil);
  const setArmed = useAppStore((s) => s.setProtectionArmed);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const t = getDesignTokens(theme, isStealthMode);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (armed || pausedUntil === null) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [armed, pausedUntil]);

  const haptic = () => {
    if (!isStealthMode) void Haptics.selectionAsync();
  };

  const onPress = () => {
    haptic();
    if (armed) setSheetOpen(true);
    else setArmed(true);
  };

  const pause = (ms?: number) => {
    setSheetOpen(false);
    haptic();
    setArmed(false, ms);
  };

  // Apple semantic: emerald when armed, amber when paused. The title always stays t.textPrimary.
  const fg = armed ? t.emerald : t.amber;
  const bg = armed ? t.emeraldSoft : t.amberSoft;
  const eyebrow = armed ? 'ACTIVE · MOTION & AUDIO' : 'PAUSED · MANUAL SOS WORKS';
  const subtitle = armed
    ? null
    : pausedUntil !== null
    ? `Auto re-arms in ${formatRemaining(pausedUntil - now)}`
    : 'Automatic triggers off until you re-arm';

  return (
    <>
      <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
        <Pressable
          onPress={onPress}
          accessibilityRole="switch"
          accessibilityState={{ checked: armed }}
          accessibilityLabel={armed ? 'Protection armed. Tap to pause.' : 'Protection paused. Tap to re-arm.'}
          style={({ pressed }) => [styles.topRow, pressed && styles.pressed]}
        >
          <View style={[styles.iconBox, { backgroundColor: bg }]}>
            <MaterialCommunityIcons name={armed ? 'shield-check-outline' : 'shield-off-outline'} size={22} color={fg} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.eyebrow, { color: fg }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
              {eyebrow}
            </Text>
            <Text style={[styles.title, { color: t.textPrimary }]} numberOfLines={1}>
              {armed ? 'Protection Armed' : 'Protection Paused'}
            </Text>
            {subtitle ? (
              <Text style={[styles.sub, tabular, { color: t.textMuted }]} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          <View style={[styles.action, { backgroundColor: armed ? t.cardInner : t.emeraldSoft }]}>
            <Text style={[styles.actionText, { color: armed ? t.textPrimary : t.emerald }]}>
              {armed ? 'Pause' : 'Re-arm'}
            </Text>
          </View>
        </Pressable>

        {/* Expandable ALL READY diagnostics row (merged in; no second shield card). */}
        <ProtectionHealthCard />

        {armed ? (
          <View style={styles.noteRow}>
            <MaterialCommunityIcons name="information-outline" size={14} color={t.textMuted} />
            <Text style={[styles.noteText, { color: t.textMuted }]}>
              Detection pauses when PulseTrack is in the background
            </Text>
          </View>
        ) : null}

        {/* Inline live telemetry (MOTION PEAK · AUDIO PEAK) so it stays above the fold. */}
        <TelemetryStrip />
      </View>

      <Modal visible={sheetOpen} transparent animationType="fade" onRequestClose={() => setSheetOpen(false)}>
        <Pressable style={[styles.backdrop, { backgroundColor: SCRIM }]} onPress={() => setSheetOpen(false)}>
          <Pressable style={[styles.sheet, { backgroundColor: t.card }]} onPress={() => undefined}>
            <Text style={[styles.sheetTitle, { color: t.textPrimary }]}>Pause automatic protection?</Text>
            <Text style={[styles.sheetBody, { color: t.textSecondary }]}>
              Motion and loud-audio triggers will stop. Manual SOS, GPS, Route Watchdog and Check-in keep working.
            </Text>
            {PAUSE_OPTIONS.map((opt) => (
              <Pressable
                key={opt.label}
                onPress={() => pause(opt.ms)}
                style={({ pressed }) => [
                  styles.sheetBtn,
                  { backgroundColor: t.cardInner },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text style={[styles.sheetBtnText, { color: t.textPrimary }]}>{opt.label}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => setSheetOpen(false)}
              style={({ pressed }) => [styles.sheetBtn, styles.keepBtn, { backgroundColor: t.primaryBg }, pressed && { opacity: 0.85 }]}
            >
              <Text style={[styles.sheetBtnText, { color: t.primaryText }]}>Keep protection armed</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { borderRadius: LAYOUT.cardRadius, padding: LAYOUT.cardPad, gap: 12 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pressed: { opacity: 0.85 },
  iconBox: {
    width: 44,
    height: 44,
    borderRadius: LAYOUT.iconBadgeRadius,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: { ...TYPE.eyebrow },
  title: { ...TYPE.cardTitle, fontSize: 17, marginTop: 2 },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noteText: { ...TYPE.sub, flex: 1 },
  sub: { fontSize: 12, fontWeight: '400', lineHeight: 16, marginTop: 1 },
  action: { minHeight: 36, paddingHorizontal: 16, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 13, fontWeight: '600' },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: LAYOUT.cardRadius, borderTopRightRadius: LAYOUT.cardRadius, padding: 20, paddingBottom: 34, gap: 10 },
  sheetTitle: { fontSize: 17, fontWeight: '600' },
  sheetBody: { fontSize: 13, fontWeight: '400', lineHeight: 19, marginBottom: 6 },
  sheetBtn: { minHeight: MIN_TOUCH, borderRadius: LAYOUT.compactRadius, alignItems: 'center', justifyContent: 'center' },
  keepBtn: { marginTop: 4 },
  sheetBtnText: { fontSize: 15, fontWeight: '600' },
});
