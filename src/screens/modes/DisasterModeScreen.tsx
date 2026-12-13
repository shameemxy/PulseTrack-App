import React from 'react';
import { View, Text, Pressable, ScrollView, Platform, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppHeader } from '../../components/common/AppHeader';
import { TelemetryStrip } from '../../components/emergency/TelemetryStrip';
import { ZoneMap } from '../../components/safe/ZoneMap';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useMeshStore } from '../../stores/useMeshStore';
import { executeTier1Alert } from '../../services/tier1_internet';
import { audioSirenService } from '../../services/audioSiren';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../../theme/design';
import type { RootStackParamList } from '../../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'DisasterMode'>;

export const DisasterModeScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const isSirenRinging = useEmergencyStore((s) => s.isSirenRinging);
  const nearbyPins = useEmergencyStore((s) => s.nearbyPins);
  const relayedCount = useMeshStore((s) => s.relayedPacketsCount);
  const t = getDesignTokens(theme, isStealthMode);

  const handleSOS = () => {
    void executeTier1Alert('DISASTER_SOS');
    if (!isStealthMode) audioSirenService.scheduleSirenAfterAutoClip();
    navigation.navigate('VictimDashboard');
  };

  const toggleSiren = () => {
    if (isSirenRinging) {
      void audioSirenService.stopSiren();
    } else {
      void audioSirenService.startSiren();
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <AppHeader title="Disaster Response" showBack showActionPills />

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {/* Mesh Relay / Nearby Beacons Card (exact match to PulseTrackWeb SafeUI) */}
        <View style={[styles.meshCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.flex}>
            <View style={styles.meshHead}>
              <MaterialCommunityIcons name="lan" size={15} color={t.blue} />
              <Text style={[styles.meshTag, { color: t.blue }]}>
                {Platform.OS === 'android' ? 'MESH RELAY ACTIVE' : 'NEARBY LIVE PINS'}
              </Text>
            </View>
            <Text style={[styles.meshSub, { color: t.textSecondary }]}>
              {Platform.OS === 'android'
                ? 'Your Android device is routing offline BLE packets & cloud pins.'
                : 'Showing active nearby PulseTrack users on live map.'}
            </Text>
          </View>
          <View style={[styles.countBox, { backgroundColor: t.cardInner }]}>
            <Text style={[styles.countVal, tabular, { color: t.textPrimary }]}>
              {Platform.OS === 'android' ? relayedCount + nearbyPins.length : nearbyPins.length}
            </Text>
          </View>
        </View>

        {/* Medium Tactical Map (210px per PRD) */}
        <ZoneMap height={210} showNearbyPins />

        {/* Live Telemetry & High-Sensitivity Thresholds */}
        <TelemetryStrip showThresholds />

        {/* 3000Hz Siren Control Card */}
        <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={[styles.cardTitle, { color: t.textPrimary }]}>3000Hz Rescue Siren</Text>
              <Text style={[styles.cardSub, { color: t.textSecondary }]}>
                {isStealthMode
                  ? 'Muted while Stealth Mode is enabled.'
                  : 'Penetrating offline acoustic tone through loudspeaker.'}
              </Text>
            </View>
            <Pressable
              disabled={isStealthMode}
              onPress={toggleSiren}
              style={[
                styles.sirenBtn,
                { backgroundColor: isSirenRinging ? t.crimson : t.primaryBg },
                isStealthMode && { opacity: 0.35 },
              ]}
            >
              <MaterialCommunityIcons
                name={isSirenRinging ? 'volume-off' : 'volume-high'}
                size={18}
                color={isSirenRinging ? '#FFFFFF' : t.primaryText}
              />
              <Text
                style={[
                  styles.sirenText,
                  { color: isSirenRinging ? '#FFFFFF' : t.primaryText },
                ]}
              >
                {isSirenRinging ? 'Stop' : 'Sound'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Pinned Hybrid RAG Survival Assistant */}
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

        <Pressable
          onPress={handleSOS}
          style={({ pressed }) => [
            styles.sosPill,
            { backgroundColor: t.crimson },
            cardShadow(t.isDark),
            pressed && { opacity: 0.85 },
          ]}
        >
          <MaterialCommunityIcons name="shield-alert-outline" size={20} color="#FFFFFF" />
          <Text style={styles.sosText}>Trigger Disaster SOS</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  body: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 36, gap: 14 },
  meshCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 24,
    padding: 18,
  },
  meshHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meshTag: { fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  meshSub: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  countBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countVal: { fontSize: 18, fontWeight: '700' },
  card: { borderRadius: 24, padding: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBox: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  sirenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  sirenText: { fontSize: 13, fontWeight: '700' },
  sosPill: {
    minHeight: MIN_TOUCH + 8,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sosText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
