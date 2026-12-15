import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, Animated, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useAppStore } from '../../stores/useAppStore';
import { getDesignTokens, cardShadow, tabular, ON_FILL, SCRIM } from '../../theme/design';

const HOLD_DURATION_MS = 1500;

interface SOSHoldButtonProps {
  onTriggered: () => void;
  label?: string;
  /** Secondary line under the label (compact variant). */
  sublabel?: string;
  /** 'round' = large 168 px circle (default); 'compact' = 56 px full-width bff5315-style pill with a hold fill. */
  variant?: 'round' | 'compact';
}

export const SOSHoldButton: React.FC<SOSHoldButtonProps> = ({
  onTriggered,
  label = 'HOLD 1.5s FOR SOS',
  sublabel,
  variant = 'round',
}) => {
  const theme = useAppStore((s) => s.theme);
  const isEmergencyActive = useEmergencyStore((s) => s.isEmergencyActive);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const highSensitivity = useAppStore((s) => s.highSensitivity);
  const [holding, setHolding] = useState(false);
  const t = getDesignTokens(theme, isStealthMode);

  const progress = useRef(new Animated.Value(0)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Never fire after the button has unmounted mid-hold.
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    []
  );

  const handlePressIn = () => {
    if (isEmergencyActive) {
      onTriggered();
      return;
    }
    setHolding(true);
    if (!isStealthMode) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }

    Animated.timing(progress, {
      toValue: 1,
      duration: HOLD_DURATION_MS,
      useNativeDriver: true,
    }).start();

    timerRef.current = setTimeout(() => {
      setHolding(false);
      progress.setValue(0);
      if (!isStealthMode) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }
      onTriggered();
    }, HOLD_DURATION_MS);
  };

  const handlePressOut = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
    progress.stopAnimation();
    Animated.timing(progress, {
      toValue: 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  };

  const ringScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.18],
  });

  if (variant === 'compact') {
    // bff5315 "Manual SOS" pill: borderless, full-round, cardShadow, t.primaryBg (t.crimson in High-Sensitivity).
    // Holding fills it left-to-right with Apple red (or darkens the red pill) over 1.5 s; active SOS is solid red.
    const restBg = highSensitivity ? t.crimson : t.primaryBg;
    const restFg = highSensitivity ? ON_FILL : t.primaryText;
    const fg = holding || isEmergencyActive ? ON_FILL : restFg;
    return (
      <Pressable
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        accessibilityRole="button"
        accessibilityLabel={isEmergencyActive ? 'Open active emergency console' : 'Hold 1.5 seconds to trigger SOS'}
        style={[styles.bar, { backgroundColor: isEmergencyActive ? t.crimson : restBg }, cardShadow(t.isDark)]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.barFill,
            { backgroundColor: highSensitivity ? SCRIM : t.crimson, transform: [{ scaleX: progress }] },
          ]}
        />
        <MaterialCommunityIcons
          name={isEmergencyActive ? 'broadcast' : 'shield-alert-outline'}
          size={20}
          color={fg}
        />
        <View style={styles.barTextCol}>
          <Text style={[styles.barMain, tabular, { color: fg }]} numberOfLines={1}>
            {isEmergencyActive ? 'SOS Active' : holding ? 'Keep holding…' : label}
          </Text>
          {sublabel || isEmergencyActive ? (
            <Text style={[styles.barSub, { color: fg }]} numberOfLines={1}>
              {isEmergencyActive ? 'Tap to open console' : sublabel}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  }

  return (
    <View style={styles.wrap}>
      <Animated.View
        style={[
          styles.outerRing,
          {
            borderColor: t.crimson,
            backgroundColor: t.crimsonSoft,
            opacity: isEmergencyActive ? 1 : 0.6,
            transform: [{ scale: ringScale }],
          },
        ]}
      />
      <Pressable
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        accessibilityRole="button"
        accessibilityLabel={isEmergencyActive ? 'Open active emergency console' : 'Hold 1.5 seconds to trigger SOS'}
        style={({ pressed }) => [
          styles.core,
          { backgroundColor: t.crimson },
          pressed && { opacity: 0.92 },
        ]}
      >
        <MaterialCommunityIcons
          name={isEmergencyActive ? 'broadcast' : 'alert-octagon-outline'}
          size={36}
          color={ON_FILL}
        />
        <Text style={[styles.mainText, { color: ON_FILL }]}>
          {isEmergencyActive ? 'SOS ACTIVE' : holding ? 'KEEP HOLDING' : label}
        </Text>
        <Text style={[styles.subText, tabular, { color: ON_FILL }]}>
          {isEmergencyActive ? 'Tap to open console' : 'Hold 1.5s to dispatch'}
        </Text>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
  },
  outerRing: {
    position: 'absolute',
    width: 196,
    height: 196,
    borderRadius: 98,
    borderWidth: 1,
  },
  core: {
    width: 168,
    height: 168,
    borderRadius: 84,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    gap: 6,
  },
  mainText: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: 0.4,
    textAlign: 'center',
  },
  subText: {
    fontSize: 11,
    fontWeight: '400',
    textAlign: 'center',
    opacity: 0.85,
  },
  bar: {
    minHeight: 56,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 8,
    overflow: 'hidden',
  },
  barFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    transformOrigin: 'left',
  },
  barTextCol: { alignItems: 'flex-start', flexShrink: 1 },
  barMain: { fontSize: 15, fontWeight: '600' },
  barSub: { fontSize: 11, fontWeight: '400', marginTop: 1, opacity: 0.8 },
});
