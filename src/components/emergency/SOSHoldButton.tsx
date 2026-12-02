import React, { useRef, useState } from 'react';
import { View, Text, Pressable, Animated, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { palette, tabular } from '../../theme/emergency';

const HOLD_DURATION_MS = 1500;

interface SOSHoldButtonProps {
  onTriggered: () => void;
  label?: string;
}

export const SOSHoldButton: React.FC<SOSHoldButtonProps> = ({
  onTriggered,
  label = 'HOLD FOR SOS',
}) => {
  const isEmergencyActive = useEmergencyStore((s) => s.isEmergencyActive);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const [holding, setHolding] = useState(false);

  const progress = useRef(new Animated.Value(0)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  return (
    <View style={styles.wrap}>
      <Animated.View
        style={[
          styles.outerRing,
          {
            borderColor: isEmergencyActive ? palette.crimson : 'rgba(239, 68, 68, 0.35)',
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
          isEmergencyActive && styles.coreActive,
          pressed && { opacity: 0.92 },
        ]}
      >
        <MaterialCommunityIcons
          name={isEmergencyActive ? 'broadcast' : 'alert-octagon-outline'}
          size={36}
          color="#FFFFFF"
        />
        <Text style={styles.mainText}>
          {isEmergencyActive ? 'SOS ACTIVE' : holding ? 'KEEP HOLDING' : label}
        </Text>
        <Text style={[styles.subText, tabular]}>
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
    borderWidth: 2,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  core: {
    width: 168,
    height: 168,
    borderRadius: 84,
    backgroundColor: palette.crimson,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    gap: 6,
  },
  coreActive: {
    backgroundColor: '#B91C1C',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  mainText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.8,
    textAlign: 'center',
  },
  subText: {
    color: 'rgba(255, 255, 255, 0.85)',
    fontSize: 11,
    fontWeight: '500',
    textAlign: 'center',
  },
});
