import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, useSearchParams } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/standard/Button';
import { buildBoardFixture } from '@/dev/screens/managerboard/fixture';
import { sortAlarms, sortOverdue } from '@/lib/salesBoard/order';
import type { Attention } from '@/lib/salesBoard/client';
import AttentionZone, { AttentionCounters, type AttentionKind } from './AttentionZone';
import { BoardGroup, readShown, writeShown } from './BoardGroup';

vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((selector: (s: { language: string }) => unknown) => selector({ language: 'en' }), { getState: () => ({ language: 'en' }), setState: () => undefined, subscribe: () => () => undefined }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true, useCan: () => 'all' }));

let renderer: ReactTestRenderer | null = null;
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = null; });

const data = (many = true) => buildBoardFixture({ role: 'manager', status: 'ready', many, now: Date.parse('2026-12-13T09:00:00Z') }).boardRpc('app_sales_board_attention', {}) as Attention;
const zone = (attention: Attention, kind: AttentionKind | null = null, person: string | null = null, address = '/') => renderToStaticMarkup(
  <MemoryRouter initialEntries={[address]}><AttentionZone data={attention} failure={null} onRetry={async () => undefined} timeZone="Asia/Riyadh" person={person} kind={kind} onChanged={() => undefined} /></MemoryRouter>);
const drawn = (html: string) => html.split('<li class="board__item').length - 1;
const headings = (html: string) => [...html.matchAll(/board__panel-kicker">[^<]*<bdi>([\d,]+)</g)].map((m) => Number(m[1]!.replace(',', '')));
const names = (html: string) => [...html.matchAll(/<span dir="auto">([^<]+)<\/span>/g)].map((m) => m[1]);
const all = (a: Attention) => a.escalations.length + a.overdue.length + a.rulings.length + a.faults.channels.length + a.faults.alerts.length;

describe('the board draws a group at a time', () => {
  it('shows the first 10 of each group, and counts every item in the headings, the total and the counters', () => {
    const a = data(), html = zone(a), total = all(a);
    expect(total).toBeGreaterThan(340);
    expect(a.escalations.length).toBeGreaterThan(100); expect(a.overdue.length).toBeGreaterThan(200);
    expect(drawn(html)).toBe(10 + 10 + a.rulings.length + a.faults.channels.length + a.faults.alerts.length);
    expect(headings(html)).toEqual([a.escalations.length, a.overdue.length, a.rulings.length, a.faults.channels.length + a.faults.alerts.length]);
    expect(headings(html).reduce((x, y) => x + y, 0)).toBe(total);
    expect(html).toContain(`${total} items`);
    const counters = renderToStaticMarkup(<AttentionCounters data={a} person={null} kind={null} onKind={() => undefined} />);
    expect([...counters.matchAll(/board__counter-number">(\d+)</g)].map((m) => Number(m[1])).reduce((x, y) => x + y, 0)).toBe(total);
  });

  it('a counter still reaches every item of its kind, for everyone and for one person', () => {
    const a = data();
    expect(drawn(zone(a, 'overdue', null, '/?more=overdue-230'))).toBe(a.overdue.length);
    const person = a.overdue[0]!.assignee!.id, theirs = a.overdue.filter((o) => o.assignee?.id === person).length;
    const html = zone(a, 'overdue', person, '/?more=overdue-230');
    expect(headings(html)).toEqual([theirs]); expect(drawn(html)).toBe(theirs);
  });

  it('keeps its order whatever order the server sends, and what was opened after an action and a refresh', () => {
    const a = data(), mixed = { ...a, overdue: [...a.overdue].reverse(), escalations: [...a.escalations].reverse() };
    expect(names(zone(mixed))).toEqual(names(zone(a)));
    const before = names(zone(a, 'overdue', null, '/?more=overdue-30'));
    expect(before).toHaveLength(30); expect(before.slice(0, 10)).toEqual(names(zone(a, 'overdue')));
    // The fifth item was dealt with: the others stay in their places and the group stays as open as it was.
    const fifth = sortOverdue(a.overdue)[4]!, after = names(zone({ ...a, overdue: a.overdue.filter((o) => o !== fifth) }, 'overdue', null, '/?more=overdue-30'));
    expect(after).toHaveLength(30); expect(after.slice(0, 29)).toEqual(before.filter((_, i) => i !== 4));
  });

  it('puts the most urgent first, then the oldest, and equal items by their id', () => {
    const { escalations } = data(), [x] = escalations;
    const make = (id: string, urgency: 'now' | 'today', occurred_at: string) => ({ ...x!, id, urgency, occurred_at, is_deal: false });
    const list = [make('b', 'now', '2026-12-02T00:00:00Z'), make('c', 'today', '2026-11-01T00:00:00Z'), make('a', 'now', '2026-12-02T00:00:00Z'), make('d', 'now', '2026-12-01T00:00:00Z')];
    expect(sortAlarms(list).map((y) => y.id)).toEqual(['d', 'a', 'b', 'c']); expect(sortAlarms([...list].reverse()).map((y) => y.id)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('adds 20 at a time, says how many are left, and keeps it in the address beside the board\'s own', () => {
    let address = '';
    const Address = () => { address = useSearchParams()[0].toString(); return null; };
    const items = Array.from({ length: 45 }, (_, i) => ({ id: `i${i}` }));
    const page = (list: typeof items) => <><Address /><BoardGroup group="overdue" title="Tasks" items={list} itemKey={(i) => i.id} renderItem={(i) => <li>{i.id}</li>} /></>;
    let show: (list: typeof items) => void = () => undefined;
    act(() => { renderer = create(<MemoryRouter initialEntries={['/?view=alarms']}>{page(items)}</MemoryRouter>); });
    show = (list) => act(() => renderer!.update(<MemoryRouter>{page(list)}</MemoryRouter>));
    const rows = () => renderer!.root.findAllByType('li').length;
    const left = () => renderToStaticMarkup(<>{renderer!.root.findByType(Button).props.children}</>).replace(/<[^>]+>/g, '');
    const press = () => act(() => renderer!.root.findByType(Button).props.onClick());
    expect(rows()).toBe(10); expect(left()).toBe('Show more · 35 left');
    press(); expect(rows()).toBe(30); expect(left()).toBe('Show more · 15 left'); expect(address).toBe('view=alarms&more=overdue-30');
    show(items.slice(1)); expect(rows()).toBe(30); expect(left()).toBe('Show more · 14 left');
    press(); expect(rows()).toBe(44); expect(renderer!.root.findAllByType(Button)).toHaveLength(0);
  });

  it('reads the address carefully', () => {
    expect(readShown('escalations-30.overdue-50', 'overdue')).toBe(50);
    for (const raw of [null, '', 'overdue-', 'overdue-x', 'overdue-3', 'overdue--5']) expect(readShown(raw, 'overdue')).toBe(10);
    expect(writeShown('escalations-30.overdue-30', 'overdue', 50)).toBe('escalations-30.overdue-50');
  });
});
