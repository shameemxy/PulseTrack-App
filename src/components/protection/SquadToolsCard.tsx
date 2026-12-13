import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, Platform, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useGroupStore } from '../../stores/useGroupStore';
import { useMeshStore } from '../../stores/useMeshStore';
import { bleMeshService } from '../../services/tier3_ble_mesh';
import { getDesignTokens, cardShadow, tabular } from '../../theme/design';

/** Squad code, teammate nicknames, roll call and rally pin. Shown when Group is selected. */
export const SquadToolsCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const coordinates = useEmergencyStore((s) => s.coordinates);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);

  const squadCode = useGroupStore((s) => s.squadCode);
  const setSquadCode = useGroupStore((s) => s.setSquadCode);
  const nicknames = useGroupStore((s) => s.nicknames);
  const setPeerNickname = useGroupStore((s) => s.setPeerNickname);
  const peers = useGroupStore((s) => s.peers);
  const setRallyPoint = useGroupStore((s) => s.setRallyPoint);
  const triggerRollCall = useGroupStore((s) => s.triggerRollCall);
  const lastRollCallAt = useGroupStore((s) => s.lastRollCallAt);
  const isRelayActive = useMeshStore((s) => s.isRelayActive);

  const [editingPeerId, setEditingPeerId] = useState<string | null>(null);
  const [nickDraft, setNickDraft] = useState('');
  const t = getDesignTokens(theme, isStealthMode);

  const handleDropRally = () => {
    if (!hasLocationFix) return;
    setRallyPoint({
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      label: squadCode ? `${squadCode} Rally` : 'Squad Rally Point',
    });
  };

  return (
    <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <View style={styles.head}>
        <MaterialCommunityIcons name="account-group-outline" size={18} color={t.blue} />
        <Text style={[styles.title, { color: t.textPrimary }]}>Squad Mesh & Tools</Text>
      </View>

      <TextInput
        value={squadCode}
        onChangeText={setSquadCode}
        placeholder="Squad Code (e.g. COORG26)"
        placeholderTextColor={t.textMuted}
        autoCapitalize="characters"
        style={[styles.input, tabular, { marginTop: 10, backgroundColor: t.cardInner, color: t.textPrimary }]}
      />

      <View style={styles.btnRow}>
        <Pressable onPress={triggerRollCall} style={[styles.pill, { backgroundColor: t.emeraldSoft }]}>
          <MaterialCommunityIcons name="bullhorn-outline" size={16} color={t.emerald} />
          <Text style={[styles.pillText, { color: t.emerald }]}>Roll Call</Text>
        </Pressable>

        <Pressable onPress={handleDropRally} style={[styles.pill, { backgroundColor: t.blueSoft }]}>
          <MaterialCommunityIcons name="flag-variant-outline" size={16} color={t.blue} />
          <Text style={[styles.pillText, { color: t.blue }]}>Set Rally Pin</Text>
        </Pressable>

        {Platform.OS === 'android' ? (
          <Pressable
            onPress={() =>
              void (isRelayActive ? bleMeshService.stopScanning() : bleMeshService.startScanning(true))
            }
            style={[styles.pill, { backgroundColor: isRelayActive ? t.crimsonSoft : t.cardInner }]}
          >
            <MaterialCommunityIcons
              name="bluetooth"
              size={16}
              color={isRelayActive ? t.crimson : t.textPrimary}
            />
            <Text style={[styles.pillText, { color: isRelayActive ? t.crimson : t.textPrimary }]}>
              {isRelayActive ? 'Stop Mesh' : 'Scan Mesh'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {lastRollCallAt ? (
        <Text style={[styles.note, { color: t.emerald }]}>
          Roll call pinged at {new Date(lastRollCallAt).toLocaleTimeString()} · Separation tether active.
        </Text>
      ) : null}

      {Platform.OS === 'ios' ? (
        <Text style={[styles.note, { color: t.textMuted }]}>
          iOS mode: Nearby PulseTrack users are shown as pins on the live map.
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
          <View style={styles.btnRow}>
            <Pressable onPress={() => setEditingPeerId(null)} style={[styles.pill, { backgroundColor: t.card }]}>
              <Text style={[styles.pillText, { color: t.textSecondary }]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setPeerNickname(editingPeerId, nickDraft);
                setEditingPeerId(null);
              }}
              style={[styles.pill, { backgroundColor: t.primaryBg }]}
            >
              <Text style={[styles.pillText, { color: t.primaryText }]}>Save Name</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {Object.values(peers).map((peer) => {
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
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { borderRadius: 24, padding: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '700' },
  input: { minHeight: 44, borderRadius: 14, paddingHorizontal: 14, fontSize: 14 },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  pill: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  pillText: { fontSize: 12, fontWeight: '700' },
  note: { fontSize: 12, lineHeight: 17, marginTop: 10 },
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
});
