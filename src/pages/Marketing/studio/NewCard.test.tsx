import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileRow, ProfileVersion, WritingCard } from '@/lib/studioWriter/client';
import { EMPTY_BRAND, EMPTY_BRIEF, cleanProfileSpec, type ProfileSample } from '@/lib/studioWriter/core';
import { Studio } from '../StudioWorkspace';
import { CardPage } from './CardPage';
import { cleanNewCardDraft, readUnsavedBrief, saveNewCard, unsavedBriefState } from './NewCardSave';
import { approvedSample } from './writerBrief';
import { WriterHome } from './WriterHome';

const app = vi.hoisted(() => ({ language: 'en', authUid: 'person', currentUserId: 'person', addToast: () => undefined }));
const access = vi.hoisted(() => ({ held: new Set<string>() }));
const api = vi.hoisted(() => ({ cards: vi.fn(), card: vi.fn(), profiles: vi.fn(), currentVersions: vi.fn(), brand: vi.fn(), company: vi.fn(), setup: vi.fn(), act: vi.fn(), subscribe: () => () => undefined }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (state: typeof app) => unknown) => pick(app), { getState: () => app, setState: () => undefined, subscribe: () => () => undefined }) }));
vi.mock('@/lib/access/useAccess', async (load) => ({ ...await load<object>(), useHas: (_kind: string, key: string) => access.held.has(key) }));
vi.mock('@/lib/studioWriter/client', async (load) => ({ ...await load<object>(), useWriterApi: () => api, useWriterLive: () => undefined }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CARD = id(80), PROJECT = id(1), FEATURES = id(60), LOCATION = id(61);
const profile = (n: number, name: string, patch: Partial<ProfileRow> = {}) => ({ id: n === 1 ? FEATURES : LOCATION, profile_no: n, name_ar: name, name_en: name, status: 'approved', current_version: 2, approved_version: 1, ...patch }) as ProfileRow;
const sample = (patch: Partial<ProfileSample>): ProfileSample => ({
  goal: 'space', purpose: 'paid', project_id: PROJECT, project_name: 'Palms', words: { headline: 'Room for everyone', caption: 'Ask today.' }, gap: '', fact_issues: [], shape_issues: [], model: '', seconds: 0, ...patch,
});
const version = (profileId: string, n: number, samples: ProfileSample[]) => ({ profile_id: profileId, version: n, samples, spec: cleanProfileSpec({ design: { pieces: [{ key: 'headline', label_en: 'Headline', count_max: 1 }] } }) }) as unknown as ProfileVersion;
const VERSIONS = [version(FEATURES, 1, [sample({})]), version(FEATURES, 2, [sample({ words: { headline: 'Not approved yet', caption: '' } })]), version(LOCATION, 1, [])];
const made = (patch: Partial<WritingCard> = {}): WritingCard => ({
  id: CARD, project_id: PROJECT, purpose: 'paid', step: 'brief', brief: { ...EMPTY_BRIEF, writing_profile_id: FEATURES }, draft: null, attention: null, ai_cost_usd: null, content_id: null, approved_at: null,
  created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z', ...patch,
});
const studio = (projects = [{ id: PROJECT, project_name: 'Oasis' }]) => ({
  ar: false, project: '', data: { projects, content: [], tasks: [] }, busy: false, text: (_ar: string, en: string) => en, projectName: () => 'Oasis', href: (path: string) => path,
}) as unknown as NonNullable<React.ContextType<typeof Studio>>;

let renderer: ReactTestRenderer | undefined, at = '', stored: Map<string, string>;
const root = () => renderer!.root;
const saidBy = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : saidBy(child))).join('');
const says = (text: string) => saidBy(root()).includes(text);
const buttons = (name: string) => root().findAll((node) => node.type === 'button' && saidBy(node).startsWith(name));
const button = (name: string) => { const found = buttons(name)[0]; if (!found) throw new Error(`no button «${name}»`); return found; };
const press = (name: string) => act(async () => { await button(name).props.onClick({ preventDefault: () => undefined, currentTarget: {} }); });
const field = (label: string) => {
  const tag = root().find((node) => node.type === 'label' && saidBy(node).startsWith(label));
  return root().find((node) => ['input', 'textarea'].includes(String(node.type)) && node.props.id === tag.props.htmlFor);
};
const type = (label: string, value: string) => act(async () => { field(label).props.onChange({ target: { value }, currentTarget: { value } }); });
const actions = () => api.act.mock.calls.map(([name]) => name as string);
function Address() { const location = useLocation(); at = location.pathname; return null; }
const open = (projects?: { id: string; project_name: string }[]) => act(async () => {
  renderer = create(<MemoryRouter initialEntries={['/m/studio']}><Studio.Provider value={studio(projects)}><Address /><Routes>
    <Route path="/m/studio" element={<WriterHome />} /><Route path="/m/studio/cards/:cardId" element={<CardPage />} />
  </Routes></Studio.Provider></MemoryRouter>, { createNodeMock: () => null });
});
/** The writer's answers; `refuse` names the actions that fail. */
const answers = (refuse: Record<string, number> = {}) => api.act.mockImplementation(async (action: string) => {
  if (refuse[action]) { refuse[action] -= 1; throw new Error('offline'); }
  return action === 'card_create' ? { card_id: CARD } : {};
});

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('HTMLElement', class {}); vi.stubGlobal('Node', class {}); vi.stubGlobal('requestAnimationFrame', () => 0); vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('document', { activeElement: null, getElementById: () => null, addEventListener: () => undefined, removeEventListener: () => undefined, querySelector: () => null, querySelectorAll: () => [], documentElement: { style: { setProperty: () => undefined, removeProperty: () => undefined } }, body: {} });
  vi.stubGlobal('window', { setTimeout, clearTimeout, scrollX: 0, scrollY: 0, scrollTo: () => undefined, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }), localStorage: {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); },
  } });
  access.held = new Set(['studio.view', 'studio.make', 'studio.approve']);
  for (const read of [api.cards, api.card, api.profiles, api.currentVersions, api.brand, api.company, api.setup, api.act]) read.mockReset();
  api.cards.mockResolvedValue([made()]); api.card.mockResolvedValue(made()); api.brand.mockResolvedValue({ ...EMPTY_BRAND, name_en: 'Sample company' }); api.company.mockResolvedValue(null);
  api.profiles.mockResolvedValue([profile(1, 'Feature list'), profile(2, 'Location')]); api.currentVersions.mockResolvedValue(VERSIONS);
  api.setup.mockResolvedValue({ enabled: true, default_profile_id: FEATURES, brand_named: true, projects_with_facts: 1, approved_profiles: 2 });
  answers();
});
afterEach(async () => {
  if (renderer) act(() => renderer!.unmount());
  renderer = undefined;
  await new Promise((done) => setTimeout(done, 5));
  vi.unstubAllGlobals();
});

describe('New card', () => {
  it('makes the card, saves its brief with the typed choices, opens it, and never starts the writing', async () => {
    await open(); await press('New card');
    await press('Organic post'); await press('2 · Location'); await press('Book your visit'); await type('Focus', 'The garden'); await type('A note', 'Keep it short');
    await press('Continue to the brief');
    expect(api.act.mock.calls).toEqual([
      ['card_create', { project_id: PROJECT, purpose: 'organic' }],
      ['card_brief', { card_id: CARD, purpose: 'organic', brief: { goals: [], focus: 'The garden', cta: 'احجز زيارتك', writer_note: 'Keep it short', writing_profile_id: LOCATION } }],
    ]);
    expect(at).toBe(`/m/studio/cards/${CARD}`);
    expect(says('was not saved')).toBe(false);
    expect([...stored.keys()].filter((key) => key.includes('writing-new-card'))).toEqual([]);
  });

  it('opens the card with the typed brief and the failure when the brief is refused, and Try again saves that same card', async () => {
    answers({ card_brief: 2 });
    await open(); await press('New card');
    await press('Organic post'); await press('2 · Location'); await type('Focus', 'The garden');
    await press('Continue to the brief');
    expect(at).toBe(`/m/studio/cards/${CARD}`);
    expect(says('The card was made, but its brief was not saved. What you typed is still here.')).toBe(true);
    expect(field('Focus').props.value).toBe('The garden');
    expect(button('Organic post').props['aria-checked']).toBe(true);
    expect(button('2 · Location').props['aria-checked']).toBe(true);
    // Kept as the card's own draft, so leaving the page does not lose it.
    const kept = [...stored].find(([key]) => key.endsWith(`writing-card-brief:${CARD}`));
    expect(JSON.parse(kept![1])).toMatchObject({ baseVersion: '2026-12-01T09:00:00Z', value: { focus: 'The garden', writing_profile_id: LOCATION } });
    await press('Try again');
    expect(says('The action did not finish. Your entries are still here; try again.')).toBe(true);
    expect(field('Focus').props.value).toBe('The garden');
    await press('Try again');
    expect(actions()).toEqual(['card_create', 'card_brief', 'card_brief', 'card_brief']);
    expect(api.act.mock.calls[3]![1]).toMatchObject({ card_id: CARD, purpose: 'organic', brief: { focus: 'The garden', writing_profile_id: LOCATION } });
    expect(root().findAll((node) => node.props.role === 'alert')).toEqual([]);
  });

  it('stays open with everything typed when the card itself is refused', async () => {
    answers({ card_create: 1 });
    await open(); await press('New card'); await type('Focus', 'The garden'); await press('Continue to the brief');
    expect(at).toBe('/m/studio');
    expect(field('Focus').props.value).toBe('The garden');
    expect(actions()).toEqual(['card_create']);
    await press('Try again');
    expect(actions()).toEqual(['card_create', 'card_create', 'card_brief']);
    expect(at).toBe(`/m/studio/cards/${CARD}`);
  });

  it('makes one card however often the button is pressed while it works', async () => {
    let finish!: (value: unknown) => void;
    api.act.mockImplementation((action: string) => (action === 'card_create' ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve({})));
    await open(); await press('New card');
    const click = button('Continue to the brief').props.onClick;
    await act(async () => { click({ preventDefault: () => undefined }); click({ preventDefault: () => undefined }); });
    await act(async () => { button('Continue to the brief').props.onClick({ preventDefault: () => undefined }); });
    await act(async () => { finish({ card_id: CARD }); });
    expect(actions()).toEqual(['card_create', 'card_brief']);
  });

  it('keeps what was typed when it is closed and opened again', async () => {
    await open(); await press('New card'); await type('Focus', 'The garden'); await press('Cancel');
    expect(actions()).toEqual([]);
    await press('New card');
    expect(field('Focus').props.value).toBe('The garden');
  });

  it('starts on the company default profile and shows its approved sample, marked as a sample', async () => {
    await open(); await press('New card');
    expect(button('1 · Feature list').props['aria-checked']).toBe(true);
    expect(says('Preview · Sample')).toBe(true);
    expect(says('Room for everyone')).toBe(true);
    expect(says('Not approved yet')).toBe(false);
    expect(says('These are not this card\'s words.')).toBe(true);
    expect(says('Sample company')).toBe(true);
    await press('2 · Location');
    expect(says('This profile has no sample yet.')).toBe(true);
    expect(says('Preview · Sample')).toBe(false);
    expect(says('Room for everyone')).toBe(false);
  });

  it('leaves the profile out, so the server keeps its default, when no approved profile can be chosen', async () => {
    api.profiles.mockResolvedValue([profile(1, 'Feature list', { status: 'draft', approved_version: null })]);
    await open(); await press('New card');
    expect(says('There is no approved profile yet.')).toBe(true);
    await press('Continue to the brief');
    expect(api.act.mock.calls[1]![1].brief).not.toHaveProperty('writing_profile_id');
  });

  it('says why it cannot go on without a project, and is not offered without studio.make', async () => {
    await open([]); await press('New card');
    expect(button('Continue to the brief').props.disabled).toBe(true);
    expect(says('Add a project first.')).toBe(true);
    act(() => renderer!.unmount());
    access.held = new Set(['studio.view']);
    await open();
    expect(buttons('New card')).toEqual([]);
  });
});

describe('the two saves', () => {
  it('go on with the same card after it was made', async () => {
    const call = vi.fn(async (action: string) => { if (action === 'card_brief') throw new Error('offline'); return { card_id: CARD }; });
    const card = { current: null as string | null }, typed = { project_id: PROJECT, purpose: 'paid' as const, brief: { focus: 'x' } };
    expect(await saveNewCard(call as never, typed, card)).toEqual({ cardId: CARD, unsaved: { brief: { focus: 'x' }, purpose: 'paid' } });
    await saveNewCard(call as never, typed, card);
    expect(call.mock.calls.map(([action]) => action)).toEqual(['card_create', 'card_brief', 'card_brief']);
  });
  it('read back only what they wrote', () => {
    const unsaved = { brief: { focus: 'x' }, purpose: 'organic' as const };
    expect(readUnsavedBrief(unsavedBriefState(unsaved))).toEqual(unsaved);
    for (const other of [null, undefined, 'x', {}, { unsavedCardBrief: 3 }]) expect(readUnsavedBrief(other)).toBeNull();
    expect(cleanNewCardDraft('broken')).toEqual({ project_id: '', purpose: 'paid', brief: EMPTY_BRIEF, profileChosen: false });
  });
});

describe('the sample beside a brief', () => {
  it('is for the first goal, then without findings, then of the card\'s kind', () => {
    const a = sample({ goal: 'space' }), b = sample({ goal: 'price', fact_issues: ['x'] }), c = sample({ goal: 'design', purpose: 'organic' });
    const versions = [version(FEATURES, 1, [b, c, a])], p = profile(1, 'x');
    expect(approvedSample(p, versions, 'price', 'paid')).toBe(b);
    expect(approvedSample(p, versions, undefined, 'organic')).toBe(c);
    expect(approvedSample(p, versions, 'status', 'paid')).toBe(a);
    expect(approvedSample(profile(1, 'x', { approved_version: null }), versions, 'price', 'paid')).toBeNull();
    expect(approvedSample(undefined, versions, 'price', 'paid')).toBeNull();
  });
});
