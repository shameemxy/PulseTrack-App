import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useProfileStore, normalizePhone, parseAge } from '../../stores/useProfileStore';
import { useAppStore } from '../../stores/useAppStore';
import { BLOOD_GROUPS, type BloodGroup } from '../../types';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../../theme/design';
import type { RootStackParamList } from '../../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Profile'>;

export const ProfileScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const theme = useAppStore((s) => s.theme);
  const t = getDesignTokens(theme);

  const storedPhone = useProfileStore((s) => s.phoneNumber);
  const storedName = useProfileStore((s) => s.fullName);
  const storedAge = useProfileStore((s) => s.age);
  const storedBlood = useProfileStore((s) => s.bloodGroup);
  const storedPlace = useProfileStore((s) => s.nativePlace);
  const storedNotes = useProfileStore((s) => s.medicalNotes);
  const setProfile = useProfileStore((s) => s.setProfile);

  const [phoneNumber, setPhoneNumber] = useState(storedPhone || '+91 ');
  const [fullName, setFullName] = useState(storedName);
  const [ageText, setAgeText] = useState(storedAge === null ? '' : String(storedAge));
  const [ageError, setAgeError] = useState<string | null>(null);
  const [bloodGroup, setBloodGroup] = useState<BloodGroup | null>(storedBlood);
  const [nativePlace, setNativePlace] = useState(storedPlace);
  const [medicalNotes, setMedicalNotes] = useState(storedNotes);
  const [error, setError] = useState<string | null>(null);

  const handleContinue = () => {
    const cleanPhone = normalizePhone(phoneNumber);
    if (!cleanPhone) {
      setError('Enter a valid phone number with country code (e.g. +91 9876543210).');
      return;
    }
    const age = parseAge(ageText);
    if (age === undefined) {
      setAgeError('Age must be a whole number from 0 to 120, or leave it empty.');
      return;
    }
    setError(null);
    setProfile({
      phoneNumber: cleanPhone,
      fullName: fullName.trim(),
      age,
      bloodGroup,
      nativePlace: nativePlace.trim(),
      medicalNotes: medicalNotes.trim(),
    });
    navigation.navigate('Contacts');
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
      >
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={[styles.brandBox, { backgroundColor: t.primaryBg }]}>
            <MaterialCommunityIcons name="pulse" size={26} color={t.primaryText} />
          </View>
          <Text style={[styles.title, { color: t.textPrimary }]}>Sign in with Phone</Text>
          <Text style={[styles.subtitle, { color: t.textSecondary }]}>
            Your phone number identifies you on the Command Center and Rescuer Lock-Screen Card.
          </Text>

          <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <Text style={[styles.label, { color: t.textMuted }]}>PHONE NUMBER (REQUIRED)</Text>
            <TextInput
              value={phoneNumber}
              onChangeText={setPhoneNumber}
              placeholder="+91 98765 43210"
              placeholderTextColor={t.textMuted}
              keyboardType="phone-pad"
              style={[styles.input, tabular, { backgroundColor: t.cardInner, color: t.textPrimary }]}
            />
            {error ? <Text style={[styles.errText, { color: t.crimson }]}>{error}</Text> : null}

            <Text style={[styles.label, { color: t.textMuted, marginTop: 14 }]}>FULL NAME</Text>
            <TextInput
              value={fullName}
              onChangeText={setFullName}
              placeholder="Your name as responders should call you"
              placeholderTextColor={t.textMuted}
              autoCapitalize="words"
              style={[styles.input, { backgroundColor: t.cardInner, color: t.textPrimary }]}
            />

            <Text style={[styles.label, { color: t.textMuted, marginTop: 14 }]}>AGE (OPTIONAL)</Text>
            <TextInput
              value={ageText}
              onChangeText={(v) => {
                setAgeText(v.replace(/[^0-9]/g, '').slice(0, 3));
                setAgeError(null);
              }}
              placeholder="e.g. 34"
              placeholderTextColor={t.textMuted}
              keyboardType="number-pad"
              maxLength={3}
              style={[styles.input, tabular, { backgroundColor: t.cardInner, color: t.textPrimary }]}
            />
            {ageError ? <Text style={[styles.errText, { color: t.crimson }]}>{ageError}</Text> : null}

            <Text style={[styles.label, { color: t.textMuted, marginTop: 14 }]}>NATIVE PLACE / CITY</Text>
            <TextInput
              value={nativePlace}
              onChangeText={setNativePlace}
              placeholder="e.g. Mangalore, Karnataka"
              placeholderTextColor={t.textMuted}
              style={[styles.input, { backgroundColor: t.cardInner, color: t.textPrimary }]}
            />

            <Text style={[styles.label, { color: t.textMuted, marginTop: 14 }]}>BLOOD GROUP</Text>
            <View style={styles.chipGrid}>
              {BLOOD_GROUPS.map((bg) => {
                const selected = bloodGroup === bg;
                return (
                  <Pressable
                    key={bg}
                    onPress={() => setBloodGroup(selected ? null : bg)}
                    style={[
                      styles.chip,
                      { backgroundColor: selected ? t.crimsonSoft : t.cardInner },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        tabular,
                        { color: selected ? t.crimson : t.textPrimary },
                      ]}
                    >
                      {bg}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.label, { color: t.textMuted, marginTop: 14 }]}>
              MEDICAL NOTES / ALLERGIES
            </Text>
            <TextInput
              value={medicalNotes}
              onChangeText={setMedicalNotes}
              placeholder="Asthma, diabetes, allergies, medications"
              placeholderTextColor={t.textMuted}
              multiline
              style={[
                styles.input,
                { minHeight: 74, paddingTop: 12, backgroundColor: t.cardInner, color: t.textPrimary },
              ]}
            />
          </View>

          <Pressable
            onPress={handleContinue}
            style={({ pressed }) => [
              styles.primaryBtn,
              { backgroundColor: t.primaryBg },
              pressed && { opacity: 0.85 },
            ]}
          >
            <Text style={[styles.primaryBtnText, { color: t.primaryText }]}>Continue to Emergency Contacts</Text>
            <MaterialCommunityIcons name="arrow-right" size={18} color={t.primaryText} />
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  body: { padding: 20, paddingBottom: 40 },
  brandBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  subtitle: { fontSize: 14, lineHeight: 20, marginTop: 6, marginBottom: 20 },
  card: { borderRadius: 24, padding: 18 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  input: {
    minHeight: MIN_TOUCH,
    borderRadius: 14,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  errText: { fontSize: 12, marginTop: 6, fontWeight: '600' },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    width: '22.5%',
    flexGrow: 1,
    minHeight: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: { fontSize: 14, fontWeight: '700' },
  primaryBtn: {
    marginTop: 20,
    minHeight: MIN_TOUCH + 6,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: { fontSize: 15, fontWeight: '700' },
});
