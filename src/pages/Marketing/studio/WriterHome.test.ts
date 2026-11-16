import { describe, expect, it } from 'vitest';
import type { WritingCard } from '@/lib/studioWriter/client';
import type { CardStep } from '@/lib/studioWriter/core';
import { writerCardsView } from './WriterHome';

const card = (id: string, step: CardStep) => ({ id, step }) as WritingCard;

describe('the writer home cards list (SP-BW-1)', () => {
  it('ignores a status left on once there are no cards, and offers «بطاقة جديدة» to someone who can make cards', () => {
    const view = writerCardsView([], ['words'], true);
    expect(view).toEqual({ filtering: false, list: [], offerNew: true });
    expect(writerCardsView(null, ['brief', 'approved'], true).offerNew).toBe(true);
  });

  it('never offers «بطاقة جديدة» to someone who cannot make cards', () => {
    expect(writerCardsView([], ['words'], false).offerNew).toBe(false);
    expect(writerCardsView([], [], false).offerNew).toBe(false);
  });

  it('filters while there are cards; the empty result then leaves the way out to «مسح التصفية»', () => {
    const cards = [card('a', 'words'), card('b', 'brief')];
    expect(writerCardsView(cards, ['words'], true)).toEqual({ filtering: true, list: [cards[0]], offerNew: false });
    expect(writerCardsView(cards, ['approved'], true)).toEqual({ filtering: true, list: [], offerNew: false });
  });

  it('shows every card with no status on', () => {
    const cards = [card('a', 'words'), card('b', 'brief')];
    expect(writerCardsView(cards, [], true)).toEqual({ filtering: false, list: cards, offerNew: true });
  });
});
