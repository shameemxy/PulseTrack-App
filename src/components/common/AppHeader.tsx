import React, { useState } from 'react';
import { View, Text, Pressable, Share, Alert, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { audioSirenService } from '../../services/audioSiren';
import {
  useLiveShareStore,
  startLiveShare,
  stopLiveShare,
  composeShareMessage,
} from '../../services/liveShareService';
import { hasSeenShareNotice, markShareNoticeSeen, SHARE_PRIVACY_NOTICE } from '../../services/shareMessage';
import { getDesignTokens, pillShadow, tabular, MIN_TOUCH } from '../../theme/design';
import { tr } from '../../i18n/translations';
import { HamburgerMenuModal } from './HamburgerMenuModal';
import type { RootStackParamList } from '../../navigation/RootNavigator';

interface AppHeaderProps {
  title?: string;
  /** Shows the back chevron; hidden automatically when this screen is the stack root. */
  showBack?: boolean;
  showActionPills?: boolean;
}

/**
 * Pre-Phase-5 header (UI_ARCHITECTURE.md 4A): one clean row (logo + title left, wifi · battery · menu right) and
 * two symmetrical pills underneath (Share Tracking · Stealth). bff5315 colours and layout.
 */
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
  const liveShare = useLiveShareStore((s) => s.share);

  const [menuOpen, setMenuOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const sharing = liveShare !== null;
  const t = getDesignTokens(theme, isStealthMode);
  const canGoBack = showBack && navigation.canGoBack();

  const handleToggleStealth = () => {
    const next = !isStealthMode;
    if (next) void audioSirenService.stopSiren();
    setStealthMode(next);
  };

  const openShareSheet = async (message: string) => {
    try {
      await Share.share({ message });
    } catch {
      /* cancelled */
    }
  };

  const handleShareTracking = async () => {
    if (shareBusy) return;
    if (liveShare) {
      Alert.alert('Live tracking is on', 'Your location, battery and network are shared with anyone who has the link.', [
        { text: 'Share Link Again', onPress: () => void openShareSheet(composeShareMessage(liveShare)) },
        {
          text: 'Stop Sharing',
          style: 'destructive',
          onPress: () => {
            setShareBusy(true);
            void stopLiveShare()
              .then((ok) => {
                if (!ok) {
                  Alert.alert(
                    'Stopped on this phone',
                    'Updates have stopped. The server could not be reached to end the link right now, so PulseTrack will end it as soon as you are back online.'
                  );
                }
              })
              .finally(() => setShareBusy(false));
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    // One-line privacy notice before the very first share: the message (unlike the 12 h link) stays in the chat.
    if (!(await hasSeenShareNotice())) {
      const proceed = await new Promise<boolean>((resolve) => {
        Alert.alert('Before you share', SHARE_PRIVACY_NOTICE, [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Share', onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) });
      });
      if (!proceed) return;
      void markShareNoticeSeen();
    }
    setShareBusy(true);
    try {
      const res = await startLiveShare();
      if (!res.ok) {
        Alert.alert(res.reason === 'offline' ? 'You are offline' : 'Live tracking unavailable', res.message);
        return;
      }
      await openShareSheet(res.message);
    } finally {
      setShareBusy(false);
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
          {canGoBack ? (
            <Pressable
              onPress={() => navigation.goBack()}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              hitSlop={6}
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
          <MaterialCommunityIcons
            name={wifiIcon}
            size={17}
            color={wifiColor}
            accessibilityLabel={`Network ${networkQuality}`}
          />
          {batteryLevel !== null ? (
            <Text style={[styles.battText, tabular, { color: t.textSecondary }]}>
              {batteryLevel}%
            </Text>
          ) : null}
          <Pressable
            onPress={() => setMenuOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Open settings menu"
            hitSlop={8}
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
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.pillBtn,
              { backgroundColor: sharing ? t.emeraldSoft : t.card },
              pillShadow(t.isDark),
              (pressed || shareBusy) && { opacity: 0.8 },
            ]}
          >
            <MaterialCommunityIcons
              name={sharing ? 'broadcast' : 'share-variant-outline'}
              size={16}
              color={sharing ? t.emerald : t.textPrimary}
            />
            <Text style={[styles.pillText, { color: sharing ? t.emerald : t.textPrimary }]}>
              {sharing ? tr(language, 'sharingOn') : tr(language, 'shareTracking')}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleToggleStealth}
            accessibilityRole="switch"
            accessibilityState={{ checked: isStealthMode }}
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
            <Text style={[styles.pillText, { color: isStealthMode ? t.emerald : t.textPrimary }]}>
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
  title: { fontSize: 18, fontWeight: '600' },
  rightRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  battText: { fontSize: 12, fontWeight: '500' },
  menuBtn: { padding: 4 },
  pillRow: { flexDirection: 'row', gap: 10 },
  pillBtn: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  pillText: { fontSize: 13, fontWeight: '600' },
});
