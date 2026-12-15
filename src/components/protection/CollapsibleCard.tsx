import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAppStore } from '../../stores/useAppStore';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { getDesignTokens, cardShadow, LAYOUT, TYPE } from '../../theme/design';

type IconName = keyof typeof MaterialCommunityIcons.glyphMap;
type Tone = 'blue' | 'emerald' | 'amber' | 'crimson';

interface CollapsibleCardProps {
  title: string;
  subtitle?: string;
  icon: IconName;
  /** Apple semantic colour of the soft-tinted icon badge (UI_ARCHITECTURE.md §2). Default blue, as bff5315. */
  tone?: Tone;
  /** Optional control rendered between the title and the chevron (e.g. an enable Switch). */
  right?: React.ReactNode;
  defaultOpen?: boolean;
  /**
   * Controlled visibility. When set, the chevron is hidden and the body shows only while `open` is true
   * (e.g. the Check-in row expands only when its switch is on).
   */
  open?: boolean;
  /** Renders as a row inside a parent card (no own surface, shadow or padding). */
  embedded?: boolean;
  children: React.ReactNode;
}

export const CollapsibleCard: React.FC<CollapsibleCardProps> = ({
  title,
  subtitle,
  icon,
  tone = 'blue',
  right,
  defaultOpen = false,
  open: controlledOpen,
  embedded = false,
  children,
}) => {
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const t = getDesignTokens(theme, isStealthMode);
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : localOpen;
  const toggle = () => {
    if (!controlled) setLocalOpen((o) => !o);
  };

  const fg = { blue: t.blue, emerald: t.emerald, amber: t.amber, crimson: t.crimson }[tone];
  const bg = { blue: t.blueSoft, emerald: t.emeraldSoft, amber: t.amberSoft, crimson: t.crimsonSoft }[tone];

  return (
    <View style={embedded ? styles.embedded : [styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <View style={styles.head}>
        <Pressable
          onPress={toggle}
          disabled={controlled}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={styles.headMain}
        >
          <View style={[styles.iconBox, { backgroundColor: bg }]}>
            <MaterialCommunityIcons name={icon} size={20} color={fg} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.title, { color: t.textPrimary }]} numberOfLines={1}>
              {title}
            </Text>
            {subtitle ? (
              <Text style={[styles.sub, { color: t.textMuted }]} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        </Pressable>
        {right}
        {controlled ? null : (
          <Pressable onPress={toggle} hitSlop={13} accessibilityLabel={open ? 'Collapse' : 'Expand'}>
            <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={22} color={t.textMuted} />
          </Pressable>
        )}
      </View>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { borderRadius: LAYOUT.cardRadius, padding: LAYOUT.cardPad },
  embedded: { paddingVertical: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  iconBox: {
    width: LAYOUT.iconBadge,
    height: LAYOUT.iconBadge,
    borderRadius: LAYOUT.iconBadgeRadius,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...TYPE.cardTitle, fontSize: 15 },
  sub: { ...TYPE.sub, marginTop: 1 },
  body: { marginTop: 14 },
});
