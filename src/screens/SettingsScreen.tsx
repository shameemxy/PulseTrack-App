import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, Alert, Switch, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardSafe } from '../components/common/KeyboardSafe';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useProfileStore, MAX_CONTACTS, normalizePhone, parseAge } from '../stores/useProfileStore';
import { useAppStore } from '../stores/useAppStore';
import { BLOOD_GROUPS, type BloodGroup } from '../types';
import { getDesignTokens, cardShadow, MIN_TOUCH, tabular } from '../theme/design';

export const SettingsScreen: React.FC = () => {
  const navigation = useNavigation();
  const theme = useAppStore((s) => s.theme);
  const demoTools = useAppStore((s) => s.demoToolsEnabled);
  const setDemoTools = useAppStore((s) => s.setDemoToolsEnabled);
  const t = getDesignTokens(theme);

  const storedPhone = useProfileStore((s) => s.phoneNumber);
  const storedName = useProfileStore((s) => s.fullName);
  const storedAge = useProfileStore((s) => s.age);
  const storedBlood = useProfileStore((s) => s.bloodGroup);
  const storedPlace = useProfileStore((s) => s.nativePlace);
  const storedNotes = useProfileStore((s) => s.medicalNotes);
  const contacts = useProfileStore((s) => s.contacts);
  const setProfile = useProfileStore((s) => s.setProfile);
  const addContact = useProfileStore((s) => s.addContact);
  const removeContact = useProfileStore((s) => s.removeContact);

  const [phoneNumber, setPhoneNumber] = useState(storedPhone);
  const [fullName, setFullName] = useState(storedName);
  const [ageText, setAgeText] = useState(storedAge === null ? '' : String(storedAge));
  const [ageError, setAgeError] = useState<string | null>(null);
  const [bloodGroup, setBloodGroup] = useState<BloodGroup | null>(storedBlood);
  const [nativePlace, setNativePlace] = useState(storedPlace);
  const [medicalNotes, setMedicalNotes] = useState(storedNotes);
  const [savedBanner, setSavedBanner] = useState(false);

  const [adding, setAdding] = useState(false);
  const [cName, setCName] = useState('');
  const [cRel, setCRel] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cError, setCError] = useState<string | null>(null);

  const handleSave = () => {
    const clean = normalizePhone(phoneNumber);
    if (!clean) {
      Alert.alert('Invalid Phone', 'Enter a valid phone number with country code.');
      return;
    }
    const age = parseAge(ageText);
    if (age === undefined) {
      setAgeError('Age must be a whole number from 0 to 120, or leave it empty.');
      return;
    }
    setProfile({
      phoneNumber: clean,
      fullName: fullName.trim(),
      age,
      bloodGroup,
      nativePlace: nativePlace.trim(),
      medicalNotes: medicalNotes.trim(),
    });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2000);
  };

  const handleAddContact = () => {
    const res = addContact({ name: cName, relationship: cRel, phone: cPhone });
    if (!res.ok) {
      setCError(res.error);
      return;
    }
    setCName('');
    setCRel('');
    setCPhone('');
    setCError(null);
    setAdding(false);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <KeyboardSafe>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={[styles.backBtn, { backgroundColor: t.card }, cardShadow(t.isDark)]}
        >
          <MaterialCommunityIcons name="chevron-left" size={22} color={t.textPrimary} />
        </Pressable>
        <Text style={[styles.title, { color: t.textPrimary }]}>Medical Card & ICE</Text>
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <Text style={[styles.label, { color: t.textMuted }]}>PHONE NUMBER</Text>
          <TextInput
            value={phoneNumber}
            onChangeText={setPhoneNumber}
            keyboardType="phone-pad"
            style={[styles.input, tabular, { backgroundColor: t.cardInner, color: t.textPrimary }]}
          />

          <Text style={[styles.label, { color: t.textMuted, marginTop: 12 }]}>FULL NAME</Text>
          <TextInput
            value={fullName}
            onChangeText={setFullName}
            style={[styles.input, { backgroundColor: t.cardInner, color: t.textPrimary }]}
          />

          <Text style={[styles.label, { color: t.textMuted, marginTop: 12 }]}>AGE (OPTIONAL)</Text>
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
          {ageError ? <Text style={[styles.err, { color: t.crimson }]}>{ageError}</Text> : null}

          <Text style={[styles.label, { color: t.textMuted, marginTop: 12 }]}>NATIVE PLACE</Text>
          <TextInput
            value={nativePlace}
            onChangeText={setNativePlace}
            placeholder="e.g. Mangalore, Karnataka"
            placeholderTextColor={t.textMuted}
            style={[styles.input, { backgroundColor: t.cardInner, color: t.textPrimary }]}
          />

          <Text style={[styles.label, { color: t.textMuted, marginTop: 12 }]}>BLOOD GROUP</Text>
          <View style={styles.chipGrid}>
            {BLOOD_GROUPS.map((bg) => {
              const active = bloodGroup === bg;
              return (
                <Pressable
                  key={bg}
                  onPress={() => setBloodGroup(active ? null : bg)}
                  style={[styles.chip, { backgroundColor: active ? t.crimsonSoft : t.cardInner }]}
                >
                  <Text style={[styles.chipText, tabular, { color: active ? t.crimson : t.textPrimary }]}>
                    {bg}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.label, { color: t.textMuted, marginTop: 12 }]}>MEDICAL NOTES</Text>
          <TextInput
            value={medicalNotes}
            onChangeText={setMedicalNotes}
            multiline
            style={[styles.input, { minHeight: 70, paddingTop: 10, backgroundColor: t.cardInner, color: t.textPrimary }]}
          />

          <Pressable
            onPress={handleSave}
            style={[styles.primaryBtn, { backgroundColor: t.primaryBg }]}
          >
            <Text style={[styles.primaryBtnText, { color: t.primaryText }]}>
              {savedBanner ? 'Saved!' : 'Save Medical Card'}
            </Text>
          </Pressable>
        </View>

        <Text style={[styles.sectionTitle, { color: t.textMuted }]}>
          EMERGENCY CONTACTS ({contacts.length}/{MAX_CONTACTS})
        </Text>

        {contacts.map((c) => (
          <View key={c.id} style={[styles.contactCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.flex}>
              <Text style={[styles.contactName, { color: t.textPrimary }]}>{c.name}</Text>
              <Text style={[styles.contactMeta, tabular, { color: t.textSecondary }]}>
                {c.relationship ? `${c.relationship} · ` : ''}{c.phone}
              </Text>
            </View>
            <Pressable
              onPress={() =>
                Alert.alert('Remove Contact', `Remove ${c.name}?`, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Remove', style: 'destructive', onPress: () => removeContact(c.id) },
                ])
              }
            >
              <MaterialCommunityIcons name="trash-can-outline" size={20} color={t.crimson} />
            </Pressable>
          </View>
        ))}

        {adding ? (
          <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <TextInput
              value={cName}
              onChangeText={setCName}
              placeholder="Contact Name"
              placeholderTextColor={t.textMuted}
              style={[styles.input, { backgroundColor: t.cardInner, color: t.textPrimary }]}
            />
            <TextInput
              value={cRel}
              onChangeText={setCRel}
              placeholder="Relationship (e.g. Father, Friend)"
              placeholderTextColor={t.textMuted}
              style={[styles.input, { marginTop: 10, backgroundColor: t.cardInner, color: t.textPrimary }]}
            />
            <TextInput
              value={cPhone}
              onChangeText={setCPhone}
              placeholder="+91 98765 43210"
              placeholderTextColor={t.textMuted}
              keyboardType="phone-pad"
              style={[styles.input, tabular, { marginTop: 10, backgroundColor: t.cardInner, color: t.textPrimary }]}
            />
            {cError ? <Text style={[styles.err, { color: t.crimson }]}>{cError}</Text> : null}
            <View style={styles.rowBtns}>
              <Pressable onPress={() => setAdding(false)} style={[styles.halfBtn, { backgroundColor: t.cardInner }]}>
                <Text style={{ color: t.textPrimary, fontWeight: '600' }}>Cancel</Text>
              </Pressable>
              <Pressable onPress={handleAddContact} style={[styles.halfBtn, { backgroundColor: t.primaryBg }]}>
                <Text style={{ color: t.primaryText, fontWeight: '700' }}>Add Contact</Text>
              </Pressable>
            </View>
          </View>
        ) : contacts.length < MAX_CONTACTS ? (
          <Pressable
            onPress={() => setAdding(true)}
            style={[styles.addBtn, { backgroundColor: t.card }, cardShadow(t.isDark)]}
          >
            <MaterialCommunityIcons name="account-plus-outline" size={18} color={t.blue} />
            <Text style={{ color: t.blue, fontWeight: '700' }}>Add Emergency Contact</Text>
          </Pressable>
        ) : null}

        <View style={[styles.demoRow, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.textPrimary, fontWeight: '700', fontSize: 14 }}>Demo Tools</Text>
            <Text style={{ color: t.textSecondary, fontSize: 12, marginTop: 2 }}>
              Show the Simulate Off-Route Drift button on the Protection screen.
            </Text>
          </View>
          <Switch
            value={demoTools}
            onValueChange={setDemoTools}
            trackColor={{ false: t.switchOff, true: t.switchOn }}
            thumbColor="#FFFFFF"
          />
        </View>
      </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  demoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 24, padding: 18, marginTop: 14 },
  flex: { flex: 1 },
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 12 },
  backBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '700' },
  body: { paddingHorizontal: 18, paddingBottom: 40, gap: 12 },
  card: { borderRadius: 24, padding: 18 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 6 },
  input: { minHeight: 46, borderRadius: 14, paddingHorizontal: 14, fontSize: 14 },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { width: '22.5%', flexGrow: 1, minHeight: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 14, fontWeight: '700' },
  primaryBtn: { marginTop: 16, minHeight: MIN_TOUCH, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { fontSize: 14, fontWeight: '700' },
  sectionTitle: { fontSize: 11, fontWeight: '700', letterSpacing: 1, marginTop: 8, paddingLeft: 4 },
  contactCard: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, padding: 16 },
  contactName: { fontSize: 15, fontWeight: '700' },
  contactMeta: { fontSize: 12, marginTop: 2 },
  err: { fontSize: 12, marginTop: 8 },
  rowBtns: { flexDirection: 'row', gap: 10, marginTop: 12 },
  halfBtn: { flex: 1, minHeight: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  addBtn: {
    minHeight: MIN_TOUCH,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
