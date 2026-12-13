import React from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AppHeader } from '../components/common/AppHeader';
import { ProtectionHealthCard } from '../components/common/ProtectionHealthCard';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { useProfileStore } from '../stores/useProfileStore';
import { getDesignTokens, cardShadow } from '../theme/design';
import { tr } from '../i18n/translations';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'ModeHub'>;

export const ModeHubScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const highSensitivity = useAppStore((s) => s.highSensitivity);
  const watchdog = useAppStore((s) => s.watchdog);
  const isEmergencyActive = useEmergencyStore((s) => s.isEmergencyActive);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const fullName = useProfileStore((s) => s.fullName);
  const phoneNumber = useProfileStore((s) => s.phoneNumber);
  const contactsCount = useProfileStore((s) => s.contacts.length);

  const t = getDesignTokens(theme, isStealthMode);

  const protectionSummary = [
    highSensitivity ? 'High-Sensitivity ON' : null,
    watchdog.enabled ? `Route Watchdog · ${watchdog.subMode === 'group' ? 'Group' : 'Solo'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <AppHeader title={tr(language, 'statusSafe')} showActionPills />

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {isEmergencyActive ? (
          <Pressable
            onPress={() => navigation.navigate('VictimDashboard')}
            style={[styles.activeBanner, { backgroundColor: t.crimson }, cardShadow(t.isDark)]}
          >
            <MaterialCommunityIcons name="broadcast" size={22} color="#FFFFFF" />
            <View style={styles.flex}>
              <Text style={styles.activeTitle}>ACTIVE SOS BEACON RUNNING</Text>
              <Text style={styles.activeSub}>Tap to open Emergency Alert Console</Text>
            </View>
            <MaterialCommunityIcons name="chevron-right" size={22} color="#FFFFFF" />
          </Pressable>
        ) : null}

        {/* Live Protection Health Monitor */}
        <ProtectionHealthCard />

        {/* Single entry into the unified Protection screen */}
        <Pressable
          onPress={() => navigation.navigate('Protection')}
          style={({ pressed }) => [
            styles.modeCard,
            { backgroundColor: t.card },
            cardShadow(t.isDark),
            pressed && { opacity: 0.85 },
          ]}
        >
          <View style={[styles.modeIcon, { backgroundColor: t.emeraldSoft }]}>
            <MaterialCommunityIcons name="shield-check-outline" size={24} color={t.emerald} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.modeTag, { color: t.emerald }]}>LIVE PROTECTION</Text>
            <Text style={[styles.modeTitle, { color: t.textPrimary }]}>Protection</Text>
            <Text style={[styles.modeDesc, { color: t.textSecondary }]}>
              {protectionSummary ||
                'SOS, motion & audio monitoring, route watchdog, high-sensitivity disaster mode and India emergency dialer.'}
            </Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={22} color={t.textMuted} />
        </Pressable>

        <View style={styles.quickRow}>
          <Pressable
            onPress={() => navigation.navigate('SurvivalGuide')}
            style={({ pressed }) => [
              styles.quickCard,
              { backgroundColor: t.card },
              cardShadow(t.isDark),
              pressed && { opacity: 0.85 },
            ]}
          >
            <View style={[styles.smallIcon, { backgroundColor: t.blueSoft }]}>
              <MaterialCommunityIcons name="book-open-page-variant-outline" size={18} color={t.blue} />
            </View>
            <Text style={[styles.quickTitle, { color: t.textPrimary }]}>Survival Assistant</Text>
            <Text style={[styles.quickSub, { color: t.textMuted }]}>Offline + Online RAG</Text>
          </Pressable>

          <Pressable
            onPress={() => navigation.navigate('Settings')}
            style={({ pressed }) => [
              styles.quickCard,
              { backgroundColor: t.card },
              cardShadow(t.isDark),
              pressed && { opacity: 0.85 },
            ]}
          >
            <View style={[styles.smallIcon, { backgroundColor: t.emeraldSoft }]}>
              <MaterialCommunityIcons name="card-account-details-outline" size={18} color={t.emerald} />
            </View>
            <Text style={[styles.quickTitle, { color: t.textPrimary }]}>Medical Card</Text>
            <Text style={[styles.quickSub, { color: t.textMuted }]} numberOfLines={1}>
              {contactsCount} ICE · {phoneNumber || fullName || 'Edit'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  body: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 36, gap: 14 },
  activeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 22,
    padding: 16,
  },
  activeTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', letterSpacing: 0.4 },
  activeSub: { color: 'rgba(255,255,255,0.88)', fontSize: 12, marginTop: 2 },
  sectionLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 1, paddingLeft: 4 },
  modeList: { gap: 12 },
  modeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 24,
    padding: 18,
  },
  modeIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTag: { fontSize: 10, fontWeight: '800', letterSpacing: 0.9 },
  modeTitle: { fontSize: 17, fontWeight: '700', marginTop: 2, letterSpacing: -0.2 },
  modeDesc: { fontSize: 12, lineHeight: 18, marginTop: 4 },
  quickRow: { flexDirection: 'row', gap: 12, marginTop: 4 },
  quickCard: { flex: 1, borderRadius: 22, padding: 16, gap: 4 },
  smallIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  quickTitle: { fontSize: 14, fontWeight: '700' },
  quickSub: { fontSize: 12 },
});
