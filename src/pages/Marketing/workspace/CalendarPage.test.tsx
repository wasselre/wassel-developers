import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarBoxProps } from './CalendarBox';
import { WORK_DRAG } from './CalendarModel';
import { CalendarPlanDate } from './CalendarPlanDate';

const page = vi.hoisted(() => ({ studio: {} as Record<string, unknown>, canPlan: true, act: vi.fn(), box: null as unknown }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => page.canPlan }));
vi.mock('../StudioWorkspace', () => ({ useStudio: () => page.studio }));
vi.mock('./context', () => ({ useCanOpen: () => () => true, useWorkspace: () => ({ freshness: {}, api: { view: async () => [], act: page.act } }) }));
vi.mock('@/components/ui/standard/PageTop', () => ({ PageTop: () => null }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('./CalendarBox', () => ({ CalendarBox: (props: unknown) => { page.box = props; return null; } }));
vi.mock('@/components/ui/standard/DatePicker', () => ({ DatePicker: () => null }));
import { CalendarPage } from './CalendarPage';
import { useAppStore } from '@/stores/appStore';
import { riyadhDay, riyadhInstant } from './facts';
import { weekOf } from './CalendarModel';

const today = riyadhDay(new Date().toISOString())!;
const [first, second] = weekOf(today).filter((day) => day !== today) as [string, string];
const work = (id: string, target: string | null) => ({ id, title: id, project_id: null, target_publish_at: target, organic_platforms: [], data: {} });
const box = () => page.box as CalendarBoxProps;
let view: ReactTestRenderer | null = null;

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, length: 0 });
  vi.stubGlobal('window', { setTimeout, clearTimeout, localStorage: globalThis.localStorage, addEventListener: () => undefined, removeEventListener: () => undefined });
  useAppStore.setState({ language: 'en', authUid: 'me' });
  page.canPlan = true; page.act.mockReset().mockResolvedValue({ moved_steps: 2, kept_steps: 0, past_steps: 0 });
  page.studio = {
    text: (_: string, en: string) => en, ar: false, project: '', href: (path: string) => path, reload: async () => undefined, instagram: { activated: false },
    data: { projects: [], content: [work('undated', null), work('planned', riyadhInstant(first)), work('sent', null)], tasks: [], execution: [], assets: [], links: [],
      publications: [{ id: 'p', content_id: 'sent', platform: 'instagram', status: 'published', scheduled_at: null, published_at: riyadhInstant(first) }] },
  };
});
afterEach(async () => { await act(async () => view?.unmount()); view = null; vi.unstubAllGlobals(); });

const open = async () => { await act(async () => { view = create(<MemoryRouter><CalendarPage /></MemoryRouter>); }); return view!.root; };
const cell = (root: ReactTestInstance, day: string) => root.findAll((n) => n.props.role === 'cell')[weeksIndex(root, day)]!;
const weeksIndex = (root: ReactTestInstance, day: string) => root.findAll((n) => n.props.role === 'cell').findIndex((n) => n.findAll((x) => x.type === 'button' && String(x.props['aria-label']).startsWith(`Open ${box().dayName(day)} `)).length > 0);
const drop = async (node: ReactTestInstance, type: string, id: string) => act(async () => { node.props.onDrop({ preventDefault: () => undefined, dataTransfer: { types: [type], getData: (asked: string) => asked === type ? id : '' } }); });

describe('the calendar page', () => {
  it('opens the day box with the dropped work, and writes nothing', async () => {
    const root = await open();
    await drop(cell(root, second), WORK_DRAG, 'undated');
    expect(box().box).toEqual({ kind: 'day', day: second, offer: 'undated' });
    expect(box().offered?.id).toBe('undated');
    await act(async () => box().onClose());
    expect(page.act).not.toHaveBeenCalled();
  });
  it('saves through plan_date, and says what moved', async () => {
    const root = await open();
    await drop(cell(root, second), WORK_DRAG, 'planned');
    await act(async () => { await box().planDate(box().offered!, second); });
    expect(page.act).toHaveBeenCalledWith('plan_date', { content_id: 'planned', target_publish_at: riyadhInstant(second) });
    await act(async () => box().onClose());
    expect(root.findByProps({ className: 'cal-message' }).children.join('')).toContain('2 steps moved with it.');
  });
  it('ignores a post already handed to a platform, its own day, a foreign drop and a person who cannot plan', async () => {
    const root = await open();
    await drop(cell(root, second), WORK_DRAG, 'sent');
    await drop(cell(root, first), WORK_DRAG, 'planned');
    await drop(cell(root, second), 'text/uri-list', 'undated');
    expect(box().box).toBeNull();
    expect(root.findAll((n) => n.type === 'div' && n.props.draggable === true).length).toBeGreaterThan(0);
    page.canPlan = false;
    await act(async () => view!.update(<MemoryRouter><CalendarPage key="again" /></MemoryRouter>));
    expect(root.findAll((n) => n.props.draggable === true || (n.props.role === 'cell' && n.props.onDrop))).toHaveLength(0);
  });
  it('keeps the note being written when another day is opened for a note', async () => {
    const root = await open();
    const add = (day: string) => root.findAll((n) => n.type === 'button' && n.props['aria-label'] === `Add a note for ${box().dayName(day)}`)[0]!;
    await act(async () => add(first).props.onClick());
    await act(async () => box().setNote({ ...box().note!, body: 'Sales open' }));
    await act(async () => box().onClose());
    expect(root.findByProps({ className: 'cal-kept' })).toBeTruthy();
    await act(async () => add(second).props.onClick());
    expect(box().note).toMatchObject({ day: second, body: 'Sales open' });
    await act(async () => box().onCancelNote());
    expect(root.findAllByProps({ className: 'cal-kept' })).toHaveLength(0);
  });
  it('keeps the warning that posting is off on the page', async () => {
    const root = await open();
    expect(JSON.stringify(view!.toJSON())).toContain('Automatic posting is off for your company.');
    expect(root.findByProps({ role: 'note' })).toBeTruthy();
  });
});

describe('a work’s date', () => {
  const text = (_: string, en: string) => en;
  const draw = async (props: Partial<Parameters<typeof CalendarPlanDate>[0]>) => { await act(async () => { view = create(<CalendarPlanDate title="Plan" value="" recordId="w" disabled={false} text={text} onCommit={async () => true} {...props} />); }); return view!.root; };
  const save = (root: ReactTestInstance) => root.findAllByType('button')[0];
  it('is filled by a drop and written only by Save', async () => {
    const onCommit = vi.fn(async () => true), onSaved = vi.fn();
    const root = await draw({ offer: today, onCommit, onSaved });
    expect(onCommit).not.toHaveBeenCalled();
    await act(async () => { await save(root)!.props.onClick({ preventDefault: () => undefined }); });
    expect(onCommit).toHaveBeenCalledWith(today);
    expect(onSaved).toHaveBeenCalled();
  });
  it('refuses a day out of range in words, and offers no Save when nothing changed', async () => {
    const onCommit = vi.fn(async () => true);
    const root = await draw({ offer: '2019-01-01', onCommit });
    await act(async () => { await save(root)!.props.onClick({ preventDefault: () => undefined }); });
    expect(onCommit).not.toHaveBeenCalled();
    expect(root.findByProps({ role: 'alert' }).children.join('')).toContain('three years ahead');
    await act(async () => view!.unmount());
    expect(save(await draw({ value: today, recordId: 'other' }))).toBeUndefined();
  });
});
