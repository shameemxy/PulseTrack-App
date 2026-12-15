import { FunctionsHttpError } from '@supabase/supabase-js';
import protocolsData from '../data/survivalProtocols.json';
import synonymsData from '../data/survivalSynonyms.json';
import { isBackendConfigured } from '../config/env';
import { useAppStore } from '../stores/useAppStore';
import { supabase, ensureSession } from './supabase';
import { createSurvivalSearch, type SurvivalSearchResult, type SynonymConfig } from './survivalSearch';
import type { SurvivalProtocol } from '../types';

const typedProtocols = protocolsData as SurvivalProtocol[];
const searcher = createSurvivalSearch(typedProtocols, synonymsData as SynonymConfig);

export interface RagTurn {
  role: 'user' | 'model';
  text: string;
}

export interface RagAnswer {
  /** online_ai: Gemini answered. offline_corpus: offline protocol shown (no backend, or AI failed). */
  mode: 'online_ai' | 'offline_corpus';
  /** For online answers: grounded in retrieved protocols, or general first-aid guidance. */
  sourceType: 'protocol' | 'general' | null;
  answer: string;
  steps: string[];
  /** Helpline to call now (e.g. "108"), or null. */
  callNow: string | null;
  groundedProtocolIds: string[];
  matchedProtocols: SurvivalProtocol[];
  /** Why the AI could not answer (e.g. "Gemini HTTP 404", "blocked: SAFETY"), shown honestly in the UI. */
  aiError: string | null;
}

const PHONE_RE = /^(?:\d{3,6}|1800\d{6,7})$/;

async function readFunctionError(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    const res = error.context as Response | undefined;
    try {
      const body = (await res?.json()) as { error?: string; reason?: string } | undefined;
      const main = body?.error ?? `HTTP ${res?.status ?? '?'}`;
      return body?.reason && main === 'blocked' ? `blocked: ${body.reason}` : main;
    } catch {
      return `HTTP ${res?.status ?? '?'}`;
    }
  }
  if (error instanceof Error) return error.message.slice(0, 120);
  return 'unknown error';
}

export class SurvivalGuideService {
  public static readonly protocols = typedProtocols;

  public static searchDetailed(query: string): SurvivalSearchResult {
    return searcher.search(query);
  }

  public static search(query: string): SurvivalProtocol[] {
    return searcher.search(query).protocols;
  }

  public static getByCategory(category: string): SurvivalProtocol[] {
    if (!category || category === 'all') return typedProtocols;
    return typedProtocols.filter((p) => p.category === category);
  }

  public static async askHybridAssistant(query: string, history: RagTurn[] = []): Promise<RagAnswer> {
    const topMatches = this.search(query).slice(0, 4);

    if (!isBackendConfigured) {
      return this.offline(topMatches, 'backend not configured');
    }

    try {
      // survival-rag requires a signed-in (anonymous is fine) session.
      await ensureSession();
      const { data, error } = await supabase.functions.invoke('survival-rag', {
        body: {
          query,
          language: useAppStore.getState().language,
          history: history.slice(-4),
          contextProtocols: topMatches.map((p) => ({
            id: p.id,
            title: p.title,
            summary: p.summary,
            criticalSteps: p.criticalSteps,
            donts: p.donts,
            helpline: p.helpline,
            source: p.source,
          })),
        },
      });

      if (error) {
        const reason = await readFunctionError(error);
        console.warn('[SurvivalGuide] survival-rag failed:', reason);
        return this.offline(topMatches, reason);
      }

      const res = data as {
        answer?: string;
        steps?: string[];
        call_now?: string | null;
        grounded_protocol_ids?: string[];
        source_type?: 'protocol' | 'general';
      } | null;
      const answer = res?.answer?.trim() ?? '';
      const steps = Array.isArray(res?.steps) ? res!.steps.filter((s) => typeof s === 'string' && s.trim()) : [];
      if (!answer && steps.length === 0) {
        return this.offline(topMatches, 'empty AI response');
      }
      const callNow = res?.call_now && PHONE_RE.test(res.call_now.replace(/\D/g, '')) ? res.call_now.replace(/\D/g, '') : null;
      return {
        mode: 'online_ai',
        sourceType: res?.source_type === 'protocol' ? 'protocol' : 'general',
        answer,
        steps,
        callNow,
        groundedProtocolIds: res?.grounded_protocol_ids ?? [],
        matchedProtocols: topMatches,
        aiError: null,
      };
    } catch (err) {
      const reason = await readFunctionError(err);
      console.warn('[SurvivalGuide] survival-rag unreachable:', reason);
      return this.offline(topMatches, reason);
    }
  }

  private static offline(matches: SurvivalProtocol[], aiError: string): RagAnswer {
    const primary = matches[0];
    return {
      mode: 'offline_corpus',
      sourceType: null,
      answer: primary
        ? `Offline protocol: ${primary.title}`
        : 'Call 112 or 108 immediately if someone is in danger.',
      steps: primary ? primary.criticalSteps : [],
      callNow: primary?.helpline ?? '112',
      groundedProtocolIds: primary ? [primary.id] : [],
      matchedProtocols: matches,
      aiError,
    };
  }
}
