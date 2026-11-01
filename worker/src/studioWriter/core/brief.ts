// GENERATED from src/lib/studioWriter/core/brief.ts by scripts/sync-writer-core.mjs. Edit that file and re-run the script.
/**
 * One card: a brief a person fills in, and the words a writing profile writes for
 * it. Shared by the endpoint that moves a card, the worker that writes it and the
 * screens. A card's step:
 *
 *   brief → writing → words → approved
 *
 * The worker owns `writing`; every other step waits for a person. Designing a
 * post is not part of this: the designer has not been built.
 */
export type CardStep = 'brief' | 'writing' | 'words' | 'approved';

export const CTA_MAX = 30;
export const BRIEF_TEXT_MAX = 600;

/** What a person asks of one card. */
export interface CardBrief {
  /** The goals' keys; the first leads. */
  goals: string[];
  focus: string | null;
  /** The call to action, exactly as written; null means none. */
  cta: string | null;
  writer_note: string | null;
  /** The approved writing profile that writes this card. */
  writing_profile_id: string | null;
}

export const EMPTY_BRIEF: CardBrief = { goals: [], focus: null, cta: null, writer_note: null, writing_profile_id: null };

/** A brief as a person may send it: unknown keys dropped, text trimmed and capped. */
export function cleanBrief(raw: unknown, base: CardBrief = EMPTY_BRIEF): CardBrief {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const line = (v: unknown, max: number, fallback: string | null): string | null => {
    if (v === undefined) return fallback;
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
  };
  const goals = Array.isArray(r.goals) ? r.goals.filter((x): x is string => typeof x === 'string' && x.length > 0) : base.goals;
  return {
    goals: [...new Set(goals)].slice(0, 9),
    focus: line(r.focus, BRIEF_TEXT_MAX, base.focus),
    cta: line(r.cta, CTA_MAX, base.cta),
    writer_note: line(r.writer_note, BRIEF_TEXT_MAX, base.writer_note),
    writing_profile_id: r.writing_profile_id === null ? null
      : typeof r.writing_profile_id === 'string' && /^[0-9a-f-]{36}$/i.test(r.writing_profile_id) ? r.writing_profile_id : base.writing_profile_id,
  };
}

export interface Issue {
  code: string;
  severity: 'error' | 'warning';
  message_ar: string;
  message_en: string;
}

/** Exactly what the writer was shown to learn from (E1…): the people reading the card see it too. */
export interface ShownExample { id: string; post_id: string; text: string }

export interface CardProfileRef {
  id: string;
  version: number;
  name_ar: string;
  name_en: string;
  pieces: { key: string; label_en: string; label_ar?: string; count_max: number }[];
}

/** The words a profile wrote, and what the checks found. */
export interface CardDraft {
  /** The pieces in reading order: the first one-line piece, the other one-line pieces, every list line. */
  headline: string;
  sub: string;
  benefits: string[];
  caption: string;
  /** One field per piece of the profile (a line, or a list). */
  pieces: Record<string, string | string[]>;
  claims: { wording: string; fact_ids: string[]; where: string }[];
  example_ids: string[];
  /** What the fact check and the profile's shape check found. They never rewrite the words. */
  issues: Issue[];
  /** The writer's note when the facts could not fill the goal or a piece. */
  gap: string;
  gap_ar: string;
  written_at: string;
  /** A person changed the words after the writer. */
  edited: boolean;
  shown: ShownExample[];
  profile: CardProfileRef;
}
