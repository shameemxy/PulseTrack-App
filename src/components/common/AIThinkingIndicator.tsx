import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Animated, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAppStore } from '../../stores/useAppStore';
import { getDesignTokens, cardShadow } from '../../theme/design';

const DEFAULT_STAGES = [
  'Analyzing emergency context...',
  'Checking verified survival protocols...',
  'Synthesizing step-by-step guidance...',
];

interface AIThinkingIndicatorProps {
  stages?: string[];
  compact?: boolean;
}

export const AIThinkingIndicator: React.FC<AIThinkingIndicatorProps> = ({
  stages = DEFAULT_STAGES,
  compact = false,
}) => {
  const theme = useAppStore((s) => s.theme);
  const t = getDesignTokens(theme);

  const [stageIdx, setStageIdx] = useState(0);
  const dot1 = useRef(new Animated.Value(0.3)).current;
  const dot2 = useRef(new Animated.Value(0.3)).current;
  const dot3 = useRef(new Animated.Value(0.3)).current;
  const shimmer = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const rot = setInterval(() => {
      setStageIdx((prev) => (prev + 1) % stages.length);
    }, 1700);

    const pulseDot = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, { toValue: 1, duration: 420, useNativeDriver: true }),
          Animated.timing(val, { toValue: 0.25, duration: 420, useNativeDriver: true }),
        ])
      );

    const shimmerAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, { toValue: 0.85, duration: 750, useNativeDriver: true }),
        Animated.timing(shimmer, { toValue: 0.35, duration: 750, useNativeDriver: true }),
      ])
    );

    const a1 = pulseDot(dot1, 0);
    const a2 = pulseDot(dot2, 180);
    const a3 = pulseDot(dot3, 360);
    a1.start();
    a2.start();
    a3.start();
    shimmerAnim.start();

    return () => {
      clearInterval(rot);
      a1.stop();
      a2.stop();
      a3.stop();
      shimmerAnim.stop();
    };
  }, [stages.length, dot1, dot2, dot3, shimmer]);

  return (
    <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <View style={styles.topRow}>
        <View style={[styles.sparkBadge, { backgroundColor: t.blueSoft }]}>
          <MaterialCommunityIcons name="shimmer" size={16} color={t.blue} />
        </View>
        <Text style={[styles.stageText, { color: t.textPrimary }]}>{stages[stageIdx]}</Text>
        <View style={styles.dots}>
          {[dot1, dot2, dot3].map((d, i) => (
            <Animated.View
              key={i}
              style={[styles.dot, { backgroundColor: t.blue, opacity: d }]}
            />
          ))}
        </View>
      </View>

      {!compact ? (
        <View style={styles.skeletonWrap}>
          <Animated.View style={[styles.skelLine, { width: '92%', backgroundColor: t.cardInner, opacity: shimmer }]} />
          <Animated.View style={[styles.skelLine, { width: '78%', backgroundColor: t.cardInner, opacity: shimmer }]} />
          <Animated.View style={[styles.skelLine, { width: '60%', backgroundColor: t.cardInner, opacity: shimmer }]} />
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    padding: 16,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sparkBadge: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  dots: {
    flexDirection: 'row',
    gap: 4,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  skeletonWrap: {
    marginTop: 14,
    gap: 8,
  },
  skelLine: {
    height: 10,
    borderRadius: 6,
  },
});
