import Fuse from 'fuse.js';
import type { SurvivalProtocol } from '../types';

/**
 * Pure offline retrieval for the Survival Assistant (no React Native imports, so scripts/validate-protocols.mjs can
 * run it under Node). Whole-sentence fuzzy matching failed on natural questions ("my friend was bitten by a dog
 * what do I do"), so this:
 *   1. normalises + tokenises the query (Unicode-aware, Devanagari/Kannada safe) and drops stopwords,
 *   2. expands synonyms (word or phrase level) from survivalSynonyms.json,
 *   3. runs Fuse per token (ignoreLocation) and sums scores per protocol, plus an exact-term bonus,
 *   4. pins CPR / severe-bleeding / choking first when an emergency keyword appears,
 *   5. never returns an empty list: falls back to the 3 closest matches.
 */

export interface SynonymConfig {
  groups: string[][];
  emergencyPins: { terms: string[]; protocolId: string }[];
}

export interface SurvivalSearchResult {
  protocols: SurvivalProtocol[];
  /** true when nothing matched well and `protocols` holds the closest 3 instead. */
  isClosest: boolean;
  /** Protocol id pinned first because of an emergency keyword, if any. */
  pinnedId: string | null;
}

const STOPWORDS = new Set([
  // English
  'a', 'an', 'the', 'and', 'or', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'i', 'me', 'my', 'we', 'our',
  'you', 'your', 'he', 'she', 'his', 'her', 'him', 'they', 'them', 'it', 'its', 'this', 'that', 'what', 'how',
  'do', 'does', 'did', 'should', 'can', 'could', 'would', 'will', 'to', 'of', 'in', 'on', 'at', 'for', 'with',
  'by', 'from', 'now', 'just', 'please', 'help', 'about', 'there', 'here', 'someone', 'somebody', 'person',
  'friend', 'son', 'daughter', 'mother', 'father', 'wife', 'husband', 'got', 'get', 'has', 'have', 'had', 'if',
  'so', 'very', 'up', 'out', 'after', 'when', 'who',
  // Hinglish / Kanglish fillers
  'hai', 'hain', 'ho', 'raha', 'rahi', 'rahe', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'mera', 'meri', 'mere',
  'kya', 'kaise', 'karu', 'karun', 'karen', 'kare', 'karna', 'aur', 'ye', 'yeh', 'woh', 'ab', 'bahut', 'nanna',
  'nanage', 'enu', 'maadali', 'hege', 'ide', 'agide',
]);

export function normalizeQuery(q: string): string {
  return q
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(q: string): string[] {
  const norm = normalizeQuery(q);
  const tokens = norm.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  // Keep non-Latin (Devanagari / Kannada) tokens of any length; Latin tokens need 3+ chars to be meaningful.
  return tokens.filter((t) => !STOPWORDS.has(t) && (t.length >= 3 || /[^\u0000-\u007f]/.test(t)));
}

function containsPhrase(normQuery: string, phrase: string): boolean {
  const p = normalizeQuery(phrase);
  if (!p) return false;
  return ` ${normQuery} `.includes(` ${p} `);
}

export function expandQuery(q: string, cfg: SynonymConfig): string[] {
  const norm = normalizeQuery(q);
  const terms = new Set(tokenize(q));
  for (const group of cfg.groups) {
    if (group.some((term) => containsPhrase(norm, term))) {
      group.forEach((term) => terms.add(normalizeQuery(term)));
    }
  }
  return [...terms].filter(Boolean);
}

export function createSurvivalSearch(protocols: SurvivalProtocol[], cfg: SynonymConfig) {
  const byId = new Map(protocols.map((p) => [p.id, p]));
  const exactTerms = new Map<string, Set<string>>(
    protocols.map((p) => [
      p.id,
      new Set([...p.tags, ...p.synonyms, ...p.hindiKannadaTerms].map((t) => normalizeQuery(t))),
    ])
  );

  const tokenFuse = new Fuse(protocols, {
    includeScore: true,
    ignoreLocation: true,
    threshold: 0.3,
    minMatchCharLength: 3,
    keys: [
      { name: 'title', weight: 0.3 },
      { name: 'tags', weight: 0.25 },
      { name: 'synonyms', weight: 0.25 },
      { name: 'hindiKannadaTerms', weight: 0.1 },
      { name: 'summary', weight: 0.1 },
    ],
  });

  // Loose whole-query index, only used to pick "Closest matches" when the token pass finds nothing.
  const looseFuse = new Fuse(protocols, {
    includeScore: true,
    ignoreLocation: true,
    threshold: 1,
    keys: ['title', 'tags', 'synonyms', 'hindiKannadaTerms', 'summary', 'criticalSteps'],
  });

  function findPin(q: string): string | null {
    const norm = normalizeQuery(q);
    for (const pin of cfg.emergencyPins) {
      if (byId.has(pin.protocolId) && pin.terms.some((t) => containsPhrase(norm, t))) return pin.protocolId;
    }
    return null;
  }

  function search(query: string): SurvivalSearchResult {
    if (!query.trim()) return { protocols, isClosest: false, pinnedId: null };

    const terms = expandQuery(query, cfg);
    const scores = new Map<string, number>();
    for (const term of terms) {
      for (const r of tokenFuse.search(term)) {
        const s = 1 - (r.score ?? 1);
        scores.set(r.item.id, (scores.get(r.item.id) ?? 0) + s);
      }
      for (const [id, set] of exactTerms) {
        if (set.has(term)) scores.set(id, (scores.get(id) ?? 0) + 1);
      }
    }

    let ranked = [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => byId.get(id))
      .filter((p): p is SurvivalProtocol => Boolean(p));

    const pinnedId = findPin(query);
    if (pinnedId) {
      ranked = [byId.get(pinnedId)!, ...ranked.filter((p) => p.id !== pinnedId)];
    }

    if (ranked.length > 0) return { protocols: ranked, isClosest: false, pinnedId };

    const closest = looseFuse
      .search(normalizeQuery(query) || query)
      .slice(0, 3)
      .map((r) => r.item);
    return {
      protocols: closest.length > 0 ? closest : protocols.slice(0, 3),
      isClosest: true,
      pinnedId: null,
    };
  }

  return { search };
}
