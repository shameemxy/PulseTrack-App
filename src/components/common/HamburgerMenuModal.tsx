import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  TextInput,
  Linking,
  Alert,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAppStore } from '../../stores/useAppStore';
import { useProfileStore } from '../../stores/useProfileStore';
import { useTelemetryStore } from '../../stores/useTelemetryStore';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../../theme/design';
import { LANGUAGES, tr } from '../../i18n/translations';
import { hasSafePin, setSafePin } from '../../services/safePin';

const HOTLINES = [
  { label: 'National Emergency', num: '112' },
  { label: 'Police', num: '100' },
  { label: 'Fire & Rescue', num: '101' },
  { label: 'Ambulance', num: '108' },
  { label: 'Disaster Mgmt', num: '1078' },
  { label: 'Women Helpline', num: '1091' },
];

interface HamburgerMenuModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenSurvivalGuide: () => void;
}

export const HamburgerMenuModal: React.FC<HamburgerMenuModalProps> = ({
  visible,
  onClose,
  onOpenSettings,
  onOpenSurvivalGuide,
}) => {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const networkQuality = useAppStore((s) => s.networkQuality);
  const duressEnabled = useAppStore((s) => s.duressEnabled);
  const setDuressEnabled = useAppStore((s) => s.setDuressEnabled);

  const fullName = useProfileStore((s) => s.fullName);
  const phoneNumber = useProfileStore((s) => s.phoneNumber);
  const bloodGroup = useProfileStore((s) => s.bloodGroup);
  const contactsCount = useProfileStore((s) => s.contacts.length);
  const resetSession = useProfileStore((s) => s.resetSession);
  const batteryLevel = useTelemetryStore((s) => s.batteryLevel);

  const [pinDraft, setPinDraft] = useState('');
  const [pinSaved, setPinSaved] = useState(false);
  const t = getDesignTokens(theme);

  useEffect(() => {
    if (visible) void hasSafePin().then(setPinSaved);
  }, [visible]);

  const handleDuressToggle = (enabled: boolean) => {
    if (!enabled) {
      setDuressEnabled(false);
      return;
    }
    if (!pinSaved) {
      Alert.alert('Set your Safe PIN first', 'Enter a 4-digit Safe PIN below, then turn this on.');
      return;
    }
    setDuressEnabled(true);
  };

  const handlePinChange = (txt: string) => {
    const clean = txt.replace(/[^0-9]/g, '').slice(0, 4);
    setPinDraft(clean);
    if (clean.length === 4) {
      void setSafePin(clean).then((ok) => {
        if (!ok) return;
        setPinSaved(true);
        setPinDraft('');
        Alert.alert('Safe PIN saved', 'Only this PIN will genuinely cancel an active SOS.');
      });
    }
  };

  const handleSignOut = () => {
    Alert.alert('Switch Phone Number?', 'You will return to the Phone Login & Profile setup screen.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Switch Account',
        style: 'destructive',
        onPress: () => {
          onClose();
          resetSession();
        },
      },
    ]);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
        <View style={styles.header}>
          <Text style={[styles.headerTitle, { color: t.textPrimary }]}>{tr(language, 'settings')}</Text>
          <Pressable
            onPress={onClose}
            style={[styles.closeBtn, { backgroundColor: t.card }, cardShadow(t.isDark)]}
          >
            <MaterialCommunityIcons name="close" size={20} color={t.textPrimary} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {/* Profile Summary Card */}
          <Pressable
            onPress={() => {
              onClose();
              onOpenSettings();
            }}
            style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}
          >
            <View style={styles.row}>
              <View style={[styles.avatar, { backgroundColor: t.primaryBg }]}>
                <MaterialCommunityIcons name="account-outline" size={22} color={t.primaryText} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.cardTitle, { color: t.textPrimary }]}>
                  {fullName || 'Complete Medical Card'}
                </Text>
                <Text style={[styles.cardSub, tabular, { color: t.textSecondary }]}>
                  {phoneNumber || 'No phone'} · Blood: {bloodGroup ?? 'Not set'} · {contactsCount} ICE
                </Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={20} color={t.textMuted} />
            </View>
          </Pressable>

          {/* Appearance (Light Default / Apple Dark Mode) */}
          <Text style={[styles.sectionLabel, { color: t.textMuted }]}>
            {tr(language, 'appearance').toUpperCase()}
          </Text>
          <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.row}>
              <MaterialCommunityIcons
                name={theme === 'dark' ? 'weather-night' : 'white-balance-sunny'}
                size={20}
                color={theme === 'dark' ? t.amber : t.textPrimary}
              />
              <View style={styles.flex}>
                <Text style={[styles.itemTitle, { color: t.textPrimary }]}>
                  {tr(language, 'darkMode')}
                </Text>
                <Text style={[styles.itemSub, { color: t.textSecondary }]}>
                  {theme === 'dark' ? 'Apple Dark Mode active' : 'Light Mode (default) active'}
                </Text>
              </View>
              <Switch
                value={theme === 'dark'}
                onValueChange={(v) => setTheme(v ? 'dark' : 'light')}
                trackColor={{ false: t.switchOff, true: t.switchOn }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          {/* Language & AI Translation */}
          <Text style={[styles.sectionLabel, { color: t.textMuted }]}>
            {tr(language, 'language').toUpperCase()}
          </Text>
          <View style={[styles.card, { backgroundColor: t.card, padding: 8 }, cardShadow(t.isDark)]}>
            <View style={styles.langRow}>
              {LANGUAGES.map((lang) => {
                const active = language === lang;
                return (
                  <Pressable
                    key={lang}
                    onPress={() => setLanguage(lang)}
                    style={[
                      styles.langPill,
                      { backgroundColor: active ? t.primaryBg : t.cardInner },
                    ]}
                  >
                    <Text
                      style={[
                        styles.langText,
                        { color: active ? t.primaryText : t.textSecondary },
                      ]}
                    >
                      {lang}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Optional Duress Cancel PIN */}
          <Text style={[styles.sectionLabel, { color: t.textMuted }]}>
            {tr(language, 'duressPin').toUpperCase()}
          </Text>
          <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.row}>
              <MaterialCommunityIcons name="shield-key-outline" size={20} color={t.crimson} />
              <View style={styles.flex}>
                <Text style={[styles.itemTitle, { color: t.textPrimary }]}>Duress Protection</Text>
                <Text style={[styles.itemSub, { color: t.textSecondary }]}>
                  Only your Safe PIN genuinely cancels an SOS. Any other entry looks cancelled but silently keeps the alert going.
                </Text>
              </View>
              <Switch
                value={duressEnabled}
                onValueChange={handleDuressToggle}
                trackColor={{ false: t.switchOff, true: t.switchOn }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View style={styles.pinRow}>
              <TextInput
                value={pinDraft}
                onChangeText={handlePinChange}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={4}
                placeholder={pinSaved ? '••••' : '4-digit Safe PIN'}
                placeholderTextColor={t.textMuted}
                style={[styles.pinInput, tabular, { backgroundColor: t.cardInner, color: t.textPrimary }]}
              />
              <Text style={[styles.itemSub, { color: t.textMuted, flex: 1 }]}>
                {pinSaved
                  ? 'Safe PIN is set (stored hashed on this phone). Enter 4 digits to change it.'
                  : 'Enter 4 digits to set the Safe PIN that cancels for real.'}
              </Text>
            </View>
          </View>

          {/* Survival Assistant RAG Shortcut */}
          <Pressable
            onPress={() => {
              onClose();
              onOpenSurvivalGuide();
            }}
            style={[styles.card, { backgroundColor: t.card, marginTop: 14 }, cardShadow(t.isDark)]}
          >
            <View style={styles.row}>
              <View style={[styles.iconBox, { backgroundColor: t.blueSoft }]}>
                <MaterialCommunityIcons name="book-open-page-variant-outline" size={20} color={t.blue} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.itemTitle, { color: t.textPrimary }]}>
                  {tr(language, 'survivalGuide')}
                </Text>
                <Text style={[styles.itemSub, { color: t.textSecondary }]}>
                  10 offline protocols + online Gemini emergency Q&A
                </Text>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={20} color={t.textMuted} />
            </View>
          </Pressable>

          {/* National Emergency Dialer */}
          <Text style={[styles.sectionLabel, { color: t.textMuted }]}>
            {tr(language, 'emergencyDialer').toUpperCase()}
          </Text>
          <View style={styles.hotlineGrid}>
            {HOTLINES.map((h) => (
              <Pressable
                key={h.num}
                onPress={() => void Linking.openURL(`tel:${h.num}`)}
                style={[styles.hotlineCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}
              >
                <Text style={[styles.hotlineNum, tabular, { color: t.crimson }]}>{h.num}</Text>
                <Text style={[styles.hotlineLabel, { color: t.textSecondary }]} numberOfLines={1}>
                  {h.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {/* Sensor & System Status */}
          <View style={[styles.card, { backgroundColor: t.card, marginTop: 16 }, cardShadow(t.isDark)]}>
            <Text style={[styles.itemTitle, { color: t.textPrimary, marginBottom: 8 }]}>
              System & Sensor Health
            </Text>
            <Text style={[styles.itemSub, tabular, { color: t.textSecondary }]}>
              Battery: {batteryLevel !== null ? `${batteryLevel}%` : '--'} · Network: {networkQuality.toUpperCase()}
            </Text>
          </View>

          {/* Switch Phone / Sign Out */}
          <Pressable
            onPress={handleSignOut}
            style={[styles.signOutBtn, { backgroundColor: t.crimsonSoft }]}
          >
            <MaterialCommunityIcons name="logout" size={18} color={t.crimson} />
            <Text style={[styles.signOutText, { color: t.crimson }]}>Switch Phone Number / Sign Out</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  headerTitle: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: 18, paddingBottom: 40 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginTop: 20,
    marginBottom: 8,
    paddingLeft: 4,
  },
  card: {
    borderRadius: 22,
    padding: 16,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  cardSub: { fontSize: 12, marginTop: 2 },
  itemTitle: { fontSize: 15, fontWeight: '600' },
  itemSub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  langRow: { flexDirection: 'row', gap: 8 },
  langPill: {
    flex: 1,
    minHeight: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langText: { fontSize: 13, fontWeight: '600' },
  pinRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  pinInput: {
    width: 110,
    height: 44,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 4,
  },
  hotlineGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  hotlineCard: {
    width: '30.5%',
    flexGrow: 1,
    borderRadius: 18,
    padding: 12,
    alignItems: 'flex-start',
  },
  hotlineNum: { fontSize: 18, fontWeight: '800' },
  hotlineLabel: { fontSize: 11, marginTop: 2 },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: MIN_TOUCH,
    borderRadius: 18,
    marginTop: 20,
  },
  signOutText: { fontSize: 14, fontWeight: '700' },
});
