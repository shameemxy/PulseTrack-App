import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, Linking, Switch, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppHeader } from '../../components/common/AppHeader';
import { TelemetryStrip } from '../../components/emergency/TelemetryStrip';
import { ZoneMap } from '../../components/safe/ZoneMap';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { executeTier1Alert } from '../../services/tier1_internet';
import { audioSirenService } from '../../services/audioSiren';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../../theme/design';
import { tr } from '../../i18n/translations';
import type { RootStackParamList } from '../../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'DefaultMode'>;

const HOTLINES = [
  { label: 'Emergency', num: '112' },
  { label: 'Police', num: '100' },
  { label: 'Fire', num: '101' },
  { label: 'Ambulance', num: '108' },
];

export const DefaultModeScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const startAbortCountdown = useEmergencyStore((s) => s.startAbortCountdown);
  const timerEnabled = useAppStore((s) => s.checkInTimerEnabled);
  const setTimerEnabled = useAppStore((s) => s.setCheckInTimerEnabled);

  const [timeLeft, setTimeLeft] = useState(300); // 5:00 Auto-Deploy check-in timer
  const [paused, setPaused] = useState(false);

  const t = getDesignTokens(theme, isStealthMode);

  useEffect(() => {
    if (paused || !timerEnabled) return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          startAbortCountdown('AUTO_DEPLOY_TIMEOUT', 10);
          return 300;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [paused, timerEnabled, startAbortCountdown]);

  const handleManualSOS = () => {
    void executeTier1Alert('MANUAL_DEFAULT_SOS');
    if (!isStealthMode) audioSirenService.scheduleSirenAfterAutoClip();
    navigation.navigate('VictimDashboard');
  };

  const mins = Math.floor(timeLeft / 60);
  const secs = String(timeLeft % 60).padStart(2, '0');

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <AppHeader title="Default Standby" showBack showActionPills />

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* Auto-Deploy Timer Bento Card (exact match to PulseTrackWeb VictimUI) */}
        <View style={[styles.timerCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.badgeRow}>
            <Switch
              value={timerEnabled}
              onValueChange={(v) => {
                setTimeLeft(300);
                setPaused(false);
                setTimerEnabled(v);
              }}
              trackColor={{ false: t.switchOff, true: t.switchOn }}
              thumbColor="#FFFFFF"
            />
            <View
              style={[
                styles.statusBadge,
                { backgroundColor: !timerEnabled || paused ? t.amberSoft : t.emeraldSoft },
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  { color: !timerEnabled || paused ? t.amber : t.emerald },
                ]}
              >
                {(!timerEnabled ? 'OFF' : paused ? tr(language, 'paused') : tr(language, 'monitoring')).toUpperCase()}
              </Text>
            </View>
          </View>

          {!timerEnabled ? (
            <Text style={[styles.timerSub, { color: t.textSecondary, marginTop: 12 }]}>
              Check-in timer is off. Turn it on to be asked to confirm you are safe every 5 minutes; if you
              don't respond, an SOS countdown starts.
            </Text>
          ) : null}
          {timerEnabled ? (
          <>
          <Text
            style={[
              styles.timerDigits,
              tabular,
              { color: t.textPrimary, opacity: paused ? 0.35 : 1 },
            ]}
          >
            {mins}:{secs}
          </Text>
          <Text style={[styles.timerSub, { color: t.textMuted }]}>
            {tr(language, 'autoDeploy').toUpperCase()}
          </Text>

          <View style={styles.timerBtns}>
            <Pressable
              onPress={() => setTimeLeft(300)}
              style={[styles.timerBtn, { backgroundColor: t.cardInner }]}
            >
              <MaterialCommunityIcons name="check-circle-outline" size={16} color={t.textPrimary} />
              <Text style={[styles.timerBtnText, { color: t.textPrimary }]}>
                {tr(language, 'markSafe')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setPaused((p) => !p)}
              style={[
                styles.timerBtn,
                { backgroundColor: paused ? t.primaryBg : t.cardInner },
              ]}
            >
              <MaterialCommunityIcons
                name={paused ? 'play-outline' : 'pause'}
                size={16}
                color={paused ? t.primaryText : t.textPrimary}
              />
              <Text
                style={[
                  styles.timerBtnText,
                  { color: paused ? t.primaryText : t.textPrimary },
                ]}
              >
                {paused ? tr(language, 'resume') : tr(language, 'pause')}
              </Text>
            </Pressable>
          </View>
          </>
          ) : null}
        </View>

        {/* Compact Map (160px per PRD) */}
        <ZoneMap height={160} showNearbyPins />

        {/* Live Motion + Audio Peaks & Thresholds */}
        <TelemetryStrip showThresholds />

        {/* Quick India Emergency Dialer */}
        <View style={styles.hotlineRow}>
          {HOTLINES.map((h) => (
            <Pressable
              key={h.num}
              onPress={() => void Linking.openURL(`tel:${h.num}`)}
              style={[styles.hotlinePill, { backgroundColor: t.card }, cardShadow(t.isDark)]}
            >
              <Text style={[styles.hotlineNum, tabular, { color: t.crimson }]}>{h.num}</Text>
              <Text style={[styles.hotlineLbl, { color: t.textSecondary }]}>{h.label}</Text>
            </Pressable>
          ))}
        </View>

        {/* Solid Bottom Manual SOS Trigger Pill */}
        <Pressable
          onPress={handleManualSOS}
          style={({ pressed }) => [
            styles.sosPill,
            { backgroundColor: t.primaryBg },
            cardShadow(t.isDark),
            pressed && { opacity: 0.85 },
          ]}
        >
          <MaterialCommunityIcons name="shield-alert-outline" size={20} color={t.primaryText} />
          <Text style={[styles.sosText, { color: t.primaryText }]}>
            {tr(language, 'manualSos')}
          </Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1 },
  body: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 36, gap: 14 },
  timerCard: { borderRadius: 24, padding: 20, alignItems: 'center' },
  badgeRow: { width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  statusBadgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  timerDigits: { fontSize: 56, fontWeight: '700', letterSpacing: -2, marginTop: 12 },
  timerSub: { fontSize: 11, fontWeight: '700', letterSpacing: 1, marginTop: 4, marginBottom: 18 },
  timerBtns: { flexDirection: 'row', gap: 10, width: '100%' },
  timerBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  timerBtnText: { fontSize: 14, fontWeight: '600' },
  hotlineRow: { flexDirection: 'row', gap: 8 },
  hotlinePill: {
    flex: 1,
    borderRadius: 18,
    paddingVertical: 12,
    alignItems: 'center',
  },
  hotlineNum: { fontSize: 16, fontWeight: '800' },
  hotlineLbl: { fontSize: 10, fontWeight: '600', marginTop: 2 },
  sosPill: {
    minHeight: MIN_TOUCH + 8,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  sosText: { fontSize: 15, fontWeight: '700' },
});
