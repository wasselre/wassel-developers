import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WritingCard } from '@/lib/studioWriter/client';
import { EMPTY_BRAND, EMPTY_BRIEF, type CardDraft } from '@/lib/studioWriter/core';
import { Studio } from '../StudioWorkspace';
import { CardPage, cardStage } from './CardPage';

const app = vi.hoisted(() => ({ language: 'en', authUid: 'person', currentUserId: 'person', addToast: () => undefined }));
const access = vi.hoisted(() => ({ held: new Set<string>() }));
const api = vi.hoisted(() => ({ card: vi.fn(), profiles: vi.fn(), currentVersions: vi.fn(), brand: vi.fn(), company: vi.fn(), setup: vi.fn(), act: vi.fn(), subscribe: () => () => undefined }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (state: typeof app) => unknown) => pick(app), { getState: () => app, setState: () => undefined, subscribe: () => () => undefined }) }));
vi.mock('@/lib/access/useAccess', async (load) => ({ ...await load<object>(), useHas: (_kind: string, key: string) => access.held.has(key) }));
vi.mock('@/lib/studioWriter/client', async (load) => ({ ...await load<object>(), useWriterApi: () => api, useWriterLive: () => undefined }));

const CARD = '00000000-0000-4000-8000-000000000080', PROJECT = '00000000-0000-4000-8000-000000000001', PROFILE = '00000000-0000-4000-8000-000000000060';
const draft = (patch: Partial<CardDraft> = {}): CardDraft => ({
  headline: 'A quiet home', sub: '', benefits: ['Three bedrooms'], caption: 'Ask for the details.', pieces: { headline: 'A quiet home', features: ['Three bedrooms'] },
  claims: [], example_ids: [], issues: [], gap: '', gap_ar: '', written_at: '2026-12-01T09:00:00Z', edited: false, shown: [],
  profile: { id: PROFILE, version: 1, name_ar: 'قائمة', name_en: 'Feature list', pieces: [{ key: 'headline', label_en: 'Headline', count_max: 1 }, { key: 'features', label_en: 'Features', count_max: 3 }] }, ...patch,
});
const card = (patch: Partial<WritingCard> = {}): WritingCard => ({
  id: CARD, project_id: PROJECT, purpose: 'paid', step: 'words', brief: { ...EMPTY_BRIEF, goals: ['price'], writing_profile_id: PROFILE }, draft: draft(), attention: null,
  ai_cost_usd: null, content_id: null, approved_at: null, created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z', ...patch,
});
const studio = {
  ar: false, project: '', data: { projects: [{ id: PROJECT, project_name: 'Oasis' }], content: [], tasks: [] }, busy: false,
  text: (_ar: string, en: string) => en, projectName: () => 'Oasis', href: (path: string) => path,
} as unknown as NonNullable<React.ContextType<typeof Studio>>;

let renderer: ReactTestRenderer | undefined;
const root = () => renderer!.root;
const saidBy = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : saidBy(child))).join('');
const open = () => act(async () => {
  renderer = create(<MemoryRouter initialEntries={[`/m/studio/cards/${CARD}`]}><Studio.Provider value={studio}><Routes>
    <Route path="/m/studio/cards/:cardId" element={<CardPage />} />
  </Routes></Studio.Provider></MemoryRouter>);
});
const button = (name: string) => root().findAll((node) => node.type === 'button' && saidBy(node).startsWith(name))[0]!;
const press = (name: string) => act(async () => { await button(name).props.onClick({ preventDefault: () => undefined }); });
/** The element whose children are the page's two columns: every child of it takes a column. */
const columns = () => root().findAll((node) => typeof node.type === 'string' && /(^|\s)(sec-two|st-cols__grid)(\s|$)/.test(String(node.props.className ?? '')))[0]!;
const messageWith = (text: string) => root().findAll((node) => typeof node.type === 'string' && node.children.includes(text))[0]!;
const within = (node: ReactTestInstance, box: ReactTestInstance) => { for (let at: ReactTestInstance | null = node; at; at = at.parent) if (at === box) return true; return false; };

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal('window', { setTimeout, clearTimeout, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }), localStorage: {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); },
  } });
  access.held = new Set(['studio.view', 'studio.make', 'studio.approve']);
  api.card.mockReset().mockResolvedValue(card()); api.profiles.mockReset().mockResolvedValue([]); api.currentVersions.mockReset().mockResolvedValue([]);
  api.brand.mockReset().mockResolvedValue(EMPTY_BRAND); api.company.mockReset().mockResolvedValue(null); api.act.mockReset().mockResolvedValue({});
});
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; vi.unstubAllGlobals(); });

describe('a message on the card page', () => {
  it('is drawn outside the two columns after "Approve the words", so the words stay where they were', async () => {
    await open();
    expect(columns().children).toHaveLength(2);
    api.card.mockResolvedValue(card({ step: 'approved', updated_at: '2026-12-01T10:00:00Z' }));
    await press('Approve the words');
    expect(api.act).toHaveBeenCalledWith('card_approve', { card_id: CARD });
    const message = messageWith('Words approved.');
    expect(within(message, columns())).toBe(false);
    expect(columns().children).toHaveLength(2);
  });

  it('is drawn outside the two columns when an action is refused', async () => {
    await open();
    api.act.mockRejectedValue(new Error('offline'));
    await press('Approve the words');
    const alert = root().findAll((node) => typeof node.type === 'string' && node.props.role === 'alert')[0]!;
    expect(within(alert, columns())).toBe(false);
    expect(columns().children).toHaveLength(2);
  });
});

const says = (text: string) => saidBy(root()).includes(text);
const field = (label: string) => {
  const tag = root().find((node) => node.type === 'label' && saidBy(node).startsWith(label));
  return root().find((node) => ['input', 'textarea'].includes(String(node.type)) && node.props.id === tag.props.htmlFor);
};
const type = (label: string, value: string) => act(async () => { field(label).props.onChange({ target: { value }, currentTarget: { value } }); });
const phone = () => saidBy(root().findByType('article'));

describe('the words on the card page', () => {
  it('show in the phone as they are typed, and Approve waits for the edit to be saved', async () => {
    await open();
    expect(phone()).toContain('A quiet home');
    await type('Headline', 'A bright home'); await type('Caption', 'Come and see it.');
    expect(phone()).toContain('A bright home');
    expect(phone()).toContain('Come and see it.');
    expect(phone()).not.toContain('A quiet home');
    expect(button('Approve the words').props.disabled).toBe(true);
    expect(says('Save the edit first.')).toBe(true);
    await press('Save the edit');
    expect(api.act.mock.calls).toEqual([['card_words', { card_id: CARD, pieces: { headline: 'A bright home', features: ['Three bedrooms'] }, caption: 'Come and see it.' }]]);
  });

  it('carry the card\'s own call to action and say the preview is the words only, not that nothing draws them', async () => {
    api.card.mockResolvedValue(card({ brief: { ...EMPTY_BRIEF, cta: 'Call us' } }));
    await open();
    expect(phone()).toContain('Call us');
    expect(phone()).toContain('Sponsored');
    expect(says('This preview shows the words only, not the finished design.')).toBe(true);
    expect(says('not built')).toBe(false);
  });

  it('leave the button out of an organic post, which has none', async () => {
    api.card.mockResolvedValue(card({ purpose: 'organic', brief: { ...EMPTY_BRIEF, cta: 'Call us' } }));
    await open();
    expect(phone()).not.toContain('Call us');
    expect(phone()).not.toContain('Sponsored');
  });

  it('keep every finding, gap, note and what the writer read', async () => {
    api.card.mockResolvedValue(card({ draft: draft({ edited: true, gap: 'No delivery date.', shown: [{ id: 'E1', post_id: 'p', text: 'An earlier post' }], issues: [
      { code: 'a', severity: 'error', message_ar: '', message_en: 'A wrong number' }, { code: 'b', severity: 'warning', message_ar: '', message_en: 'A long headline' }] }) }));
    await open();
    for (const text of ['A wrong number', 'A long headline', 'No delivery date.', 'What the writer read', 'An earlier post', 'The words were edited after the writer', 'What do you want changed?', 'Write it again']) expect(says(text)).toBe(true);
  });

  it('are read only without studio.make, and cannot be approved without studio.approve', async () => {
    access.held = new Set(['studio.view']);
    await open();
    expect(field('Headline').props.readOnly).toBe(true);
    expect(root().findAll((node) => node.type === 'button' && /^(Approve|Write|Save)/.test(saidBy(node)))).toEqual([]);
    expect(says('Someone who can approve writing approves these.')).toBe(true);
  });
});

describe('the brief on the card page', () => {
  it('starts the writing only when Write is pressed, after saving the brief, with a goal and a profile', async () => {
    api.profiles.mockResolvedValue([{ id: PROFILE, profile_no: 1, name_en: 'Feature list', name_ar: 'قائمة', status: 'approved', approved_version: 1 }]);
    api.card.mockResolvedValue(card({ step: 'brief', draft: null, brief: EMPTY_BRIEF }));
    await open();
    expect(button('Write').props.disabled).toBe(true);
    expect(says('Choose a goal and a writing profile first.')).toBe(true);
    act(() => renderer!.unmount());
    api.card.mockResolvedValue(card({ step: 'brief', draft: null }));
    await open(); await press('Write');
    expect(api.act.mock.calls.map(([name]) => name)).toEqual(['card_brief', 'card_write']);
  });

  it('can be read and not changed without studio.make', async () => {
    access.held = new Set(['studio.view']);
    api.card.mockResolvedValue(card({ step: 'brief', draft: null }));
    await open();
    expect(root().findByType('fieldset').props.disabled).toBe(true);
    expect(root().findAll((node) => node.type === 'button' && ['Write', 'Save'].includes(saidBy(node)))).toEqual([]);
  });
});

it('puts a card on its stage, and a sent one after an approved one', () => {
  expect((['brief', 'writing', 'words', 'approved'] as const).map((step) => cardStage({ step, content_id: null }))).toEqual([0, 1, 2, 3]);
  expect(cardStage({ step: 'approved', content_id: 'x' })).toBe(4);
  expect(cardStage({ step: 'words', content_id: 'x' })).toBe(2);
});
