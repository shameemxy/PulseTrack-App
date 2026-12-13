import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, Switch, ActivityIndicator, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CollapsibleCard } from './CollapsibleCard';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { geocodeDestination, fetchRoadRoute } from '../../services/routing';
import { routeWatchdog, type WatchdogStatus } from '../../services/routeWatchdog';
import { destinationPoint } from '../../services/routeGeometry';
import { getDesignTokens } from '../../theme/design';
import type { LatLngPoint } from '../../types';

const SIM_DRIFT_M = 400;
const DEMO_ROUTE_LENGTH_M = 2000;
/** Fallback start (Mangalore) when no GPS fix exists yet, e.g. indoors on first launch. */
const FALLBACK_START: LatLngPoint = { latitude: 12.9141, longitude: 74.856 };

export const RouteWatchdogCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const watchdog = useAppStore((s) => s.watchdog);
  const setWatchdog = useAppStore((s) => s.setWatchdog);
  const demoToolsEnabled = useAppStore((s) => s.demoToolsEnabled);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const coordinates = useEmergencyStore((s) => s.coordinates);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);
  const setRouteContext = useEmergencyStore((s) => s.setRouteContext);
  const t = getDesignTokens(theme, isStealthMode);

  const [destInput, setDestInput] = useState('');
  const [routingBusy, setRoutingBusy] = useState(false);
  const [routeNote, setRouteNote] = useState<string | null>(null);
  const [wd, setWd] = useState<WatchdogStatus>(routeWatchdog.getStatus());

  useEffect(() => routeWatchdog.subscribe(setWd), []);

  const currentStart = (): LatLngPoint =>
    hasLocationFix ? { latitude: coordinates.latitude, longitude: coordinates.longitude } : FALLBACK_START;

  const handleToggle = (enabled: boolean) => {
    setWatchdog({ enabled });
    if (!enabled) {
      routeWatchdog.disarm();
      setRouteContext(null);
      setRouteNote(null);
    }
  };

  const handleSetRoute = async () => {
    if (!destInput.trim() || routingBusy) return;
    setRoutingBusy(true);
    setRouteNote('Finding route...');
    try {
      const place = await geocodeDestination(destInput);
      if (!place) {
        setRouteNote('Place not found. Try a city or landmark name (e.g. Mangalore Junction).');
        return;
      }
      const path = await fetchRoadRoute(currentStart(), {
        latitude: place.latitude,
        longitude: place.longitude,
      });
      setRouteNote(null);
      setWatchdog({ enabled: true });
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
   * Demo / verification: feeds a point exactly 400 m perpendicular to the planned route through the SAME
   * watchdog path as live GPS (point-to-segment + Haversine, 2-fix confirmation, 15 s check-in). With no
   * destination it arms a labelled 2 km demo route first so it can be shown indoors.
   */
  const handleSimulateDrift = () => {
    if (!watchdog.enabled) setWatchdog({ enabled: true });
    if (!routeWatchdog.getStatus().armed) {
      const start = currentStart();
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

  const showDemo = __DEV__ || demoToolsEnabled;

  return (
    <CollapsibleCard
      title="Route Watchdog"
      subtitle={
        watchdog.enabled
          ? wd.armed
            ? `Armed · ${wd.destinationLabel}`
            : 'On · set a destination'
          : 'Off'
      }
      icon="map-marker-path"
      right={
        <Switch
          value={watchdog.enabled}
          onValueChange={handleToggle}
          trackColor={{ false: t.switchOff, true: t.switchOn }}
          thumbColor="#FFFFFF"
        />
      }
    >
      <View style={[styles.segWrap, { backgroundColor: t.cardInner }]}>
        {(['solo', 'group'] as const).map((m) => {
          const active = watchdog.subMode === m;
          return (
            <Pressable
              key={m}
              onPress={() => setWatchdog({ subMode: m })}
              style={[styles.segBtn, active && { backgroundColor: t.primaryBg }]}
            >
              <Text style={[styles.segText, { color: active ? t.primaryText : t.textSecondary }]}>
                {m === 'solo' ? 'Solo Travel' : 'Group Travel'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.inputRow}>
        <TextInput
          value={destInput}
          onChangeText={setDestInput}
          placeholder="Enter destination (e.g. Mangalore Airport)"
          placeholderTextColor={t.textMuted}
          returnKeyType="go"
          onSubmitEditing={() => void handleSetRoute()}
          style={[styles.input, { backgroundColor: t.cardInner, color: t.textPrimary }]}
        />
        <Pressable onPress={() => void handleSetRoute()} style={[styles.goBtn, { backgroundColor: t.primaryBg }]}>
          {routingBusy ? (
            <ActivityIndicator size="small" color={t.primaryText} />
          ) : (
            <Text style={[styles.goText, { color: t.primaryText }]}>Set</Text>
          )}
        </Pressable>
      </View>
      <Text style={[styles.note, { color: t.textSecondary }]}>{routeNote ?? wd.message}</Text>

      {showDemo ? (
        <>
          <Pressable onPress={handleSimulateDrift} style={[styles.simBtn, { backgroundColor: t.amberSoft }]}>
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
        </>
      ) : null}
    </CollapsibleCard>
  );
};

const styles = StyleSheet.create({
  segWrap: { flexDirection: 'row', borderRadius: 16, padding: 4, gap: 4 },
  segBtn: { flex: 1, minHeight: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 13, fontWeight: '700' },
  inputRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  input: { flex: 1, minHeight: 44, borderRadius: 14, paddingHorizontal: 14, fontSize: 14 },
  goBtn: { minWidth: 64, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  goText: { fontSize: 14, fontWeight: '700' },
  note: { fontSize: 12, lineHeight: 17, marginTop: 10 },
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
});
