import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardSafe } from '../components/common/KeyboardSafe';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { SurvivalGuideService, type RagAnswer } from '../services/survivalGuideService';
import { AIThinkingIndicator } from '../components/common/AIThinkingIndicator';
import { useAppStore } from '../stores/useAppStore';
import { getDesignTokens, cardShadow, MIN_TOUCH } from '../theme/design';

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'medical', label: 'First Aid' },
  { id: 'earthquake', label: 'Earthquake' },
  { id: 'collapse', label: 'Collapse' },
  { id: 'flood', label: 'Flood' },
  { id: 'fire', label: 'Fire' },
  { id: 'general', label: 'Gas Leak' },
  { id: 'hostile', label: 'Threat' },
];

export const SurvivalGuideScreen: React.FC = () => {
  const navigation = useNavigation();
  const theme = useAppStore((s) => s.theme);
  const t = getDesignTokens(theme);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>('proto-bleeding');
  const [asking, setAsking] = useState(false);
  const [ragResult, setRagResult] = useState<RagAnswer | null>(null);

  const filtered = useMemo(() => {
    const base = query.trim()
      ? SurvivalGuideService.search(query)
      : SurvivalGuideService.getByCategory(category);
    return category === 'all' ? base : base.filter((p) => p.category === category);
  }, [query, category]);

  const handleAsk = async () => {
    if (!query.trim() || asking) return;
    setAsking(true);
    setRagResult(null);
    try {
      const res = await SurvivalGuideService.askHybridAssistant(query.trim());
      setRagResult(res);
    } finally {
      setAsking(false);
    }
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
        <View style={styles.flex}>
          <Text style={[styles.title, { color: t.textPrimary }]}>Survival Assistant</Text>
          <Text style={[styles.sub, { color: t.emerald }]}>OFFLINE PROTOCOLS + ONLINE AI RAG</Text>
        </View>
      </View>

      <View style={styles.searchWrap}>
        <View style={[styles.searchBox, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
          <MaterialCommunityIcons name="magnify" size={20} color={t.textMuted} />
          <TextInput
            value={query}
            onChangeText={(txt) => {
              setQuery(txt);
              if (!txt.trim()) setRagResult(null);
            }}
            placeholder="Ask or search: 'snakebite', 'bleeding', 'gas'..."
            placeholderTextColor={t.textMuted}
            returnKeyType="search"
            onSubmitEditing={() => void handleAsk()}
            style={[styles.searchInput, { color: t.textPrimary }]}
          />
          {query.trim().length > 0 ? (
            <Pressable
              disabled={asking}
              onPress={() => void handleAsk()}
              style={[styles.askBtn, { backgroundColor: t.primaryBg }]}
            >
              <Text style={[styles.askText, { color: t.primaryText }]}>Ask AI</Text>
            </Pressable>
          ) : null}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {CATEGORIES.map((c) => {
            const active = category === c.id;
            return (
              <Pressable
                key={c.id}
                onPress={() => setCategory(c.id)}
                style={[
                  styles.chip,
                  { backgroundColor: active ? t.primaryBg : t.card },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? t.primaryText : t.textSecondary },
                  ]}
                >
                  {c.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {asking ? (
          <AIThinkingIndicator
            stages={[
              'Searching offline NDMA/WHO corpus...',
              'Grounding response with Gemini AI...',
              'Formatting calm emergency steps...',
            ]}
          />
        ) : null}

        {ragResult ? (
          <View style={[styles.ragCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
            <View style={styles.ragHead}>
              <MaterialCommunityIcons
                name={ragResult.mode === 'online_ai' ? 'shimmer' : 'cloud-off-outline'}
                size={16}
                color={ragResult.mode === 'online_ai' ? t.blue : t.emerald}
              />
              <Text
                style={[
                  styles.ragTag,
                  { color: ragResult.mode === 'online_ai' ? t.blue : t.emerald },
                ]}
              >
                {ragResult.mode === 'online_ai' ? 'GEMINI AI GUIDANCE (GROUNDED)' : 'INSTANT OFFLINE PROTOCOL'}
              </Text>
            </View>
            <Text style={[styles.ragAnswer, { color: t.textPrimary }]}>{ragResult.answer}</Text>
          </View>
        ) : null}

        {filtered.map((p) => {
          const open = expandedId === p.id;
          return (
            <View key={p.id} style={[styles.protoCard, { backgroundColor: t.card }, cardShadow(t.isDark)]}>
              <Pressable
                onPress={() => setExpandedId(open ? null : p.id)}
                style={styles.protoHead}
              >
                <View style={styles.flex}>
                  <Text style={[styles.protoTitle, { color: t.textPrimary }]}>{p.title}</Text>
                  <Text style={[styles.protoSummary, { color: t.textSecondary }]}>{p.summary}</Text>
                </View>
                <MaterialCommunityIcons
                  name={open ? 'chevron-up' : 'chevron-down'}
                  size={22}
                  color={t.textMuted}
                />
              </Pressable>

              {open ? (
                <View style={[styles.protoBody, { borderTopColor: t.divider }]}>
                  <Text style={[styles.blockLabel, { color: t.blue }]}>CRITICAL STEPS</Text>
                  {p.criticalSteps.map((step, i) => (
                    <Text key={i} style={[styles.stepLine, { color: t.textPrimary }]}>
                      {i + 1}. {step}
                    </Text>
                  ))}

                  <Text style={[styles.blockLabel, { color: t.emerald, marginTop: 10 }]}>DO</Text>
                  {p.dos.map((d, i) => (
                    <Text key={i} style={[styles.bulletLine, { color: t.textSecondary }]}>- {d}</Text>
                  ))}

                  <Text style={[styles.blockLabel, { color: t.crimson, marginTop: 10 }]}>DO NOT</Text>
                  {p.donts.map((d, i) => (
                    <Text key={i} style={[styles.bulletLine, { color: t.textSecondary }]}>- {d}</Text>
                  ))}
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 12 },
  backBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '700' },
  sub: { fontSize: 10, fontWeight: '800', letterSpacing: 0.9, marginTop: 2 },
  searchWrap: { paddingHorizontal: 18, gap: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: MIN_TOUCH + 2,
    borderRadius: 18,
    paddingHorizontal: 14,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 10 },
  askBtn: { paddingHorizontal: 12, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  askText: { fontSize: 12, fontWeight: '700' },
  chips: { gap: 8, paddingBottom: 6 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12 },
  chipText: { fontSize: 12, fontWeight: '700' },
  body: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 36, gap: 12 },
  ragCard: { borderRadius: 22, padding: 18 },
  ragHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  ragTag: { fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  ragAnswer: { fontSize: 14, lineHeight: 21 },
  protoCard: { borderRadius: 22, padding: 16 },
  protoHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  protoTitle: { fontSize: 15, fontWeight: '700' },
  protoSummary: { fontSize: 12, lineHeight: 17, marginTop: 3 },
  protoBody: { marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  blockLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginBottom: 6 },
  stepLine: { fontSize: 13, lineHeight: 20, marginBottom: 4 },
  bulletLine: { fontSize: 13, lineHeight: 19, marginBottom: 4 },
});
