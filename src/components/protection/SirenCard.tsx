import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { audioSirenService } from '../../services/audioSiren';
import { getDesignTokens, ON_FILL, cardShadow, LAYOUT } from '../../theme/design';

export const SirenCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const isSirenRinging = useEmergencyStore((s) => s.isSirenRinging);
  const t = getDesignTokens(theme, isStealthMode);

  const toggleSiren = () => {
    if (isSirenRinging) void audioSirenService.stopSiren();
    else void audioSirenService.startSiren();
  };

  return (
    <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <View style={styles.row}>
        <View style={[styles.iconBox, { backgroundColor: t.crimsonSoft }]}>
          <MaterialCommunityIcons name="bullhorn-outline" size={20} color={t.crimson} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.title, { color: t.textPrimary }]}>3000Hz Rescue Siren</Text>
          <Text style={[styles.sub, { color: t.textMuted }]} numberOfLines={2}>
            {isStealthMode
              ? 'Muted while Stealth Mode is enabled.'
              : 'Penetrating offline acoustic tone through loudspeaker.'}
          </Text>
        </View>
        <Pressable
          disabled={isStealthMode}
          onPress={toggleSiren}
          style={[
            styles.btn,
            { backgroundColor: isSirenRinging ? t.crimson : t.primaryBg },
            isStealthMode && { opacity: 0.35 },
          ]}
        >
          <MaterialCommunityIcons
            name={isSirenRinging ? 'volume-off' : 'volume-high'}
            size={18}
            color={isSirenRinging ? ON_FILL : t.primaryText}
          />
          <Text style={[styles.btnText, { color: isSirenRinging ? ON_FILL : t.primaryText }]}>
            {isSirenRinging ? 'Stop' : 'Sound'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { borderRadius: LAYOUT.cardRadius, padding: LAYOUT.cardPad },
  iconBox: {
    width: LAYOUT.iconBadge,
    height: LAYOUT.iconBadge,
    borderRadius: LAYOUT.iconBadgeRadius,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  btnText: { fontSize: 13, fontWeight: '700' },
});
