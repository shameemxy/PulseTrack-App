import React, { useRef } from 'react';
import { View, Text, Switch, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useAppStore } from '../../stores/useAppStore';
import { audioSirenService } from '../../services/audioSiren';
import { palette } from '../../theme/emergency';
import type { AppThemeMode } from '../../types';

export const StealthToggle: React.FC = () => {
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const setStealthMode = useEmergencyStore((s) => s.setStealthMode);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const prevThemeRef = useRef<AppThemeMode>('dark');

  const handleToggle = (next: boolean) => {
    if (next) {
      prevThemeRef.current = theme === 'oled' ? 'dark' : theme;
      void audioSirenService.stopSiren();
      setStealthMode(true);
    } else {
      setStealthMode(false);
      setTheme(prevThemeRef.current);
    }
  };

  return (
    <View style={[styles.card, isStealthMode && styles.cardStealth]}>
      <View style={styles.iconBox}>
        <MaterialCommunityIcons
          name={isStealthMode ? 'eye-off-outline' : 'eye-outline'}
          size={20}
          color={isStealthMode ? palette.crimson : palette.textSecondary}
        />
      </View>
      <View style={styles.textWrap}>
        <Text style={styles.title}>Stealth Concealment Mode</Text>
        <Text style={styles.sub}>
          {isStealthMode
            ? 'OLED pure black active. Siren and haptics suppressed.'
            : 'Mutes acoustic beacons, suppresses haptics, switches to pure black.'}
        </Text>
      </View>
      <Switch
        value={isStealthMode}
        onValueChange={handleToggle}
        trackColor={{ false: palette.surfaceRaised, true: palette.crimson }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: palette.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.hairlineStrong,
    padding: 14,
  },
  cardStealth: {
    backgroundColor: palette.black,
    borderColor: palette.crimson,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: palette.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  title: { color: palette.textPrimary, fontSize: 14, fontWeight: '700' },
  sub: { color: palette.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 2 },
});
