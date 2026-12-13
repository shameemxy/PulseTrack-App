import Fuse from 'fuse.js';
import protocolsData from '../data/survivalProtocols.json';
import { isBackendConfigured } from '../config/env';
import { useAppStore } from '../stores/useAppStore';
import { supabase, ensureSession } from './supabase';
import type { SurvivalProtocol } from '../types';

const typedProtocols = protocolsData as SurvivalProtocol[];

const fuseIndex = new Fuse(typedProtocols, {
  includeScore: true,
  threshold: 0.38,
  keys: [
    { name: 'title', weight: 0.4 },
    { name: 'tags', weight: 0.3 },
    { name: 'summary', weight: 0.2 },
    { name: 'criticalSteps', weight: 0.1 },
  ],
});

export interface RagAnswer {
  mode: 'online_ai' | 'offline_corpus';
  answer: string;
  matchedProtocols: SurvivalProtocol[];
}

export class SurvivalGuideService {
  public static search(query: string): SurvivalProtocol[] {
    if (!query || query.trim().length === 0) return typedProtocols;
    return fuseIndex.search(query.trim()).map((r) => r.item);
  }

  public static getByCategory(category: string): SurvivalProtocol[] {
    if (!category || category === 'all') return typedProtocols;
    return typedProtocols.filter((p) => p.category === category);
  }

  public static async askHybridAssistant(query: string): Promise<RagAnswer> {
    const topMatches = this.search(query).slice(0, 3);
    const language = useAppStore.getState().language;

    if (!isBackendConfigured) {
      return {
        mode: 'offline_corpus',
        answer: this.formatOfflineFallback(topMatches),
        matchedProtocols: topMatches,
      };
    }

    try {
      // survival-rag requires a signed-in (anonymous is fine) session.
      await ensureSession();
      const { data, error } = await supabase.functions.invoke('survival-rag', {
        body: {
          query,
          language,
          contextProtocols: topMatches.map((p) => ({
            title: p.title,
            summary: p.summary,
            criticalSteps: p.criticalSteps,
            donts: p.donts,
          })),
        },
      });

      const aiText = (data as { answer?: string } | null)?.answer;
      if (!error && aiText && aiText.trim().length > 0) {
        return {
          mode: 'online_ai',
          answer: aiText.trim(),
          matchedProtocols: topMatches,
        };
      }
    } catch {
      /* fall through to offline corpus */
    }

    return {
      mode: 'offline_corpus',
      answer: this.formatOfflineFallback(topMatches),
      matchedProtocols: topMatches,
    };
  }

  private static formatOfflineFallback(matches: SurvivalProtocol[]): string {
    if (matches.length === 0) {
      return 'No exact offline protocol matched your query. Call 112 or 108 immediately if someone is in danger, or browse the categories below.';
    }
    const primary = matches[0];
    const steps = primary.criticalSteps.map((s, i) => `${i + 1}. ${s}`).join('\n');
    return `Offline Protocol — ${primary.title}:\n\n${steps}`;
  }
}
