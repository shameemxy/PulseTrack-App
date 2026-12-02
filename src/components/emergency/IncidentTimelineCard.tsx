import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEmergencyStore } from '../../stores/useEmergencyStore';
import { useAppStore } from '../../stores/useAppStore';
import { getDesignTokens, cardShadow, tabular } from '../../theme/design';
import type { TimelineEventStatus } from '../../types';

function formatClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export const IncidentTimelineCard: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const timeline = useEmergencyStore((s) => s.timeline);
  const t = getDesignTokens(theme, isStealthMode);

  if (timeline.length === 0) return null;

  const dotColor = (status: TimelineEventStatus) => {
    if (status === 'ok') return t.emerald;
    if (status === 'warn') return t.amber;
    if (status === 'error') return t.crimson;
    return t.blue;
  };

  return (
    <View style={[styles.card, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
      <View style={styles.head}>
        <MaterialCommunityIcons name="timeline-clock-outline" size={18} color={t.blue} />
        <Text style={[styles.title, { color: t.textPrimary }]}>
          Incident Confidence Timeline
        </Text>
      </View>
      <Text style={[styles.sub, { color: t.textMuted }]}>
        Auditable step-by-step log of detection, delivery & responder confirmation.
      </Text>

      <View style={styles.list}>
        {timeline.map((evt, idx) => {
          const isLast = idx === timeline.length - 1;
          const color = dotColor(evt.status);
          return (
            <View key={evt.id} style={styles.row}>
              <View style={styles.rail}>
                <View style={[styles.dot, { backgroundColor: color }]} />
                {!isLast ? (
                  <View style={[styles.line, { backgroundColor: t.divider }]} />
                ) : null}
              </View>

              <View style={styles.content}>
                <View style={styles.topLine}>
                  <Text style={[styles.time, tabular, { color: t.textMuted }]}>
                    {formatClock(evt.timestamp)}
                  </Text>
                  <View style={[styles.sourceChip, { backgroundColor: t.cardInner }]}>
                    <Text style={[styles.sourceText, { color: t.textSecondary }]}>
                      {evt.source.toUpperCase()}
                    </Text>
                  </View>
                  {typeof evt.confidence === 'number' ? (
                    <View style={[styles.confChip, { backgroundColor: t.blueSoft }]}>
                      <Text style={[styles.confText, tabular, { color: t.blue }]}>
                        {evt.confidence}% CONF
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={[styles.label, { color: t.textPrimary }]}>{evt.label}</Text>
                {evt.detail ? (
                  <Text style={[styles.detail, { color: t.textSecondary }]}>{evt.detail}</Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: { borderRadius: 24, padding: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 12, marginTop: 3, marginBottom: 14 },
  list: { gap: 2 },
  row: { flexDirection: 'row', gap: 10 },
  rail: { width: 14, alignItems: 'center', paddingTop: 4 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  line: { width: 2, flex: 1, marginVertical: 3, minHeight: 20 },
  content: { flex: 1, paddingBottom: 12 },
  topLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 3 },
  time: { fontSize: 11, fontWeight: '700' },
  sourceChip: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  sourceText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  confChip: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  confText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.4 },
  label: { fontSize: 13, fontWeight: '700' },
  detail: { fontSize: 12, lineHeight: 17, marginTop: 2 },
});
