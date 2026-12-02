import React, { useState } from 'react';
import { View, Text, Pressable, Share, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { audioSirenService } from '../../services/audioSiren';
import { getDesignTokens, pillShadow, tabular } from '../../theme/design';
import { tr } from '../../i18n/translations';
import { HamburgerMenuModal } from './HamburgerMenuModal';
import type { RootStackParamList } from '../../navigation/RootNavigator';

interface AppHeaderProps {
  title?: string;
  showBack?: boolean;
  showActionPills?: boolean;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  title,
  showBack = false,
  showActionPills = true,
}) => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const networkQuality = useAppStore((s) => s.networkQuality);
  const batteryLevel = useTelemetryStore((s) => s.batteryLevel);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const setStealthMode = useEmergencyStore((s) => s.setStealthMode);
  const familyLink = useEmergencyStore((s) => s.familyLink);
  const coordinates = useEmergencyStore((s) => s.coordinates);
  const hasLocationFix = useEmergencyStore((s) => s.hasLocationFix);

  const [menuOpen, setMenuOpen] = useState(false);
  const t = getDesignTokens(theme, isStealthMode);

  const handleToggleStealth = () => {
    const next = !isStealthMode;
    if (next) void audioSirenService.stopSiren();
    setStealthMode(next);
  };

  const handleShareTracking = async () => {
    const locUrl = hasLocationFix
      ? `https://maps.google.com/?q=${coordinates.latitude},${coordinates.longitude}`
      : 'Acquiring GPS';
    const msg = familyLink
      ? `PulseTrack Live Safety Tracking: ${familyLink}`
      : `PulseTrack Live Location: ${locUrl}`;
    try {
      await Share.share({ message: msg });
    } catch {
      /* cancelled */
    }
  };

  const wifiIcon =
    networkQuality === 'offline'
      ? 'wifi-off'
      : networkQuality === 'weak'
      ? 'wifi-strength-2'
      : 'wifi';
  const wifiColor =
    networkQuality === 'offline'
      ? t.crimson
      : networkQuality === 'weak'
      ? t.amber
      : t.textPrimary;

  return (
    <View style={styles.wrap}>
      <View style={styles.topRow}>
        <View style={styles.leftRow}>
          {showBack ? (
            <Pressable
              onPress={() => navigation.goBack()}
              style={[styles.backBtn, { backgroundColor: t.card }, pillShadow(t.isDark)]}
            >
              <MaterialCommunityIcons name="chevron-left" size={22} color={t.textPrimary} />
            </Pressable>
          ) : (
            <View style={[styles.logoBox, { backgroundColor: t.primaryBg }]}>
              <MaterialCommunityIcons name="pulse" size={18} color={t.primaryText} />
            </View>
          )}
          <Text style={[styles.title, { color: t.textPrimary }]} numberOfLines={1}>
            {title ?? 'PulseTrack'}
          </Text>
        </View>

        <View style={styles.rightRow}>
          <MaterialCommunityIcons name={wifiIcon} size={17} color={wifiColor} />
          {batteryLevel !== null ? (
            <Text style={[styles.battText, tabular, { color: t.textSecondary }]}>
              {batteryLevel}%
            </Text>
          ) : null}
          <Pressable
            onPress={() => setMenuOpen(true)}
            accessibilityLabel="Open settings menu"
            style={styles.menuBtn}
          >
            <MaterialCommunityIcons name="menu" size={24} color={t.textPrimary} />
          </Pressable>
        </View>
      </View>

      {showActionPills ? (
        <View style={styles.pillRow}>
          <Pressable
            onPress={() => void handleShareTracking()}
            style={({ pressed }) => [
              styles.pillBtn,
              { backgroundColor: t.card },
              pillShadow(t.isDark),
              pressed && { opacity: 0.8 },
            ]}
          >
            <MaterialCommunityIcons name="share-variant-outline" size={16} color={t.textPrimary} />
            <Text style={[styles.pillText, { color: t.textPrimary }]}>
              {tr(language, 'shareTracking')}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleToggleStealth}
            style={({ pressed }) => [
              styles.pillBtn,
              { backgroundColor: isStealthMode ? t.emeraldSoft : t.card },
              pillShadow(t.isDark),
              pressed && { opacity: 0.8 },
            ]}
          >
            <MaterialCommunityIcons
              name={isStealthMode ? 'moon-waning-crescent' : 'weather-night'}
              size={16}
              color={isStealthMode ? t.emerald : t.textPrimary}
            />
            <Text
              style={[
                styles.pillText,
                { color: isStealthMode ? t.emerald : t.textPrimary },
              ]}
            >
              {isStealthMode ? tr(language, 'stealthOn') : tr(language, 'stealthOff')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <HamburgerMenuModal
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        onOpenSettings={() => navigation.navigate('Settings')}
        onOpenSurvivalGuide={() => navigation.navigate('SurvivalGuide')}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 10 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  leftRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  rightRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  battText: { fontSize: 12, fontWeight: '600' },
  menuBtn: { padding: 4 },
  pillRow: { flexDirection: 'row', gap: 10 },
  pillBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  pillText: { fontSize: 13, fontWeight: '600' },
});
