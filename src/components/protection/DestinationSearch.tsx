import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { searchPlaces, type PlaceSuggestion } from '../../services/routing';
import { getDesignTokens, MIN_TOUCH } from '../../theme/design';
import type { LatLngPoint } from '../../types';

const DEBOUNCE_MS = 350;
const MIN_CHARS = 3;

interface DestinationSearchProps {
  t: ReturnType<typeof getDesignTokens>;
  value: string;
  onChangeText: (text: string) => void;
  /** A suggestion was tapped: the parent sets the route to it. */
  onSelect: (place: PlaceSuggestion) => void;
  /** The keyboard "go" key: the parent geocodes the typed text. */
  onSubmit: () => void;
  /** Current position, used to rank nearby places first. */
  bias: LatLngPoint | null;
  busy?: boolean;
}

type SearchState = 'idle' | 'loading' | 'done' | 'error';

/**
 * Destination box with inline type-ahead (Photon / OpenStreetMap). Suggestions render as plain rows under the
 * input, not in a nested list, so the card scrolls with the screen; the parent ScrollView uses
 * keyboardShouldPersistTaps="handled" so tapping a row works while the keyboard is open.
 */
export const DestinationSearch: React.FC<DestinationSearchProps> = ({
  t,
  value,
  onChangeText,
  onSelect,
  onSubmit,
  bias,
  busy = false,
}) => {
  const [results, setResults] = useState<PlaceSuggestion[]>([]);
  const [state, setState] = useState<SearchState>('idle');
  const [focused, setFocused] = useState(false);
  /** Text a suggestion was just chosen for: the search is skipped for it. */
  const pickedRef = useRef<string | null>(null);
  const biasRef = useRef(bias);
  biasRef.current = bias;

  useEffect(() => {
    const q = value.trim();
    if (q.length < MIN_CHARS || q === pickedRef.current) {
      setResults([]);
      setState('idle');
      return;
    }
    const controller = new AbortController();
    setState('loading');
    const timer = setTimeout(() => {
      searchPlaces(q, biasRef.current, controller.signal)
        .then((list) => {
          if (controller.signal.aborted) return;
          setResults(list);
          setState('done');
        })
        .catch((e: unknown) => {
          if (controller.signal.aborted || (e instanceof Error && e.name === 'AbortError')) return;
          setResults([]);
          setState('error');
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort(); // a slower, older response can never overwrite a newer one
    };
  }, [value]);

  const showPanel = focused && value.trim().length >= MIN_CHARS && value.trim() !== pickedRef.current && state !== 'idle';

  const pick = (place: PlaceSuggestion) => {
    pickedRef.current = place.title.trim();
    onChangeText(place.title);
    setResults([]);
    setState('idle');
    onSelect(place);
  };

  return (
    <View>
      <View style={styles.inputRow}>
        <TextInput
          value={value}
          onChangeText={(text) => {
            pickedRef.current = null;
            onChangeText(text);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="Search destination (e.g. Mangalore Airport)"
          placeholderTextColor={t.textMuted}
          returnKeyType="go"
          autoCorrect={false}
          onSubmitEditing={onSubmit}
          accessibilityLabel="Destination"
          style={[styles.input, { backgroundColor: t.cardInner, color: t.textPrimary }]}
        />
        <Pressable
          onPress={onSubmit}
          accessibilityRole="button"
          accessibilityLabel="Set destination"
          style={[styles.goBtn, { backgroundColor: t.primaryBg }]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={t.primaryText} />
          ) : (
            <Text style={[styles.goText, { color: t.primaryText }]}>Set</Text>
          )}
        </Pressable>
      </View>

      {showPanel ? (
        <View style={[styles.panel, { backgroundColor: t.cardInner }]}>
          {state === 'loading' && results.length === 0 ? (
            <View style={styles.statusRow}>
              <ActivityIndicator size="small" color={t.textMuted} />
              <Text style={[styles.statusText, { color: t.textMuted }]}>Searching places…</Text>
            </View>
          ) : null}
          {state === 'error' ? (
            <View style={styles.statusRow}>
              <MaterialCommunityIcons name="alert-circle-outline" size={16} color={t.amber} />
              <Text style={[styles.statusText, { color: t.textSecondary }]}>
                Place search is unavailable right now. Type the full name and tap Set.
              </Text>
            </View>
          ) : null}
          {state === 'done' && results.length === 0 ? (
            <View style={styles.statusRow}>
              <MaterialCommunityIcons name="map-search-outline" size={16} color={t.textMuted} />
              <Text style={[styles.statusText, { color: t.textMuted }]}>No places found for “{value.trim()}”.</Text>
            </View>
          ) : null}
          {results.map((place, i) => (
            <Pressable
              key={place.id}
              onPress={() => pick(place)}
              accessibilityRole="button"
              accessibilityLabel={`${place.title}${place.subtitle ? `, ${place.subtitle}` : ''}`}
              style={({ pressed }) => [
                styles.row,
                i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
                pressed && { backgroundColor: t.cardPressed },
              ]}
            >
              <MaterialCommunityIcons name="map-marker-outline" size={18} color={t.blue} />
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { color: t.textPrimary }]} numberOfLines={1}>
                  {place.title}
                </Text>
                {place.subtitle ? (
                  <Text style={[styles.rowSub, { color: t.textMuted }]} numberOfLines={1}>
                    {place.subtitle}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))}
          <Text style={[styles.attribution, { color: t.textMuted }]}>© OpenStreetMap contributors · Photon</Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  inputRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  input: { flex: 1, minHeight: 44, borderRadius: 14, paddingHorizontal: 14, fontSize: 14 },
  goBtn: { minWidth: 64, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  goText: { fontSize: 14, fontWeight: '600' },
  panel: { marginTop: 8, borderRadius: 14, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: MIN_TOUCH, paddingHorizontal: 12, paddingVertical: 8 },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 14, fontWeight: '500' },
  rowSub: { fontSize: 12, fontWeight: '400', marginTop: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: MIN_TOUCH, paddingHorizontal: 12 },
  statusText: { flex: 1, fontSize: 12, fontWeight: '400', lineHeight: 17 },
  attribution: { fontSize: 10, fontWeight: '500', letterSpacing: 0.4, paddingHorizontal: 12, paddingVertical: 8 },
});
