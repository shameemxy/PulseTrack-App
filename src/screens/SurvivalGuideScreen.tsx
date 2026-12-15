import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, TextInput, Pressable, Linking, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { KeyboardSafe } from '../components/common/KeyboardSafe';
import { AIThinkingIndicator } from '../components/common/AIThinkingIndicator';
import { SurvivalGuideService, type RagAnswer, type RagTurn } from '../services/survivalGuideService';
import { useAppStore } from '../stores/useAppStore';
import { useEmergencyStore } from '../stores/useEmergencyStore';
import { getDesignTokens, ON_FILL, cardShadow, pillShadow, tabular, MIN_TOUCH, LAYOUT, type DesignTokens } from '../theme/design';
import type { SurvivalProtocol } from '../types';

const CATEGORIES: { id: string; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'trauma', label: 'Injuries' },
  { id: 'medical', label: 'Medical' },
  { id: 'bites', label: 'Bites & Poison' },
  { id: 'earthquake', label: 'Earthquake' },
  { id: 'flood', label: 'Flood' },
  { id: 'fire', label: 'Fire' },
  { id: 'weather', label: 'Weather' },
  { id: 'collapse', label: 'Collapse' },
  { id: 'safety', label: 'Safety & Helplines' },
  { id: 'hostile', label: 'Threat' },
  { id: 'general', label: 'Gas Leak' },
];

const call = (num: string) => void Linking.openURL(`tel:${num}`);

/** Numbered step list shared by AI answers and offline protocol cards. */
const StepList: React.FC<{ steps: string[]; t: DesignTokens }> = ({ steps, t }) => (
  <View style={styles.steps}>
    {steps.map((step, i) => (
      <View key={i} style={[styles.stepCard, { backgroundColor: t.cardInner }]}>
        <View style={[styles.stepNum, { backgroundColor: t.card }]}>
          <Text style={[styles.stepNumText, tabular, { color: t.textPrimary }]}>{i + 1}</Text>
        </View>
        <Text style={[styles.stepText, { color: t.textPrimary }]}>{step}</Text>
      </View>
    ))}
  </View>
);

const CallButton: React.FC<{ num: string; t: DesignTokens }> = ({ num, t }) => (
  <Pressable
    onPress={() => call(num)}
    accessibilityRole="button"
    accessibilityLabel={`Call ${num}`}
    style={({ pressed }) => [styles.callBtn, { backgroundColor: t.crimson }, pressed && styles.pressed]}
  >
    <MaterialCommunityIcons name="phone" size={16} color={ON_FILL} />
    <Text style={[styles.callText, tabular, { color: ON_FILL }]}>Call {num} now</Text>
  </Pressable>
);

export const SurvivalGuideScreen: React.FC = () => {
  const navigation = useNavigation();
  const theme = useAppStore((s) => s.theme);
  const isStealthMode = useEmergencyStore((s) => s.isStealthMode);
  const t = getDesignTokens(theme, isStealthMode);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  // Every protocol starts collapsed so results are never pushed off-screen.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [ragResult, setRagResult] = useState<RagAnswer | null>(null);
  const [history, setHistory] = useState<RagTurn[]>([]);

  const searchResult = useMemo(() => {
    if (query.trim()) {
      const r = SurvivalGuideService.searchDetailed(query);
      const list = category === 'all' ? r.protocols : r.protocols.filter((p) => p.category === category);
      return { protocols: list.length ? list : r.protocols.slice(0, 3), isClosest: r.isClosest || list.length === 0 };
    }
    return { protocols: SurvivalGuideService.getByCategory(category), isClosest: false };
  }, [query, category]);

  const titleById = useMemo(
    () => new Map(SurvivalGuideService.protocols.map((p) => [p.id, p.title])),
    []
  );

  const clearAll = () => {
    setQuery('');
    setRagResult(null);
    setHistory([]);
  };

  const handleAsk = async () => {
    const q = query.trim();
    if (!q || asking) return;
    setAsking(true);
    setRagResult(null);
    try {
      const res = await SurvivalGuideService.askHybridAssistant(q, history);
      setRagResult(res);
      if (res.mode === 'online_ai') {
        const modelText = [res.answer, ...res.steps.map((s, i) => `${i + 1}. ${s}`)].join('\n');
        setHistory((h) => [...h, { role: 'user' as const, text: q }, { role: 'model' as const, text: modelText }].slice(-4));
      }
    } finally {
      setAsking(false);
    }
  };

  const badge = (r: RagAnswer) => {
    if (r.mode === 'online_ai' && r.sourceType === 'protocol') {
      return { icon: 'shield-check-outline' as const, text: 'PROTOCOL GROUNDED', fg: t.emerald, bg: t.emeraldSoft };
    }
    if (r.mode === 'online_ai') {
      return { icon: 'shimmer' as const, text: 'GENERAL GUIDANCE', fg: t.blue, bg: t.blueSoft };
    }
    return { icon: 'cloud-off-outline' as const, text: 'OFFLINE PROTOCOL', fg: t.amber, bg: t.amberSoft };
  };

  const renderProtocol = (p: SurvivalProtocol) => {
    const open = expandedId === p.id;
    return (
      <View key={p.id} style={[styles.protoCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
        <Pressable
          onPress={() => setExpandedId(open ? null : p.id)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          style={styles.protoHead}
        >
          <View style={styles.flex}>
            <Text style={[styles.protoTitle, { color: t.textPrimary }]}>{p.title}</Text>
            <Text style={[styles.protoSummary, { color: t.textMuted }]} numberOfLines={2}>
              {p.summary}
            </Text>
          </View>
          <MaterialCommunityIcons name={open ? 'chevron-up' : 'chevron-down'} size={22} color={t.textMuted} />
        </Pressable>

        {open ? (
          <View style={[styles.protoBody, { borderTopColor: t.divider }]}>
            <CallButton num={p.helpline} t={t} />
            <Text style={[styles.blockLabel, { color: t.blue }]}>CRITICAL STEPS</Text>
            <StepList steps={p.criticalSteps} t={t} />

            <Text style={[styles.blockLabel, { color: t.emerald }]}>DO</Text>
            {p.dos.map((d, i) => (
              <Text key={i} style={[styles.bulletLine, { color: t.textSecondary }]}>
                • {d}
              </Text>
            ))}

            <Text style={[styles.blockLabel, { color: t.crimson }]}>DO NOT</Text>
            {p.donts.map((d, i) => (
              <Text key={i} style={[styles.bulletLine, { color: t.textSecondary }]}>
                • {d}
              </Text>
            ))}
            <Text style={[styles.sourceLine, { color: t.textMuted }]}>
              Source: {p.source} · verified {p.verified}
            </Text>
          </View>
        ) : null}
      </View>
    );
  };

  const b = ragResult ? badge(ragResult) : null;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]}>
      <KeyboardSafe>
        {/* Header with sticky 112 chip */}
        <View style={styles.header}>
          <Pressable
            onPress={() => navigation.goBack()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={7}
            style={[styles.iconBtn, { backgroundColor: t.card }, pillShadow(t.isDark)]}
          >
            <MaterialCommunityIcons name="chevron-left" size={22} color={t.textPrimary} />
          </Pressable>
          <View style={styles.flex}>
            <Text style={[styles.title, { color: t.textPrimary }]} numberOfLines={1}>
              Survival Assistant
            </Text>
            <Text style={[styles.sub, { color: t.textMuted }]} numberOfLines={1}>
              OFFLINE PROTOCOLS + ONLINE AI
            </Text>
          </View>
          <Pressable
            onPress={() => call('112')}
            accessibilityRole="button"
            accessibilityLabel="Call 112 emergency"
            hitSlop={4}
            style={({ pressed }) => [styles.sosChip, { backgroundColor: t.crimson }, pressed && styles.pressed]}
          >
            <MaterialCommunityIcons name="phone" size={14} color={ON_FILL} />
            <Text style={[styles.sosChipText, tabular, { color: ON_FILL }]}>112</Text>
          </Pressable>
        </View>

        {/* Search + Ask AI card */}
        <View style={styles.top}>
          <View style={[styles.searchCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.searchRow}>
              <MaterialCommunityIcons name="magnify" size={20} color={t.textMuted} />
              <TextInput
                value={query}
                onChangeText={(txt) => {
                  setQuery(txt);
                  if (!txt.trim()) {
                    setRagResult(null);
                    setHistory([]);
                  }
                }}
                placeholder="e.g. dog bite, khoon beh raha hai, fits"
                placeholderTextColor={t.textMuted}
                returnKeyType="send"
                maxLength={1000}
                onSubmitEditing={() => void handleAsk()}
                style={[styles.searchInput, { color: t.textPrimary }]}
              />
              {query.length > 0 ? (
                <Pressable onPress={clearAll} hitSlop={12} accessibilityLabel="Clear search">
                  <MaterialCommunityIcons name="close-circle" size={18} color={t.textMuted} />
                </Pressable>
              ) : null}
            </View>
            <Pressable
              disabled={asking || !query.trim()}
              onPress={() => void handleAsk()}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.askBtn,
                { backgroundColor: t.primaryBg },
                (!query.trim() || asking) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <MaterialCommunityIcons name="shimmer" size={16} color={t.primaryText} />
              <Text style={[styles.askText, { color: t.primaryText }]}>
                {history.length > 0 ? 'Ask follow-up' : 'Ask AI'}
              </Text>
            </Pressable>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {CATEGORIES.map((c) => {
              const active = category === c.id;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => setCategory(c.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.chip, { backgroundColor: active ? t.primaryBg : t.card }]}
                >
                  <Text style={[styles.chipText, { color: active ? t.primaryText : t.textSecondary }]}>{c.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <ScrollView
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {asking ? (
            <AIThinkingIndicator
              stages={['Searching offline protocols...', 'Asking Gemini AI...', 'Formatting calm emergency steps...']}
            />
          ) : null}

          {ragResult && b ? (
            <View style={[styles.ragCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
              {ragResult.aiError ? (
                <View style={[styles.errBanner, { backgroundColor: t.amberSoft }]}>
                  <MaterialCommunityIcons name="alert-circle-outline" size={16} color={t.amber} />
                  <Text style={[styles.errText, { color: t.amber }]}>
                    AI unavailable ({ragResult.aiError}). Showing offline protocol.
                  </Text>
                </View>
              ) : null}

              <View style={[styles.badge, { backgroundColor: b.bg }]}>
                <MaterialCommunityIcons name={b.icon} size={13} color={b.fg} />
                <Text style={[styles.badgeText, { color: b.fg }]}>{b.text}</Text>
              </View>

              {ragResult.callNow ? <CallButton num={ragResult.callNow} t={t} /> : null}
              {ragResult.answer ? (
                <Text style={[styles.ragAnswer, { color: t.textPrimary }]}>{ragResult.answer}</Text>
              ) : null}
              {ragResult.steps.length > 0 ? <StepList steps={ragResult.steps} t={t} /> : null}

              {ragResult.groundedProtocolIds.length > 0 ? (
                <Text style={[styles.sourceLine, { color: t.textMuted }]}>
                  Based on: {ragResult.groundedProtocolIds.map((id) => titleById.get(id) ?? id).join(' · ')}
                </Text>
              ) : null}
              <Text style={[styles.disclaimer, { color: t.textMuted }]}>
                First-aid guidance only. Call 112 / 108 in any life-threatening emergency.
              </Text>
            </View>
          ) : null}

          <Text style={[styles.sectionLabel, { color: t.textMuted }]}>
            {searchResult.isClosest
              ? 'CLOSEST MATCHES'
              : query.trim()
              ? `MATCHING PROTOCOLS (${searchResult.protocols.length})`
              : `OFFLINE PROTOCOLS (${searchResult.protocols.length})`}
          </Text>
          {searchResult.protocols.map(renderProtocol)}
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  safe: { flex: 1 },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.45 },
  header: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: LAYOUT.screenPad,
    paddingVertical: 6,
  },
  iconBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '700' },
  sub: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6, marginTop: 1 },
  sosChip: {
    minHeight: 40,
    minWidth: MIN_TOUCH + 16,
    borderRadius: 20,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  sosChipText: { fontSize: 15, fontWeight: '800' },
  top: { paddingHorizontal: LAYOUT.screenPad, gap: 10, paddingBottom: 4 },
  searchCard: { borderRadius: LAYOUT.cardRadius, padding: 12, gap: 10 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, paddingHorizontal: 4 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 8 },
  askBtn: {
    minHeight: MIN_TOUCH - 4,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  askText: { fontSize: 14, fontWeight: '700' },
  chips: { gap: 8, paddingVertical: 2 },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 12 },
  chipText: { fontSize: 12, fontWeight: '700' },
  body: { paddingHorizontal: LAYOUT.screenPad, paddingTop: 8, paddingBottom: 36, gap: LAYOUT.gap },
  sectionLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, marginTop: 4 },
  ragCard: { borderRadius: LAYOUT.cardRadius, padding: LAYOUT.cardPad, gap: 10 },
  errBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 12, padding: 10 },
  errText: { flex: 1, fontSize: 12, fontWeight: '600', lineHeight: 17 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  badgeText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  ragAnswer: { fontSize: 14, lineHeight: 21, fontWeight: '500' },
  callBtn: {
    minHeight: MIN_TOUCH,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  callText: { fontSize: 15, fontWeight: '800' },
  steps: { gap: 6 },
  stepCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 12, padding: 10 },
  stepNum: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  stepNumText: { fontSize: 12, fontWeight: '800' },
  stepText: { flex: 1, fontSize: 13, lineHeight: 19 },
  sourceLine: { fontSize: 11, lineHeight: 16 },
  disclaimer: { fontSize: 11, lineHeight: 16 },
  protoCard: { borderRadius: LAYOUT.compactRadius, padding: 14 },
  protoHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  protoTitle: { fontSize: 15, fontWeight: '700' },
  protoSummary: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  protoBody: { marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  blockLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, marginTop: 4 },
  bulletLine: { fontSize: 13, lineHeight: 19 },
});
