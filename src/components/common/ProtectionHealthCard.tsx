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
import { useAudioMonitorState } from '../../services/audioMonitor';
import { getDesignTokens, tabular, MIN_TOUCH, TYPE } from '../../theme/design';

type CheckStatus = 'ok' | 'warn' | 'error' | 'checking';

interface HealthItem {
  key: string;
  label: string;
  detail: string;
  status: CheckStatus;
}

/**
 * Protection health diagnostics, rendered as one expandable row INSIDE the Protection hero card
 * (ProtectionArmedCard). It has no surface of its own, so the screen never shows two stacked shield cards.
 * Colours are the bff5315 semantics: emerald ok, amber warn, crimson error, blue checking.
 */
export const ProtectionHealthCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const networkQuality = useAppStore((s) => s.networkQuality);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);
  const coordinates = useEmergencyStore((s) => s.coordinates);
  const batteryLevel = useTelemetryStore((s) => s.batteryLevel);
  const protectionArmed = useAppStore((s) => s.protectionArmed);
  const isEmergencyActive = useEmergencyStore((s) => s.isEmergencyActive);
  const isSirenRinging = useEmergencyStore((s) => s.isSirenRinging);
  const micState = useAudioMonitorState();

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

  // Reports what the live audio monitor is actually doing, not just whether permission was granted.
  const micItem = (): HealthItem => {
    const base = { key: 'mic', label: 'Microphone Audio' };
    if (micOk === null) return { ...base, detail: 'Checking...', status: 'checking' };
    if (!micOk || micState === 'denied') return { ...base, detail: 'Mic permission not granted', status: 'error' };
    if (!protectionArmed) return { ...base, detail: 'Paused (protection disarmed)', status: 'warn' };
    if (isEmergencyActive) return { ...base, detail: 'In use by SOS recorder', status: 'ok' };
    if (isSirenRinging) return { ...base, detail: 'Meter paused while siren sounds', status: 'ok' };
    if (micState === 'running') return { ...base, detail: 'Live dB meter running · SOS capture ready', status: 'ok' };
    if (micState === 'stalled') return { ...base, detail: 'Mic meter stalled — restarting', status: 'warn' };
    if (micState === 'off') return { ...base, detail: 'Mic monitor not running', status: 'warn' };
    // 'starting': the recorder has not delivered a real metering sample yet.
    return { ...base, detail: 'Starting mic meter...', status: 'checking' };
  };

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
    micItem(),
    {
      key: 'accel',
      label: 'Motion Sensor',
      detail:
        accelOk === null
          ? 'Checking...'
          : !accelOk
          ? 'Unavailable on this device'
          : !protectionArmed
          ? 'Paused (protection disarmed)'
          : '3-axis accelerometer active',
      status: accelOk === null ? 'checking' : !accelOk || !protectionArmed ? 'warn' : 'ok',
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
  const pendingCount = items.filter((i) => i.status === 'checking').length;
  const okCount = items.filter((i) => i.status === 'ok').length;

  // ALL READY only when every check is genuinely ok: a mic meter that is still 'starting' (or any pending check)
  // keeps the badge at CHECKING, so it can never contradict "AUDIO PEAK -- dB STARTING…" on the hero card.
  const overall =
    checking || (pendingCount > 0 && errorCount === 0 && warnCount === 0)
      ? { label: 'CHECKING', fg: t.blue, bg: t.blueSoft }
      : errorCount > 0
      ? { label: `${errorCount} ISSUE${errorCount > 1 ? 'S' : ''}`, fg: t.crimson, bg: t.crimsonSoft }
      : warnCount > 0
      ? { label: 'PARTIAL', fg: t.amber, bg: t.amberSoft }
      : { label: 'ALL READY', fg: t.emerald, bg: t.emeraldSoft };

  // bff5315 dot colours.
  const dotStyle = (st: CheckStatus) => {
    if (st === 'ok') return { backgroundColor: t.emerald };
    if (st === 'warn') return { backgroundColor: t.amber };
    if (st === 'error') return { backgroundColor: t.crimson };
    return { backgroundColor: t.blue };
  };

  return (
    <View>
      <Pressable
        onPress={() => setExpanded((e) => !e)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`Protection health: ${overall.label}. ${items
          .map((i) => `${i.label} ${i.status}`)
          .join(', ')}`}
        style={({ pressed }) => [styles.row, { backgroundColor: t.cardInner }, pressed && styles.pressed]}
      >
        <View style={styles.flex}>
          <Text style={[styles.label, { color: t.textMuted }]} numberOfLines={1}>
            PROTECTION HEALTH
          </Text>
          {/* Dots + a fixed-length count: nothing here can truncate on a 375 px screen. */}
          <View style={styles.dotRow}>
            {items.map((item) => (
              <View key={item.key} style={[styles.dot, dotStyle(item.status)]} />
            ))}
            <Text style={[styles.dotHint, tabular, { color: t.textMuted }]}>
              {okCount}/{items.length} OK
            </Text>
          </View>
        </View>
        <View style={[styles.pill, { backgroundColor: overall.bg }]}>
          <Text style={[styles.pillText, { color: overall.fg }]}>{overall.label}</Text>
        </View>
        <MaterialCommunityIcons name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color={t.textMuted} />
      </Pressable>

      {expanded ? (
        <View style={styles.list}>
          {items.map((item) => (
            <View key={item.key} style={[styles.itemRow, { backgroundColor: t.cardInner }]}>
              <View style={[styles.dot, dotStyle(item.status)]} />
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
            accessibilityRole="button"
            style={({ pressed }) => [styles.recheckBtn, { backgroundColor: t.cardInner }, pressed && styles.pressed]}
          >
            <MaterialCommunityIcons name="refresh" size={15} color={t.blue} />
            <Text style={[styles.recheckText, { color: t.blue }]}>
              {checking ? 'Running health checks...' : 'Re-run Health Check'}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: MIN_TOUCH,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  label: { ...TYPE.micro },
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
  dotHint: { fontSize: 12, fontWeight: '400', marginLeft: 4 },
  pill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  pillText: { ...TYPE.pill },
  dot: { width: 7, height: 7, borderRadius: 4 },
  list: { marginTop: 8, gap: 8 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  itemLabel: { fontSize: 13, fontWeight: '600' },
  itemDetail: { fontSize: 11, fontWeight: '400', marginTop: 2 },
  recheckBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    minHeight: MIN_TOUCH,
    marginTop: 2,
  },
  recheckText: { fontSize: 12, fontWeight: '600' },
});
