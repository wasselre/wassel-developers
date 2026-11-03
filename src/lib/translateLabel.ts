/**
 * Live label translator — calls /api/translate with the user's typed text and
 * returns the matching Arabic + English labels and a clean snake_case slug.
 *
 * Used by the Builder to fill the "other" language and slug automatically when
 * the user creates models, sections, fields, dropdown options, and groups.
 * Replaces the old stub that copied input as-is and produced `item_<timestamp>`
 * slugs for any Arabic input.
 *
 * Caching: results are memoized in-memory per (input + kind) for the lifetime
 * of the page — re-typing or re-blurring the same input doesn't re-call the
 * API. In-flight calls dedupe via a promise registry so concurrent requests
 * for the same input collapse to a single network call.
 *
 * Failure posture: throws — callers must surface the error (toast + block save).
 * Per CLAUDE.md "no silent failures": we never silently fall back to gibberish.
 *
 * With no translator in this deployment (`labelTranslatorOn()` is false) the
 * call asks the person for the other language instead, through LabelPrompt, and
 * rejects with LabelPromptCancelled if they decline. So call it only from a save
 * path: background and bulk callers check `labelTranslatorOn()` first.
 */

import { supabase } from '@/lib/supabase';
import { serviceOn } from '@/lib/services';
import { slugify } from '@/lib/autoTranslate';

export type TranslationKind =
  | 'model'
  | 'section'
  | 'field'
  | 'option'
  | 'group'
  | 'workflow'
  | 'dashboard'
  | 'role'
  | 'profile'
  | 'generic';

export interface TranslatedLabel {
  label_ar: string;
  label_en: string;
  name: string;
}

interface ApiResponse {
  ok?: boolean;
  label_ar?: string;
  label_en?: string;
  name?: string;
  error?: string;
}

const cache = new Map<string, TranslatedLabel>();
const inFlight = new Map<string, Promise<TranslatedLabel>>();

function cacheKey(input: string, kind: TranslationKind): string {
  return `${kind}::${input.trim()}`;
}

async function authHeader(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Detect input language by sampling Arabic codepoints. Returns 'ar' if any
 * Arabic letter is present, else 'en'. Used as a hint for the model.
 */
export function detectInputLanguage(input: string): 'ar' | 'en' {
  return /[؀-ۿ]/.test(input) ? 'ar' : 'en';
}

/** False while this deployment has no translator: labels are then typed by hand. */
export function labelTranslatorOn(): boolean {
  return serviceOn('/api/translate');
}

/** The person chose not to give the other language. Not a failure: nothing to report. */
export class LabelPromptCancelled extends Error {
  constructor() {
    super('label prompt cancelled');
    this.name = 'LabelPromptCancelled';
  }
}

export interface LabelQuestion {
  input: string;
  /** The language to ask for. English when the text has no Latin letters, because the slug derives from it. */
  ask: 'ar' | 'en';
  answer: (other: string) => void;
  cancel: () => void;
}

let question: LabelQuestion | null = null;
const listeners = new Set<() => void>();
const publish = (next: LabelQuestion | null) => {
  question = next;
  listeners.forEach((listener) => listener());
};

/** For LabelPrompt (useSyncExternalStore). */
export const labelQuestions = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  current: (): LabelQuestion | null => question,
};

/** True when the typed answer can stand as the label in that language. */
export function validLabelAnswer(answer: string, ask: 'ar' | 'en'): boolean {
  return ask === 'en' ? /[a-zA-Z]/.test(answer) : /[؀-ۿ]/.test(answer);
}

/** Both labels and the slug from what the person typed. The slug needs Latin letters. */
export function labelsFromAnswer(input: string, other: string, ask: 'ar' | 'en'): TranslatedLabel {
  const label_ar = ask === 'ar' ? other : input;
  const label_en = ask === 'en' ? other : input;
  return { label_ar, label_en, name: slugify(label_en) };
}

function askForOtherLanguage(input: string, key: string): Promise<TranslatedLabel> {
  const ask = /[a-zA-Z]/.test(input) ? 'ar' : 'en';
  return new Promise((resolve, reject) => {
    publish({
      input,
      ask,
      answer: (other) => {
        const result = labelsFromAnswer(input, other.trim(), ask);
        cache.set(key, result);
        publish(null);
        resolve(result);
      },
      cancel: () => {
        publish(null);
        reject(new LabelPromptCancelled());
      },
    });
  });
}

/**
 * Translate a single label. Throws on failure — callers should toast + block
 * the save flow rather than persist a half-translated record.
 */
export async function translateLabel(
  input: string,
  kind: TranslationKind = 'generic',
  signal?: AbortSignal,
): Promise<TranslatedLabel> {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('translateLabel: input is empty');
  }

  const key = cacheKey(trimmed, kind);
  const cached = cache.get(key);
  if (cached) return cached;

  const existing = inFlight.get(key);
  if (existing) return existing;

  if (!labelTranslatorOn()) return askForOtherLanguage(trimmed, key);

  const sourceLang = detectInputLanguage(trimmed);

  const promise = (async (): Promise<TranslatedLabel> => {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(await authHeader()),
      },
      body: JSON.stringify({ input: trimmed, source_lang: sourceLang, kind }),
      signal,
    });

    let body: ApiResponse;
    try {
      body = (await res.json()) as ApiResponse;
    } catch {
      throw new Error(`Translation API returned non-JSON (HTTP ${res.status})`);
    }

    if (!res.ok || !body.ok) {
      throw new Error(body.error ?? `Translation API failed (HTTP ${res.status})`);
    }

    const result: TranslatedLabel = {
      label_ar: (body.label_ar ?? '').trim(),
      label_en: (body.label_en ?? '').trim(),
      name: (body.name ?? '').trim(),
    };

    if (!result.label_ar || !result.label_en || !result.name) {
      throw new Error('Translation API returned an incomplete payload');
    }

    cache.set(key, result);
    return result;
  })();

  inFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlight.delete(key);
  }
}

/**
 * Read-only peek at the cache — used by hooks to render a synchronous initial
 * value when the user re-opens a modal with the same text already cached.
 */
export function peekTranslationCache(
  input: string,
  kind: TranslationKind = 'generic',
): TranslatedLabel | null {
  return cache.get(cacheKey(input.trim(), kind)) ?? null;
}

/**
 * Clear the in-memory cache. Exposed for tests and for the rare case where
 * the user fixes a translation manually and we want subsequent matches to
 * reflect the override (the override gets cached on save, so this is mostly
 * a safety hatch).
 */
export function clearTranslationCache(): void {
  cache.clear();
}
