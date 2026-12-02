import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import MapView, { Marker, Polyline, Circle, PROVIDER_DEFAULT } from 'react-native-maps';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMeshStore } from '../../stores/useMeshStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useAppStore } from '../../stores/useAppStore';
import { getDesignTokens, cardShadow, tabular } from '../../theme/design';
import type { LatLngPoint } from '../../types';

interface ZoneMapProps {
  height?: number;
  plannedRoute?: LatLngPoint[];
  deviatedRoute?: LatLngPoint[];
  rallyPoint?: (LatLngPoint & { label: string }) | null;
  showNearbyPins?: boolean;
}

export const ZoneMap: React.FC<ZoneMapProps> = ({
  height = 200,
  plannedRoute = [],
  deviatedRoute = [],
  rallyPoint = null,
  showNearbyPins = true,
}) => {
  const mapRef = useRef<MapView>(null);
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const discoveredTrappedNodes = useMeshStore((s) => s.discoveredTrappedNodes);
  const myCoords = useEmergencyStore((s) => s.coordinates);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);
  const nearbyPins = useEmergencyStore((s) => s.nearbyPins);

  const t = getDesignTokens(theme, isStealthMode);

  useEffect(() => {
    if (hasLocationFix && mapRef.current) {
      mapRef.current.animateToRegion(
        {
          latitude: myCoords.latitude,
          longitude: myCoords.longitude,
          latitudeDelta: 0.015,
          longitudeDelta: 0.015,
        },
        450
      );
    }
  }, [hasLocationFix, myCoords.latitude, myCoords.longitude]);

  const handleRecenter = () => {
    if (!hasLocationFix || !mapRef.current) return;
    mapRef.current.animateToRegion(
      {
        latitude: myCoords.latitude,
        longitude: myCoords.longitude,
        latitudeDelta: 0.012,
        longitudeDelta: 0.012,
      },
      350
    );
  };

  if (!hasLocationFix) {
    return (
      <View
        style={[
          styles.container,
          styles.noFixBox,
          { height, backgroundColor: t.card },
          cardShadow(t.isDark),
        ]}
      >
        <MaterialCommunityIcons name="crosshairs-gps" size={24} color={t.textMuted} />
        <Text style={[styles.noFixTitle, { color: t.textPrimary }]}>Acquiring GPS fix...</Text>
        <Text style={[styles.noFixSub, { color: t.textMuted }]}>
          Live location & nearby PulseTrack pins appear automatically once locked.
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { height, backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <MapView
        ref={mapRef}
        provider={PROVIDER_DEFAULT}
        style={StyleSheet.absoluteFill}
        initialRegion={{
          latitude: myCoords.latitude,
          longitude: myCoords.longitude,
          latitudeDelta: 0.015,
          longitudeDelta: 0.015,
        }}
        showsUserLocation
        showsCompass
        userInterfaceStyle={t.isDark ? 'dark' : 'light'}
      >
        {myCoords.accuracy && myCoords.accuracy > 0 ? (
          <Circle
            center={{ latitude: myCoords.latitude, longitude: myCoords.longitude }}
            radius={Math.min(myCoords.accuracy, 150)}
            fillColor="rgba(37, 99, 235, 0.14)"
            strokeColor={t.blue}
            strokeWidth={1}
          />
        ) : null}

        {/* Planned Route (Blue) */}
        {plannedRoute.length > 1 ? (
          <Polyline coordinates={plannedRoute} strokeColor={t.blue} strokeWidth={4} />
        ) : null}

        {/* Actual / Deviated Path (Crimson) */}
        {deviatedRoute.length > 1 ? (
          <Polyline coordinates={deviatedRoute} strokeColor={t.crimson} strokeWidth={3} />
        ) : null}

        {/* Group Rally Point */}
        {rallyPoint ? (
          <Marker
            coordinate={{ latitude: rallyPoint.latitude, longitude: rallyPoint.longitude }}
            title={`Rally: ${rallyPoint.label}`}
            pinColor="#059669"
          />
        ) : null}

        {/* Nearby PulseTrack Users / Incidents from Cloud (works on iOS & Android) */}
        {showNearbyPins &&
          nearbyPins.map((pin) => (
            <Marker
              key={pin.id}
              coordinate={{ latitude: pin.latitude, longitude: pin.longitude }}
              title={`PulseTrack (${pin.status.toUpperCase()})`}
              description={`Mode: ${pin.mode}`}
              pinColor={pin.status === 'active' ? '#DC2626' : '#D97706'}
            />
          ))}

        {/* Android BLE Offline Trapped Nodes */}
        {Object.values(discoveredTrappedNodes).map((node) => (
          <Marker
            key={node.nodeId}
            coordinate={{ latitude: node.latitude, longitude: node.longitude }}
            title={node.victimName}
            description={`BLE Mesh · Battery ${node.batteryPct}%`}
            pinColor="#DC2626"
          />
        ))}
      </MapView>

      <Pressable
        onPress={handleRecenter}
        style={[styles.recenterBtn, { backgroundColor: t.card }]}
      >
        <MaterialCommunityIcons name="crosshairs-gps" size={16} color={t.textPrimary} />
      </Pressable>

      <View style={[styles.coordChip, { backgroundColor: t.card }]}>
        <Text style={[styles.coordText, tabular, { color: t.textPrimary }]}>
          {myCoords.latitude.toFixed(4)}, {myCoords.longitude.toFixed(4)}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderRadius: 24,
    overflow: 'hidden',
  },
  noFixBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 6,
  },
  noFixTitle: { fontSize: 14, fontWeight: '700' },
  noFixSub: { fontSize: 12, textAlign: 'center', lineHeight: 17 },
  recenterBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coordChip: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  coordText: { fontSize: 11, fontWeight: '600' },
});
