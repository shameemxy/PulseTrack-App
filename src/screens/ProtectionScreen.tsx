import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, Linking, Platform, Switch, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppHeader } from '../components/common/AppHeader';
import { KeyboardSafe } from '../components/common/KeyboardSafe';
import { ProtectionHealthCard } from '../components/common/ProtectionHealthCard';
import { TelemetryStrip } from '../components/emergency/TelemetryStrip';
import { ZoneMap } from '../components/safe/ZoneMap';
import { RouteWatchdogCard } from '../components/protection/RouteWatchdogCard';
import { SquadToolsCard } from '../components/protection/SquadToolsCard';
import { SirenCard } from '../components/protection/SirenCard';
import { CheckInTimerCard } from '../components/protection/CheckInTimerCard';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useGroupStore } from '../stores/useGroupStore';
import { useMeshStore } from '../stores/useMeshStore';
import { telemetryService, type RoutePoint } from '../services/telemetry';
import { routeWatchdog, type WatchdogStatus } from '../services/routeWatchdog';
import { executeTier1Alert } from '../services/tier1_internet';
import { audioSirenService } from '../services/audioSiren';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../theme/design';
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
  const relayedCount = useMeshStore((s) => s.relayedPacketsCount);
  const squadCode = useGroupStore((s) => s.squadCode);
  const rallyPoint = useGroupStore((s) => s.rallyPoint);

  const [breadcrumbs, setBreadcrumbs] = useState<RoutePoint[]>([]);
  const [wd, setWd] = useState<WatchdogStatus>(routeWatchdog.getStatus());
  const t = getDesignTokens(theme, isStealthMode);

  useEffect(() => telemetryService.subscribeBreadcrumbs(setBreadcrumbs), []);
  useEffect(() => routeWatchdog.subscribe(setWd), []);

  const isGroup = watchdog.subMode === 'group';

  const handleSOS = () => {
    const state = useAppStore.getState();
    const reason = state.watchdog.enabled
      ? state.watchdog.subMode === 'group'
        ? `GROUP_SOS_${squadCode || 'SQUAD'}`
        : 'SOLO_TRAVEL_SOS'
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

  const map = (height: number) => (
    <ZoneMap
      height={height}
      plannedRoute={watchdog.enabled ? wd.plannedRoute : []}
      deviatedRoute={watchdog.enabled ? mapDeviatedRoute : []}
      simulatedPoint={watchdog.enabled ? simulatedPoint : null}
      rallyPoint={watchdog.enabled && isGroup ? rallyPoint : null}
      showNearbyPins={highSensitivity}
    />
  );

  const pinCount = Platform.OS === 'android' ? relayedCount + nearbyPins.length : nearbyPins.length;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <AppHeader title="Protection" showBack showActionPills />

      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* 1. Protection Health Monitor */}
          <ProtectionHealthCard />

          {/* 2. Primary SOS control */}
          <Pressable
            onPress={handleSOS}
            style={({ pressed }) => [
              styles.sosPill,
              { backgroundColor: highSensitivity ? t.crimson : t.primaryBg },
              cardShadow(t.isDark),
              pressed && { opacity: 0.85 },
            ]}
          >
            <MaterialCommunityIcons
              name="shield-alert-outline"
              size={20}
              color={highSensitivity ? '#FFFFFF' : t.primaryText}
            />
            <Text style={[styles.sosText, { color: highSensitivity ? '#FFFFFF' : t.primaryText }]}>
              {tr(language, 'manualSos')}
            </Text>
          </Pressable>

          {/* 3. High-Sensitivity (Disaster) toggle */}
          <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.row}>
              <View style={[styles.iconBox, { backgroundColor: t.crimsonSoft }]}>
                <MaterialCommunityIcons name="alert-octagon-outline" size={20} color={t.crimson} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.cardTitle, { color: t.textPrimary }]}>High-Sensitivity Mode</Text>
                <Text style={[styles.cardSub, { color: t.textSecondary }]}>
                  Disaster response: impact trigger ×0.85, audio trigger −5 dB, live pins, siren.
                </Text>
              </View>
              <Switch
                value={highSensitivity}
                onValueChange={setHighSensitivity}
                trackColor={{ false: t.switchOff, true: t.switchOn }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          {highSensitivity ? (
            <>
              <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
                <View style={styles.row}>
                  <View style={styles.flex}>
                    <View style={styles.meshHead}>
                      <MaterialCommunityIcons name="lan" size={15} color={t.blue} />
                      <Text style={[styles.meshTag, { color: t.blue }]}>
                        {Platform.OS === 'android' ? 'MESH RELAY ACTIVE' : 'NEARBY LIVE PINS'}
                      </Text>
                    </View>
                    <Text style={[styles.cardSub, { color: t.textSecondary }]}>
                      {Platform.OS === 'android'
                        ? 'Your Android device is routing offline BLE packets & cloud pins.'
                        : 'Showing active nearby PulseTrack users on live map.'}
                    </Text>
                  </View>
                  <View style={[styles.countBox, { backgroundColor: t.cardInner }]}>
                    <Text style={[styles.countVal, tabular, { color: t.textPrimary }]}>{pinCount}</Text>
                  </View>
                </View>
              </View>

              {map(210)}
              <SirenCard />

              <Pressable
                onPress={() => navigation.navigate('SurvivalGuide')}
                style={({ pressed }) => [
                  styles.card,
                  { backgroundColor: t.card },
                  cardShadow(t.isDark),
                  pressed && { opacity: 0.85 },
                ]}
              >
                <View style={styles.row}>
                  <View style={[styles.iconBox, { backgroundColor: t.amberSoft }]}>
                    <MaterialCommunityIcons name="book-open-page-variant-outline" size={20} color={t.amber} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.cardTitle, { color: t.textPrimary }]}>
                      Survival Assistant (Offline + Online RAG)
                    </Text>
                    <Text style={[styles.cardSub, { color: t.textSecondary }]}>
                      Collapse, bleeding, earthquake, flood & AI emergency Q&A
                    </Text>
                  </View>
                  <MaterialCommunityIcons name="chevron-right" size={22} color={t.textMuted} />
                </View>
              </Pressable>
            </>
          ) : null}

          {/* 4. Route Watchdog (collapsible) */}
          <RouteWatchdogCard />
          {isGroup ? <SquadToolsCard /> : null}
          {watchdog.enabled && !highSensitivity ? map(240) : null}

          {/* 5. Live telemetry */}
          <TelemetryStrip showThresholds />

          {/* 6. Check-in Timer (collapsible, opt-in) */}
          <CheckInTimerCard />

          {/* 7. Indian Emergency Hotlines */}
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
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  body: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 36, gap: 14 },
  card: { borderRadius: 24, padding: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBox: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  meshHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meshTag: { fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  countBox: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  countVal: { fontSize: 18, fontWeight: '700' },
  sosPill: {
    minHeight: MIN_TOUCH + 8,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sosText: { fontSize: 15, fontWeight: '700' },
  hotlineRow: { flexDirection: 'row', gap: 8 },
  hotlinePill: { flex: 1, borderRadius: 18, paddingVertical: 12, alignItems: 'center' },
  hotlineNum: { fontSize: 16, fontWeight: '800' },
  hotlineLbl: { fontSize: 10, fontWeight: '600', marginTop: 2 },
});
