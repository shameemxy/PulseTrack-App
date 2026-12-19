import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, Switch, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CollapsibleCard } from './CollapsibleCard';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { geocodeDestination, fetchRoadRoute, type PlaceSuggestion } from '../../services/routing';
import { routeWatchdog, type WatchdogStatus } from '../../services/routeWatchdog';
import { destinationPoint } from '../../services/routeGeometry';
import { DestinationSearch } from './DestinationSearch';
import { getDesignTokens, ON_FILL, tabular } from '../../theme/design';
import type { LatLngPoint } from '../../types';

const SIM_DRIFT_M = 400;
const DEMO_ROUTE_LENGTH_M = 2000;
/** Fallback start (Mangalore) when no GPS fix exists yet, e.g. indoors on first launch. */
const FALLBACK_START: LatLngPoint = { latitude: 12.9141, longitude: 74.856 };

export const RouteWatchdogCard: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const theme = useAppStore((s) => s.theme);
  const watchdog = useAppStore((s) => s.watchdog);
  const setWatchdog = useAppStore((s) => s.setWatchdog);
  const demoToolsEnabled = useAppStore((s) => s.demoToolsEnabled);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const coordinates = useEmergencyStore((s) => s.coordinates);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);
  const setRouteContext = useEmergencyStore((s) => s.setRouteContext);
  const routeDeviationM = useTelemetryStore((s) => s.routeDeviationM);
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

  /** Routes to a chosen suggestion, or (no argument) geocodes whatever was typed. */
  const handleSetRoute = async (picked?: PlaceSuggestion) => {
    if (routingBusy || (!picked && !destInput.trim())) return;
    setRoutingBusy(true);
    setRouteNote('Finding route...');
    try {
      const place = picked
        ? { label: picked.title, latitude: picked.latitude, longitude: picked.longitude }
        : await geocodeDestination(destInput);
      if (!place) {
        setRouteNote('Place not found. Try a city or landmark name (e.g. Mangalore Junction).');
        return;
      }
      const road = await fetchRoadRoute(currentStart(), {
        latitude: place.latitude,
        longitude: place.longitude,
      });
      if (!road) {
        // Never arm on a straight line: it can sit far from the real road and cause false alerts.
        setRouteNote('Road route unavailable right now, so the watchdog was not armed. Check your connection and try again.');
        return;
      }
      setRouteNote(null);
      setWatchdog({ enabled: true });
      routeWatchdog.arm(road.full, road.reduced, place.label);
      setRouteContext({
        startLabel: 'Trip Origin',
        destinationLabel: place.label,
        plannedRoute: road.reduced,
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
  const simDriftM = Math.max(SIM_DRIFT_M, Math.ceil(routeDeviationM * 1.25));
  const handleSimulateDrift = () => {
    if (!watchdog.enabled) setWatchdog({ enabled: true });
    if (!routeWatchdog.getStatus().armed) {
      const start = currentStart();
      const demoRoute = [start, destinationPoint(start, 45, DEMO_ROUTE_LENGTH_M)];
      routeWatchdog.arm(demoRoute, demoRoute, 'Demo route (2 km)');
      setRouteContext({
        startLabel: 'Demo Origin',
        destinationLabel: 'Demo route (2 km)',
        plannedRoute: demoRoute,
        deviatedRoute: [],
      });
    }
    setRouteNote(null);
    routeWatchdog.simulateDrift(simDriftM);
  };

  const showDemo = demoToolsEnabled;

  return (
    <CollapsibleCard
      title="Route Watchdog"
      subtitle={
        watchdog.enabled
          ? wd.armed
            ? `${wd.state === 'approaching' ? 'Approaching route' : 'Armed'} · ${wd.destinationLabel}`
            : 'On · set a destination'
          : 'Off'
      }
      icon="map-marker-path"
      embedded={embedded}
      right={
        <Switch
          value={watchdog.enabled}
          onValueChange={handleToggle}
          trackColor={{ false: t.switchOff, true: t.switchOn }}
          thumbColor={ON_FILL}
          accessibilityLabel="Route Watchdog"
        />
      }
    >
      <DestinationSearch
        t={t}
        value={destInput}
        onChangeText={setDestInput}
        onSelect={(place) => void handleSetRoute(place)}
        onSubmit={() => void handleSetRoute()}
        bias={hasLocationFix ? { latitude: coordinates.latitude, longitude: coordinates.longitude } : null}
        busy={routingBusy}
      />
      {wd.armed && !routeNote && wd.readout ? (
        <Text style={[styles.readout, tabular, { color: wd.state === 'alerted' ? t.crimson : t.textPrimary }]}>
          {wd.readout}
        </Text>
      ) : null}
      <Text style={[styles.note, { color: t.textSecondary }]}>{routeNote ?? wd.message}</Text>

      {showDemo ? (
        <>
          <Pressable onPress={handleSimulateDrift} style={[styles.simBtn, { backgroundColor: t.amberSoft }]}>
            <MaterialCommunityIcons name="alert-decagram-outline" size={16} color={t.amber} />
            <Text style={[styles.simText, { color: t.amber }]} numberOfLines={1}>
              Demo: simulate {simDriftM} m drift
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
  readout: { fontSize: 13, fontWeight: '600', marginTop: 12 },
  note: { fontSize: 12, fontWeight: '400', lineHeight: 17, marginTop: 8 },
  simBtn: {
    marginTop: 12,
    minHeight: 44,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  simText: { fontSize: 12, fontWeight: '600' },
  simClear: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
});
