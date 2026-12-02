import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, Platform, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { AudioModule } from 'expo-audio';
import { Accelerometer } from 'expo-sensors';
import { isBackendConfigured, env } from '../../config/env';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { getDesignTokens, cardShadow, tabular } from '../../theme/design';

type CheckStatus = 'ok' | 'warn' | 'error' | 'checking';

interface HealthItem {
  key: string;
  label: string;
  detail: string;
  status: CheckStatus;
}

export const ProtectionHealthCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const networkQuality = useAppStore((s) => s.networkQuality);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);
  const coordinates = useEmergencyStore((s) => s.coordinates);
  const batteryLevel = useTelemetryStore((s) => s.batteryLevel);

  const t = getDesignTokens(theme, isStealthMode);

  const [expanded, setExpanded] = useState(false);
  const [checking, setChecking] = useState(false);
  const [gpsOk, setGpsOk] = useState<boolean | null>(null);
  const [micOk, setMicOk] = useState<boolean | null>(null);
  const [accelOk, setAccelOk] = useState<boolean | null>(null);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);

  const runDiagnostics = useCallback(async () => {
    setChecking(true);
    try {
      const [locPerm, micPerm, accelAvail] = await Promise.all([
        Location.getForegroundPermissionsAsync().catch(() => ({ granted: false })),
        AudioModule.getRecordingPermissionsAsync().catch(() => ({ granted: false })),
        Accelerometer.isAvailableAsync().catch(() => false),
      ]);

      setGpsOk(Boolean(locPerm.granted));
      setMicOk(Boolean(micPerm.granted));
      setAccelOk(Boolean(accelAvail));

      if (!isBackendConfigured) {
        setBackendOk(false);
      } else {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 4000);
          const res = await fetch(`${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/`, {
            method: 'HEAD',
            headers: { apikey: env.supabasePublishableKey },
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          setBackendOk(res.status < 500);
        } catch {
          setBackendOk(false);
        }
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics]);

  const gpsAgeSec =
    hasLocationFix && coordinates.timestamp > 0
      ? Math.max(0, Math.round((Date.now() - coordinates.timestamp) / 1000))
      : null;

  const items: HealthItem[] = [
    {
      key: 'gps',
      label: 'GPS Location',
      detail:
        gpsOk === null
          ? 'Checking...'
          : !gpsOk
          ? 'Permission required'
          : hasLocationFix
          ? `Locked · ±${Math.round(coordinates.accuracy ?? 0)}m${gpsAgeSec !== null && gpsAgeSec > 60 ? ' (stale)' : ''}`
          : 'Waiting for satellite fix',
      status:
        gpsOk === null
          ? 'checking'
          : !gpsOk
          ? 'error'
          : hasLocationFix
          ? 'ok'
          : 'warn',
    },
    {
      key: 'mic',
      label: 'Microphone Audio',
      detail:
        micOk === null
          ? 'Checking...'
          : micOk
          ? 'Ready for dB & 10s SOS capture'
          : 'Mic permission not granted',
      status: micOk === null ? 'checking' : micOk ? 'ok' : 'error',
    },
    {
      key: 'accel',
      label: 'Motion Sensor',
      detail:
        accelOk === null
          ? 'Checking...'
          : accelOk
          ? '3-axis accelerometer active'
          : 'Unavailable on this device',
      status: accelOk === null ? 'checking' : accelOk ? 'ok' : 'warn',
    },
    {
      key: 'cloud',
      label: 'Command Center Link',
      detail:
        backendOk === null
          ? 'Pinging backend...'
          : networkQuality === 'offline'
          ? 'Offline — SMS fallback ready'
          : backendOk
          ? `Reachable (${networkQuality.toUpperCase()})`
          : 'Unreachable — check network/.env',
      status:
        backendOk === null
          ? 'checking'
          : networkQuality === 'offline'
          ? 'warn'
          : backendOk
          ? 'ok'
          : 'error',
    },
    {
      key: 'power',
      label: 'Power & Platform',
      detail: `${batteryLevel !== null ? `${batteryLevel}% battery` : 'Battery --'} · ${
        Platform.OS === 'ios' ? 'iOS Core Mode' : 'Android Native'
      }`,
      status: batteryLevel !== null && batteryLevel < 20 ? 'warn' : 'ok',
    },
  ];

  const errorCount = items.filter((i) => i.status === 'error').length;
  const warnCount = items.filter((i) => i.status === 'warn').length;

  const overall =
    checking
      ? { label: 'CHECKING', fg: t.blue, bg: t.blueSoft }
      : errorCount > 0
      ? { label: `${errorCount} ISSUE${errorCount > 1 ? 'S' : ''}`, fg: t.crimson, bg: t.crimsonSoft }
      : warnCount > 0
      ? { label: 'PARTIAL', fg: t.amber, bg: t.amberSoft }
      : { label: 'ALL READY', fg: t.emerald, bg: t.emeraldSoft };

  const dotColor = (st: CheckStatus) => {
    if (st === 'ok') return t.emerald;
    if (st === 'warn') return t.amber;
    if (st === 'error') return t.crimson;
    return t.blue;
  };

  return (
    <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <Pressable onPress={() => setExpanded((e) => !e)} style={styles.headerRow}>
        <View style={[styles.iconBox, { backgroundColor: overall.bg }]}>
          <MaterialCommunityIcons
            name={errorCount > 0 ? 'shield-alert-outline' : 'shield-check-outline'}
            size={18}
            color={overall.fg}
          />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.title, { color: t.textPrimary }]}>Protection Health Monitor</Text>
          <Text style={[styles.sub, { color: t.textMuted }]}>
            {expanded ? 'Tap to collapse diagnostics' : 'GPS · Mic · Sensors · Command Center'}
          </Text>
        </View>
        <View style={[styles.pill, { backgroundColor: overall.bg }]}>
          <Text style={[styles.pillText, { color: overall.fg }]}>{overall.label}</Text>
        </View>
        <MaterialCommunityIcons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={t.textMuted}
        />
      </Pressable>

      {/* Compact inline status dots when collapsed */}
      {!expanded ? (
        <View style={styles.compactRow}>
          {items.map((item) => (
            <View key={item.key} style={[styles.compactChip, { backgroundColor: t.cardInner }]}>
              <View style={[styles.dot, { backgroundColor: dotColor(item.status) }]} />
              <Text style={[styles.compactLabel, { color: t.textSecondary }]} numberOfLines={1}>
                {item.label.split(' ')[0]}
              </Text>
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.list}>
          {items.map((item) => (
            <View key={item.key} style={[styles.itemRow, { backgroundColor: t.cardInner }]}>
              <View style={[styles.dot, { backgroundColor: dotColor(item.status) }]} />
              <View style={styles.flex}>
                <Text style={[styles.itemLabel, { color: t.textPrimary }]}>{item.label}</Text>
                <Text style={[styles.itemDetail, tabular, { color: t.textSecondary }]}>
                  {item.detail}
                </Text>
              </View>
            </View>
          ))}

          <Pressable
            disabled={checking}
            onPress={() => void runDiagnostics()}
            style={({ pressed }) => [
              styles.recheckBtn,
              { backgroundColor: t.cardInner },
              pressed && { opacity: 0.75 },
            ]}
          >
            <MaterialCommunityIcons name="refresh" size={15} color={t.blue} />
            <Text style={[styles.recheckText, { color: t.blue }]}>
              {checking ? 'Running health checks...' : 'Re-run Health Check'}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { borderRadius: 24, padding: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 14, fontWeight: '700' },
  sub: { fontSize: 11, marginTop: 2 },
  pill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8 },
  pillText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  compactRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  compactChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
  },
  compactLabel: { fontSize: 11, fontWeight: '600' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  list: { marginTop: 12, gap: 8 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  itemLabel: { fontSize: 13, fontWeight: '700' },
  itemDetail: { fontSize: 11, marginTop: 2 },
  recheckBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 10,
    marginTop: 2,
  },
  recheckText: { fontSize: 12, fontWeight: '700' },
});
