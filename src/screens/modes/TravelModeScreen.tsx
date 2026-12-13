import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  Platform,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppHeader } from '../../components/common/AppHeader';
import { TelemetryStrip } from '../../components/emergency/TelemetryStrip';
import { ZoneMap } from '../../components/safe/ZoneMap';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useGroupStore } from '../../stores/useGroupStore';
import { useMeshStore } from '../../stores/useMeshStore';
import { telemetryService, type RoutePoint } from '../../services/telemetry';
import { bleMeshService } from '../../services/tier3_ble_mesh';
import { geocodeDestination, fetchRoadRoute } from '../../services/routing';
import { routeWatchdog, type WatchdogStatus } from '../../services/routeWatchdog';
import { destinationPoint } from '../../services/routeGeometry';
import { KeyboardSafe } from '../../components/common/KeyboardSafe';
import { executeTier1Alert } from '../../services/tier1_internet';
import { audioSirenService } from '../../services/audioSiren';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../../theme/design';
import { tr } from '../../i18n/translations';
import type { LatLngPoint } from '../../types';
import type { RootStackParamList } from '../../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'TravelMode'>;

const SIM_DRIFT_M = 400;
const DEMO_ROUTE_LENGTH_M = 2000;
/** Fallback start (Mangalore) when no GPS fix exists yet, e.g. indoors on first launch. */
const FALLBACK_START: LatLngPoint = { latitude: 12.9141, longitude: 74.856 };

export const TravelModeScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const setActiveProfile = useAppStore((s) => s.setActiveProfile);

  const coordinates = useEmergencyStore((s) => s.coordinates);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const setRouteContext = useEmergencyStore((s) => s.setRouteContext);

  const squadCode = useGroupStore((s) => s.squadCode);
  const setSquadCode = useGroupStore((s) => s.setSquadCode);
  const nicknames = useGroupStore((s) => s.nicknames);
  const setPeerNickname = useGroupStore((s) => s.setPeerNickname);
  const peers = useGroupStore((s) => s.peers);
  const rallyPoint = useGroupStore((s) => s.rallyPoint);
  const setRallyPoint = useGroupStore((s) => s.setRallyPoint);
  const triggerRollCall = useGroupStore((s) => s.triggerRollCall);
  const lastRollCallAt = useGroupStore((s) => s.lastRollCallAt);
  const isRelayActive = useMeshStore((s) => s.isRelayActive);

  const [subMode, setSubMode] = useState<'solo' | 'group'>('solo');
  const [destInput, setDestInput] = useState('');
  const [breadcrumbs, setBreadcrumbs] = useState<RoutePoint[]>([]);
  const [routingBusy, setRoutingBusy] = useState(false);
  const [routeNote, setRouteNote] = useState<string | null>(null);
  const [wd, setWd] = useState<WatchdogStatus>(routeWatchdog.getStatus());
  const [editingPeerId, setEditingPeerId] = useState<string | null>(null);
  const [nickDraft, setNickDraft] = useState('');

  const t = getDesignTokens(theme, isStealthMode);

  useEffect(() => {
    setActiveProfile(subMode === 'group' ? 'travel_multiple' : 'travel_solo');
  }, [subMode, setActiveProfile]);

  useEffect(() => telemetryService.subscribeBreadcrumbs(setBreadcrumbs), []);
  useEffect(() => routeWatchdog.subscribe(setWd), []);

  const handleSetRoute = async () => {
    if (!destInput.trim() || routingBusy) return;
    setRoutingBusy(true);
    setRouteNote('Finding route...');
    try {
      const place = await geocodeDestination(destInput);
      const startPt: LatLngPoint = hasLocationFix
        ? { latitude: coordinates.latitude, longitude: coordinates.longitude }
        : FALLBACK_START;

      if (!place) {
        setRouteNote('Place not found. Try a city or landmark name (e.g. Mangalore Junction).');
        return;
      }

      const path = await fetchRoadRoute(startPt, {
        latitude: place.latitude,
        longitude: place.longitude,
      });
      setRouteNote(null);
      routeWatchdog.arm(path, place.label);
      setRouteContext({
        startLabel: 'Trip Origin',
        destinationLabel: place.label,
        plannedRoute: path,
        deviatedRoute: [],
      });
    } finally {
      setRoutingBusy(false);
    }
  };

  /**
   * Demo / verification: creates a coordinate exactly 400 m perpendicular to the planned route and feeds it
   * through the SAME watchdog path as live GPS (point-to-segment + Haversine, 2-fix confirmation, 15 s check-in).
   * With no destination set it arms a clearly-labelled 2 km demo route from the current position first,
   * so it can be shown indoors.
   */
  const handleSimulateDrift = () => {
    if (!routeWatchdog.getStatus().armed) {
      const start: LatLngPoint = hasLocationFix
        ? { latitude: coordinates.latitude, longitude: coordinates.longitude }
        : FALLBACK_START;
      const demoRoute = [start, destinationPoint(start, 45, DEMO_ROUTE_LENGTH_M)];
      routeWatchdog.arm(demoRoute, 'Demo route (2 km)');
      setRouteContext({
        startLabel: 'Demo Origin',
        destinationLabel: 'Demo route (2 km)',
        plannedRoute: demoRoute,
        deviatedRoute: [],
      });
    }
    setRouteNote(null);
    routeWatchdog.simulateDrift(SIM_DRIFT_M);
  };

  const mapDeviatedRoute: LatLngPoint[] = [
    ...breadcrumbs.map((b) => ({ latitude: b.latitude, longitude: b.longitude })),
    ...wd.simulatedTrail,
  ];
  const simulatedPoint = wd.simulatedTrail.length > 0 ? wd.simulatedTrail[wd.simulatedTrail.length - 1] : null;

  const handleDropRally = () => {
    if (!hasLocationFix) return;
    setRallyPoint({
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      label: squadCode ? `${squadCode} Rally` : 'Squad Rally Point',
    });
  };

  const handleSOS = () => {
    void executeTier1Alert(subMode === 'group' ? `GROUP_SOS_${squadCode || 'SQUAD'}` : 'SOLO_TRAVEL_SOS');
    if (!isStealthMode) audioSirenService.scheduleSirenAfterAutoClip();
    navigation.navigate('VictimDashboard');
  };

  const peerList = Object.values(peers);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <AppHeader title="Travel Safety" showBack showActionPills />

      <KeyboardSafe>
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Solo | Group Segmented Switch */}
        <View style={[styles.segWrap, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          {(['solo', 'group'] as const).map((m) => {
            const active = subMode === m;
            return (
              <Pressable
                key={m}
                onPress={() => setSubMode(m)}
                style={[styles.segBtn, active && { backgroundColor: t.primaryBg }]}
              >
                <Text
                  style={[
                    styles.segText,
                    { color: active ? t.primaryText : t.textSecondary },
                  ]}
                >
                  {m === 'solo' ? 'Solo Travel' : 'Group Travel'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Large Prominent Travel Map (280px per PRD) */}
        <ZoneMap
          height={280}
          plannedRoute={wd.plannedRoute}
          deviatedRoute={mapDeviatedRoute}
          simulatedPoint={simulatedPoint}
          rallyPoint={subMode === 'group' ? rallyPoint : null}
          showNearbyPins
        />

        {/* Route Deviation Watchdog Card */}
        <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.cardHead}>
            <MaterialCommunityIcons name="map-marker-path" size={18} color={t.blue} />
            <Text style={[styles.cardTitle, { color: t.textPrimary }]}>Route Deviation Watchdog</Text>
          </View>
          <View style={styles.routeInputRow}>
            <TextInput
              value={destInput}
              onChangeText={setDestInput}
              placeholder="Enter destination (e.g. Mangalore Airport)"
              placeholderTextColor={t.textMuted}
              style={[styles.input, { flex: 1, backgroundColor: t.cardInner, color: t.textPrimary }]}
            />
            <Pressable
              onPress={() => void handleSetRoute()}
              style={[styles.goBtn, { backgroundColor: t.primaryBg }]}
            >
              {routingBusy ? (
                <ActivityIndicator size="small" color={t.primaryText} />
              ) : (
                <Text style={[styles.goBtnText, { color: t.primaryText }]}>Set</Text>
              )}
            </Pressable>
          </View>
          <Text style={[styles.statusNote, { color: t.textSecondary }]}>{routeNote ?? wd.message}</Text>

          <Pressable
            onPress={handleSimulateDrift}
            style={[styles.simBtn, { backgroundColor: t.amberSoft }]}
          >
            <MaterialCommunityIcons name="alert-decagram-outline" size={16} color={t.amber} />
            <Text style={[styles.simText, { color: t.amber }]}>
              Simulate {SIM_DRIFT_M} m Off-Route Drift (15s Check-In)
            </Text>
          </Pressable>
          {wd.simulatedTrail.length > 0 ? (
            <Pressable onPress={() => routeWatchdog.clearSimulation()} style={styles.simClear}>
              <Text style={[styles.simText, { color: t.textSecondary }]}>Clear simulation</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Group Mode Special Tools */}
        {subMode === 'group' ? (
          <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.cardHead}>
              <MaterialCommunityIcons name="account-group-outline" size={18} color={t.blue} />
              <Text style={[styles.cardTitle, { color: t.textPrimary }]}>Squad Mesh & Tools</Text>
            </View>

            <TextInput
              value={squadCode}
              onChangeText={setSquadCode}
              placeholder="Squad Code (e.g. COORG26)"
              placeholderTextColor={t.textMuted}
              autoCapitalize="characters"
              style={[styles.input, tabular, { marginTop: 10, backgroundColor: t.cardInner, color: t.textPrimary }]}
            />

            <View style={styles.groupBtnRow}>
              <Pressable
                onPress={triggerRollCall}
                style={[styles.groupPill, { backgroundColor: t.emeraldSoft }]}
              >
                <MaterialCommunityIcons name="bullhorn-outline" size={16} color={t.emerald} />
                <Text style={[styles.groupPillText, { color: t.emerald }]}>Roll Call</Text>
              </Pressable>

              <Pressable
                onPress={handleDropRally}
                style={[styles.groupPill, { backgroundColor: t.blueSoft }]}
              >
                <MaterialCommunityIcons name="flag-variant-outline" size={16} color={t.blue} />
                <Text style={[styles.groupPillText, { color: t.blue }]}>Set Rally Pin</Text>
              </Pressable>

              {Platform.OS === 'android' ? (
                <Pressable
                  onPress={() =>
                    void (isRelayActive ? bleMeshService.stopScanning() : bleMeshService.startScanning(true))
                  }
                  style={[
                    styles.groupPill,
                    { backgroundColor: isRelayActive ? t.crimsonSoft : t.cardInner },
                  ]}
                >
                  <MaterialCommunityIcons
                    name="bluetooth"
                    size={16}
                    color={isRelayActive ? t.crimson : t.textPrimary}
                  />
                  <Text
                    style={[
                      styles.groupPillText,
                      { color: isRelayActive ? t.crimson : t.textPrimary },
                    ]}
                  >
                    {isRelayActive ? 'Stop Mesh' : 'Scan Mesh'}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {lastRollCallAt ? (
              <Text style={[styles.statusNote, { color: t.emerald }]}>
                Roll call pinged at {new Date(lastRollCallAt).toLocaleTimeString()} · Separation tether active.
              </Text>
            ) : null}

            {Platform.OS === 'ios' ? (
              <Text style={[styles.statusNote, { color: t.textMuted }]}>
                iOS mode: Nearby PulseTrack users are shown as pins on the live map above.
              </Text>
            ) : null}

            {editingPeerId ? (
              <View style={[styles.nickBox, { backgroundColor: t.cardInner }]}>
                <TextInput
                  value={nickDraft}
                  onChangeText={setNickDraft}
                  placeholder="Enter teammate nickname"
                  placeholderTextColor={t.textMuted}
                  style={[styles.input, { backgroundColor: t.card, color: t.textPrimary }]}
                />
                <View style={styles.groupBtnRow}>
                  <Pressable onPress={() => setEditingPeerId(null)} style={[styles.groupPill, { backgroundColor: t.card }]}>
                    <Text style={[styles.groupPillText, { color: t.textSecondary }]}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setPeerNickname(editingPeerId, nickDraft);
                      setEditingPeerId(null);
                    }}
                    style={[styles.groupPill, { backgroundColor: t.primaryBg }]}
                  >
                    <Text style={[styles.groupPillText, { color: t.primaryText }]}>Save Name</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {peerList.map((peer) => {
              const display = nicknames[peer.peerId] || peer.defaultName;
              return (
                <View key={peer.peerId} style={[styles.peerRow, { backgroundColor: t.cardInner }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.peerName, { color: t.textPrimary }]}>{display}</Text>
                    <Text style={[styles.peerMeta, tabular, { color: t.textMuted }]}>
                      {peer.rssi !== null ? `${peer.rssi} dBm` : 'Nearby'} · {peer.peerId.slice(0, 10)}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      setEditingPeerId(peer.peerId);
                      setNickDraft(display);
                    }}
                    style={[styles.nickChip, { backgroundColor: t.blueSoft }]}
                  >
                    <Text style={[styles.nickChipText, { color: t.blue }]}>Rename</Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        <TelemetryStrip showThresholds />

        <Pressable
          onPress={handleSOS}
          style={({ pressed }) => [
            styles.sosPill,
            { backgroundColor: t.primaryBg },
            cardShadow(t.isDark),
            pressed && { opacity: 0.85 },
          ]}
        >
          <MaterialCommunityIcons name="shield-alert-outline" size={20} color={t.primaryText} />
          <Text style={[styles.sosText, { color: t.primaryText }]}>
            {subMode === 'group' ? 'Squad Emergency SOS' : tr(language, 'manualSos')}
          </Text>
        </Pressable>
      </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  body: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 36, gap: 14 },
  segWrap: { flexDirection: 'row', borderRadius: 18, padding: 5, gap: 6 },
  segBtn: { flex: 1, minHeight: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 13, fontWeight: '700' },
  card: { borderRadius: 24, padding: 18 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  routeInputRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  input: { minHeight: 44, borderRadius: 14, paddingHorizontal: 14, fontSize: 14 },
  goBtn: { minWidth: 64, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  goBtnText: { fontSize: 14, fontWeight: '700' },
  statusNote: { fontSize: 12, lineHeight: 17, marginTop: 10 },
  simBtn: {
    marginTop: 12,
    minHeight: 42,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  simText: { fontSize: 12, fontWeight: '700' },
  simClear: { alignSelf: 'center', paddingVertical: 8 },
  groupBtnRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  groupPill: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  groupPillText: { fontSize: 12, fontWeight: '700' },
  nickBox: { marginTop: 12, borderRadius: 16, padding: 12 },
  peerRow: {
    marginTop: 10,
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  peerName: { fontSize: 14, fontWeight: '700' },
  peerMeta: { fontSize: 11, marginTop: 2 },
  nickChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  nickChipText: { fontSize: 12, fontWeight: '700' },
  sosPill: {
    minHeight: MIN_TOUCH + 8,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sosText: { fontSize: 15, fontWeight: '700' },
});
