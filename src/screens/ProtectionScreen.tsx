import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, Linking, Switch, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppHeader } from '../components/common/AppHeader';
import { KeyboardSafe } from '../components/common/KeyboardSafe';
import { ZoneMap } from '../components/safe/ZoneMap';
import { RouteWatchdogCard } from '../components/protection/RouteWatchdogCard';
import { SirenCard } from '../components/protection/SirenCard';
import { CheckInTimerCard } from '../components/protection/CheckInTimerCard';
import { ProtectionArmedCard } from '../components/protection/ProtectionArmedCard';
import { SensorThresholdsCard } from '../components/protection/SensorThresholdsCard';
import { SOSHoldButton } from '../components/emergency/SOSHoldButton';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore } from '../stores/useProfileStore';
import { telemetryService, type RoutePoint } from '../services/telemetry';
import { routeWatchdog, type WatchdogStatus } from '../services/routeWatchdog';
import { executeTier1Alert } from '../services/tier1_internet';
import { audioSirenService } from '../services/audioSiren';
import { getDesignTokens, ON_FILL, cardShadow, tabular, LAYOUT, TYPE } from '../theme/design';
import { tr } from '../i18n/translations';
import type { LatLngPoint } from '../types';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Protection'>;

const HOTLINES = [
  { label: 'Emergency', num: '112' },
  { label: 'Police', num: '100' },
  { label: 'Fire', num: '101' },
  { label: 'Ambulance', num: '108' },
];

/** Muted uppercase group header, same rhythm as the original "SELECT OPERATING MODE". */
const SectionLabel: React.FC<{ text: string; color: string }> = ({ text, color }) => (
  <Text style={[TYPE.sectionLabel, styles.sectionLabel, { color }]} accessibilityRole="header">
    {text}
  </Text>
);

/**
 * Unified Protection screen. Registered as Protection, DefaultMode, TravelMode and DisasterMode so every
 * existing navigate() call lands here. The database `mode` is derived in useAppStore, never set here.
 */
export const ProtectionScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const highSensitivity = useAppStore((s) => s.highSensitivity);
  const setHighSensitivity = useAppStore((s) => s.setHighSensitivity);
  const watchdog = useAppStore((s) => s.watchdog);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const nearbyPins = useEmergencyStore((s) => s.nearbyPins);
  const isEmergencyActive = useEmergencyStore((s) => s.isEmergencyActive);
  const fullName = useProfileStore((s) => s.fullName);
  const phoneNumber = useProfileStore((s) => s.phoneNumber);
  const contactsCount = useProfileStore((s) => s.contacts.length);

  const [breadcrumbs, setBreadcrumbs] = useState<RoutePoint[]>([]);
  const [wd, setWd] = useState<WatchdogStatus>(routeWatchdog.getStatus());
  const t = getDesignTokens(theme, isStealthMode);

  useEffect(() => telemetryService.subscribeBreadcrumbs(setBreadcrumbs), []);
  useEffect(() => routeWatchdog.subscribe(setWd), []);

  const handleSOS = () => {
    // While an SOS is already running the hold button acts as a shortcut to the console; never re-dispatch.
    if (useEmergencyStore.getState().isEmergencyActive) {
      navigation.navigate('VictimDashboard');
      return;
    }
    const state = useAppStore.getState();
    const reason = state.watchdog.enabled
      ? 'SOLO_TRAVEL_SOS'
      : state.highSensitivity
      ? 'DISASTER_SOS'
      : 'MANUAL_DEFAULT_SOS';
    void executeTier1Alert(reason);
    if (!isStealthMode) audioSirenService.scheduleSirenAfterAutoClip();
    navigation.navigate('VictimDashboard');
  };

  const mapDeviatedRoute: LatLngPoint[] = [
    ...breadcrumbs.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
    ...wd.simulatedTrail,
  ];
  const simulatedPoint = wd.simulatedTrail.length > 0 ? wd.simulatedTrail[wd.simulatedTrail.length - 1] : null;

  const pinCount = nearbyPins.length;
  const showMap = highSensitivity || watchdog.enabled;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <AppHeader title={tr(language, 'statusSafe')} showBack />

      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* 2. Active SOS banner (only while an SOS is running) */}
          {isEmergencyActive ? (
            <Pressable
              onPress={() => navigation.navigate('VictimDashboard')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.sosBanner, { backgroundColor: t.crimson }, pressed && styles.pressed]}
            >
              <MaterialCommunityIcons name="broadcast" size={20} color={ON_FILL} />
              <View style={styles.flex}>
                <Text style={[styles.sosTitle, { color: ON_FILL }]} numberOfLines={1}>
                  ACTIVE SOS BEACON RUNNING
                </Text>
                <Text style={[styles.sosSub, { color: ON_FILL }]} numberOfLines={1}>
                  Tap to open Emergency Alert Console
                </Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={20} color={ON_FILL} />
            </Pressable>
          ) : null}

          {/* 3. ONE top card: Armed/Paused + Pause/Re-arm, ALL READY health row, inline MOTION / AUDIO peaks */}
          <ProtectionArmedCard />

          {/* 4. Hold-to-SOS (a single tap never dispatches). Works armed or paused. */}
          <SOSHoldButton
            variant="compact"
            label="Hold 1.5s for SOS"
            sublabel={tr(language, 'manualSos')}
            onTriggered={handleSOS}
          />

          {/* 5. Unified Modes card: monochrome badges, hairline dividers */}
          <SectionLabel text="PROTECTION CONTROLS" color={t.textMuted} />
          <View style={[styles.card, styles.modesCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.modeRow}>
              <View style={[styles.iconBox, { backgroundColor: t.crimsonSoft }]}>
                <MaterialCommunityIcons name="alert-octagon-outline" size={20} color={t.crimson} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.cardTitle, { color: t.textPrimary }]} numberOfLines={1}>
                  High-Sensitivity (Disaster)
                </Text>
                <Text style={[styles.cardSub, { color: t.textMuted }]} numberOfLines={1}>
                  Faster triggers, pins & siren
                </Text>
              </View>
              <Switch
                value={highSensitivity}
                onValueChange={setHighSensitivity}
                trackColor={{ false: t.switchOff, true: t.switchOn }}
                thumbColor={ON_FILL}
                accessibilityLabel="High-Sensitivity Disaster mode"
              />
            </View>
            <View style={[styles.divider, { backgroundColor: t.divider }]} />
            <RouteWatchdogCard embedded />
            <View style={[styles.divider, { backgroundColor: t.divider }]} />
            <CheckInTimerCard embedded />
          </View>

          {/* 6. Mode-dependent content, only below the Modes card */}
          {showMap ? (
            <ZoneMap
              height={highSensitivity ? 210 : 240}
              plannedRoute={watchdog.enabled ? wd.plannedRoute : []}
              deviatedRoute={watchdog.enabled ? mapDeviatedRoute : []}
              simulatedPoint={watchdog.enabled ? simulatedPoint : null}
              showNearbyPins={highSensitivity}
              cornerBadge={highSensitivity ? `${pinCount} nearby` : null}
            />
          ) : null}
          {highSensitivity ? <SirenCard /> : null}

          {/* 7. Survival Assistant + Medical Card: the original pre-Phase-5 2-column minimalist cards */}
          <View style={styles.quickRow}>
            <Pressable
              onPress={() => navigation.navigate('SurvivalGuide')}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.quickCard,
                { backgroundColor: t.card },
                cardShadow(t.isDark),
                pressed && styles.pressed,
              ]}
            >
              <View style={[styles.smallIcon, { backgroundColor: t.blueSoft }]}>
                <MaterialCommunityIcons name="book-open-page-variant-outline" size={18} color={t.blue} />
              </View>
              <Text style={[styles.quickTitle, { color: t.textPrimary }]} numberOfLines={1}>
                Survival Assistant
              </Text>
              <Text style={[styles.quickSub, { color: t.textMuted }]} numberOfLines={1}>
                Offline + Online RAG
              </Text>
            </Pressable>

            <Pressable
              onPress={() => navigation.navigate('Settings')}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.quickCard,
                { backgroundColor: t.card },
                cardShadow(t.isDark),
                pressed && styles.pressed,
              ]}
            >
              <View style={[styles.smallIcon, { backgroundColor: t.emeraldSoft }]}>
                <MaterialCommunityIcons name="card-account-details-outline" size={18} color={t.emerald} />
              </View>
              <Text style={[styles.quickTitle, { color: t.textPrimary }]} numberOfLines={1}>
                Medical Card
              </Text>
              <Text style={[styles.quickSub, { color: t.textMuted }]} numberOfLines={1}>
                {contactsCount} ICE · {phoneNumber || fullName || 'Edit'}
              </Text>
            </Pressable>
          </View>

          {/* 8. Sensor thresholds (collapsed, LOCKED by default) */}
          <SensorThresholdsCard />

          {/* 9. Indian Emergency Hotlines */}
          <SectionLabel text="EMERGENCY HOTLINES" color={t.textMuted} />
          <View style={styles.hotlineRow}>
            {HOTLINES.map((h) => (
              <Pressable
                key={h.num}
                onPress={() => void Linking.openURL(`tel:${h.num}`)}
                accessibilityRole="button"
                accessibilityLabel={`Call ${h.label} ${h.num}`}
                style={({ pressed }) => [
                  styles.hotlineTile,
                  { backgroundColor: t.card },
                  cardShadow(t.isDark),
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.hotlineNum, tabular, { color: t.crimson }]}>{h.num}</Text>
                <Text style={[styles.hotlineLbl, { color: t.textMuted }]} numberOfLines={1}>
                  {h.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </KeyboardSafe>

    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  safe: { flex: 1 },
  pressed: { opacity: 0.85 },
  body: { paddingHorizontal: LAYOUT.screenPad, paddingTop: 4, paddingBottom: 32, gap: LAYOUT.gap },
  card: { borderRadius: LAYOUT.cardRadius, padding: LAYOUT.cardPad },
  modesCard: { paddingVertical: 8 },
  modeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 4 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 6 },
  iconBox: {
    width: LAYOUT.iconBadge,
    height: LAYOUT.iconBadge,
    borderRadius: LAYOUT.iconBadgeRadius,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { ...TYPE.cardTitle, fontSize: 15 },
  sectionLabel: { marginTop: 6, marginBottom: -4, paddingLeft: 4 },
  cardSub: { ...TYPE.sub, marginTop: 1 },
  sosBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: LAYOUT.compactRadius,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  sosTitle: { fontSize: 13, fontWeight: '600', letterSpacing: 0.4 },
  sosSub: { fontSize: 12, fontWeight: '400', marginTop: 1, opacity: 0.9 },
  quickRow: { flexDirection: 'row', gap: 12 },
  quickCard: { flex: 1, borderRadius: 22, padding: 16, gap: 4 },
  smallIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  quickTitle: { fontSize: 14, fontWeight: '600' },
  quickSub: { fontSize: 12, fontWeight: '400' },
  hotlineRow: { flexDirection: 'row', gap: 8 },
  hotlineTile: { flex: 1, borderRadius: LAYOUT.compactRadius, paddingVertical: 14, alignItems: 'center' },
  hotlineNum: { fontSize: 17, fontWeight: '600' },
  hotlineLbl: { fontSize: 11, fontWeight: '500', marginTop: 2 },
});
