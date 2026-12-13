/**
 * New card's two saves in a row: make the card, then save its brief. It never starts the writing, which costs money and
 * stays its own press on the card's page. When the second save fails the card exists, so the page opens it with what was
 * typed; it is never made twice.
 */
import { EMPTY_BRIEF, cleanBrief, type CardBrief } from '@/lib/studioWriter/core';

export type CardPurpose = 'paid' | 'organic';
export interface NewCardTyped {
  project_id: string;
  purpose: CardPurpose;
  /** A profile left out is the company's own default, which the server gives a new card. */
  brief: Partial<CardBrief>;
}
/** A brief that was typed and not saved, on its way to the card's page. */
export interface UnsavedBrief { brief: Partial<CardBrief>; purpose: CardPurpose }

type Act = <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;

/** `made` keeps the card's id between presses, so a second press goes on with the same card. */
export async function saveNewCard(act: Act, typed: NewCardTyped, made: { current: string | null }): Promise<{ cardId: string; unsaved: UnsavedBrief | null }> {
  const { project_id, purpose, brief } = typed;
  if (!made.current) made.current = (await act<{ card_id: string }>('card_create', { project_id, purpose })).card_id;
  const cardId = made.current;
  try {
    await act('card_brief', { card_id: cardId, brief, purpose });
    return { cardId, unsaved: null };
  } catch {
    return { cardId, unsaved: { brief, purpose } };
  }
}

/** The address state that carries an unsaved brief to the card's page. */
export const unsavedBriefState = (unsaved: UnsavedBrief) => ({ unsavedCardBrief: unsaved });

export function readUnsavedBrief(state: unknown): UnsavedBrief | null {
  const raw = state && typeof state === 'object' ? (state as Record<string, unknown>).unsavedCardBrief : null;
  if (!raw || typeof raw !== 'object') return null;
  const { brief, purpose } = raw as Record<string, unknown>;
  return { brief: brief && typeof brief === 'object' ? brief as Partial<CardBrief> : {}, purpose: purpose === 'organic' ? 'organic' : 'paid' };
}

/** New card's own draft, so leaving the form keeps what was typed (L4.4). */
export interface NewCardDraft { project_id: string; purpose: CardPurpose; brief: CardBrief; profileChosen: boolean }
export function cleanNewCardDraft(value: unknown): NewCardDraft {
  const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    project_id: typeof row.project_id === 'string' ? row.project_id : '', purpose: row.purpose === 'organic' ? 'organic' : 'paid',
    brief: cleanBrief(row.brief, EMPTY_BRIEF), profileChosen: row.profileChosen === true,
  };
}
