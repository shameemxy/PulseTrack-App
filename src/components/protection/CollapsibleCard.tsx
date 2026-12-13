import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { getDesignTokens, cardShadow } from '../../theme/design';

type IconName = keyof typeof MaterialCommunityIcons.glyphMap;

interface CollapsibleCardProps {
  title: string;
  subtitle?: string;
  icon: IconName;
  /** Optional control rendered between the title and the chevron (e.g. an enable Switch). */
  right?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

export const CollapsibleCard: React.FC<CollapsibleCardProps> = ({
  title,
  subtitle,
  icon,
  right,
  defaultOpen = false,
  children,
}) => {
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const t = getDesignTokens(theme, isStealthMode);
  const [open, setOpen] = useState(defaultOpen);

  return (
    <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <View style={styles.head}>
        <Pressable
          onPress={() => setOpen((o) => !o)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={styles.headMain}
        >
          <MaterialCommunityIcons name={icon} size={18} color={t.blue} />
          <View style={styles.flex}>
            <Text style={[styles.title, { color: t.textPrimary }]}>{title}</Text>
            {subtitle ? <Text style={[styles.sub, { color: t.textMuted }]}>{subtitle}</Text> : null}
          </View>
        </Pressable>
        {right}
        <Pressable onPress={() => setOpen((o) => !o)} hitSlop={10}>
          <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={22} color={t.textMuted} />
        </Pressable>
      </View>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { borderRadius: 24, padding: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 },
  title: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 11, marginTop: 1 },
  body: { marginTop: 12 },
});
