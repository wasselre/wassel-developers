import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskPage } from './TaskPage';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }),
}));
const screen = vi.hoisted(() => ({ narrow: false }));
vi.mock('./responsive', () => ({ useNarrowScreen: () => screen.narrow }));
// The menu's own behaviour is ActionsMenu.test.tsx's; here only which items reach it, and where.
vi.mock('./ActionsMenu', () => ({
  ActionsMenu: ({ items }: { items: { key: string; label: string; disabledReason?: string; onClick: () => void }[] }) =>
    items.length === 0 ? null : <div data-menu={items.map((item) => item.key).join(',')} data-reasons={items.map((item) => item.disabledReason ?? '').join('|')} />,
}));

let renderer: ReactTestRenderer | null = null;
const back = () => renderer!.root.find((node) => node.type === 'button' && node.props['data-task-back'] !== undefined);
const press = () => act(async () => { back().props.onClick({ preventDefault: () => undefined, currentTarget: {} }); await Promise.resolve(); });

beforeEach(() => {
  vi.stubGlobal('document', { activeElement: null, querySelector: () => null });
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('window', { setTimeout: (run: () => void) => setTimeout(run, 0), clearTimeout });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(async () => {
  screen.narrow = false;
  act(() => renderer?.unmount());
  renderer = null;
  // Let the focus return scheduled on close run while the stand-in document still exists.
  await new Promise((done) => setTimeout(done, 5));
  vi.unstubAllGlobals();
});

const focused = vi.fn();

async function show(props: Partial<Parameters<typeof TaskPage>[0]> & { onClose: () => void }) {
  await act(async () => { renderer = create(<TaskPage title="Task" {...props}><p>Body</p></TaskPage>, { createNodeMock: () => ({ focus: focused, scrollIntoView: () => undefined, closest: () => null }) }); });
}

describe('TaskPage header button', () => {
  it('runs the caller’s own Back (a step back) and keeps the task open', async () => {
    const onClose = vi.fn(), stepBack = vi.fn();
    await show({ onClose, secondary: { label: 'Back', onClick: stepBack } });
    focused.mockClear();
    await press();
    expect(stepBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    // Focus leaves the button, so pressing again cannot close the task once the button reads Close (UI-1).
    expect(focused).toHaveBeenCalled();
  });

  it('closes the task when no Back is given, labelled Close', async () => {
    const onClose = vi.fn();
    await show({ onClose });
    await press();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does nothing while saving, or while the caller’s Back gives a reason', async () => {
    const onClose = vi.fn(), stepBack = vi.fn();
    await show({ onClose, closeBlocked: true, secondary: { label: 'Back', onClick: stepBack } });
    await press();
    act(() => renderer?.unmount());
    await new Promise((done) => setTimeout(done, 5));
    await show({ onClose, secondary: { label: 'Back', onClick: stepBack, disabledReason: 'Wait for the file.' } });
    await press();
    expect(stepBack).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

const classed = (name: string) => renderer!.root.findAll((node) => typeof node.type === 'string' && String(node.props.className ?? '').split(' ').includes(name));
const one = (name: string) => { const found = classed(name); expect(found).toHaveLength(1); return found[0]!; };
const texts = (node: { children: unknown[] }): string => node.children.map((child) => typeof child === 'string' ? child : texts(child as { children: unknown[] })).join('');
const menuOf = (node: { findAll: (test: (n: { props: Record<string, unknown> }) => boolean) => { props: Record<string, unknown> }[] }) =>
  node.findAll((n) => n.props['data-menu'] !== undefined).map((n) => n.props['data-menu']);

describe('TaskPage header row (P13.S1)', () => {
  it('keeps today’s header when none of the row’s parts is given: Back, the title and the main button', async () => {
    await show({ onClose: () => undefined, primary: { label: 'Save', onClick: () => undefined } });
    const header = one('standard-task-page__header');
    expect(header.props.className).toBe('standard-task-page__header');
    expect(header.children.map((child) => typeof child === 'string' ? child : texts(child))).toEqual(['Close', 'Task', 'Save']);
    expect(classed('standard-task-page__save-bar')).toHaveLength(0);
  });

  it('draws the kind beside the title, at most three tags, the main and secondary buttons and one menu', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await show({
      onClose: () => undefined, title: 'Lease 1042', kind: 'Lease',
      primary: { label: 'Approve', onClick: () => undefined },
      secondaryButton: { label: 'Edit', onClick: () => undefined },
      tags: [{ key: 'a', label: 'Active', tone: 'success' }, { key: 'b', label: 'Late' }, { key: 'c', label: 'Ejar' }, { key: 'd', label: 'Fourth' }],
      menu: [{ key: 'statement', label: 'Statement', onClick: () => undefined }, { key: 'end', label: 'End', onClick: () => undefined, disabledReason: 'Settle first' }],
    } as never);
    const title = one('standard-task-page__title');
    expect(texts(one('standard-task-page__kind'))).toBe('Lease');
    expect(title.findAll((node) => node.type === 'h1').map(texts)).toEqual(['Lease 1042']);
    expect(classed('standard-status-chip').map(texts)).toEqual(['Active', 'Late', 'Ejar']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('at most 3 (P13.S1.1)'));
    const actions = one('standard-task-page__actions');
    expect(actions.findAll((node) => node.type === 'button').map(texts)).toEqual(['Approve', 'Edit']);
    expect(menuOf(actions)).toEqual(['statement,end']);
    error.mockRestore();
  });

  it('puts a form’s save in the bar at the bottom on a computer, not on the header row (P13.K4)', async () => {
    await show({ onClose: () => undefined, layout: 'form', kind: 'Lease', primary: { label: 'Save', onClick: () => undefined } } as never);
    expect(one('standard-task-page').props['data-task-layout']).toBe('form');
    expect(texts(one('standard-task-page__save-bar'))).toBe('Save');
    expect(classed('standard-task-page__actions')).toHaveLength(0);
    expect(classed('standard-frame__bottom')).toHaveLength(0);
  });

  it('shows an approved wizard’s steps as one row, the current one marked', async () => {
    await show({ onClose: () => undefined, layout: 'form', steps: { label: 'Lease steps', names: ['Tenant', 'Building', 'Unit'], current: 1 } } as never);
    const row = one('standard-task-page__steps');
    expect(row.props['aria-label']).toBe('Lease steps');
    const items = row.findAll((node) => node.type === 'li');
    expect(items.map((item) => item.props['aria-current'])).toEqual([undefined, 'step', undefined]);
    expect(items[0]!.props.className).toContain('standard-task-page__step--done');
    expect(items.map((item) => texts(item.findByProps({ className: 'standard-task-page__step-name' })))).toEqual(['Tenant', 'Building', 'Unit']);
  });

  it('on a phone keeps one tag and moves the main button and the menu, the secondary button first, to the bottom bar', async () => {
    screen.narrow = true;
    await show({
      onClose: () => undefined, kind: 'Lease',
      primary: { label: 'Save', onClick: () => undefined },
      secondaryButton: { label: 'Edit', onClick: () => undefined },
      tags: [{ key: 'a', label: 'Active' }, { key: 'b', label: 'Late' }],
      menu: [{ key: 'statement', label: 'Statement', onClick: () => undefined }],
    } as never);
    expect(classed('standard-status-chip').map(texts)).toEqual(['Active']);
    expect(classed('standard-task-page__actions')).toHaveLength(0);
    expect(classed('standard-task-page__save-bar')).toHaveLength(0);
    const bar = one('standard-task-page__phone-actions');
    expect(bar.findAll((node) => node.type === 'button').map(texts)).toEqual(['Save']);
    expect(menuOf(bar)).toEqual(['task-page-secondary,statement']);
  });

  it('on a phone keeps a form\'s secondary button (its step back or second save) visible beside the main one (P13.K4)', async () => {
    screen.narrow = true;
    const ran: string[] = [];
    await show({
      onClose: () => undefined, title: 'New lease', layout: 'form',
      primary: { label: 'Next', onClick: () => undefined },
      secondaryButton: { label: 'Back to: Unit', onClick: () => { ran.push('back'); } },
      menu: [{ key: 'statement', label: 'Statement', onClick: () => undefined }],
    } as never);
    expect(classed('standard-task-page__save-bar')).toHaveLength(0);
    const bar = one('standard-task-page__phone-actions');
    expect(bar.findAll((node) => node.type === 'button').map(texts)).toEqual(['Next', 'Back to: Unit']);
    expect(menuOf(bar)).toEqual(['statement']);
    await act(async () => { bar.findAll((node) => node.type === 'button')[1]!.props.onClick(); });
    expect(ran).toEqual(['back']);
  });

  it('puts a form’s secondary button in the save bar beside the main one, not on the header row (BW B-3)', async () => {
    await show({ onClose: () => undefined, layout: 'form', kind: 'Lease', primary: { label: 'Save', onClick: () => undefined },
      secondaryButton: { label: 'Save draft', onClick: () => undefined } } as never);
    expect(one('standard-task-page__save-bar').findAll((node) => node.type === 'button').map(texts)).toEqual(['Save', 'Save draft']);
    expect(classed('standard-task-page__actions')).toHaveLength(0);
  });

  it('draws a tag with no tone in sand, so it never reads as the kind (UI B2)', async () => {
    await show({ onClose: () => undefined, kind: 'Lease', tags: [{ key: 'ejar', label: 'On Ejar' }] } as never);
    expect(one('standard-status-chip').props.className).toContain('standard-status-chip--sand');
  });

  it('on a phone shows the most urgent tag: the first danger tag, else the first (UI B1)', async () => {
    screen.narrow = true;
    await show({ onClose: () => undefined, kind: 'Lease', tags: [{ key: 'a', label: 'Active', tone: 'success' }, { key: 'b', label: 'Late', tone: 'danger' }] } as never);
    expect(classed('standard-status-chip').map(texts)).toEqual(['Late']);
  });

  it('on a phone greys the secondary button’s menu item while its action runs (BW B-2)', async () => {
    screen.narrow = true;
    await show({ onClose: () => undefined, kind: 'Lease', secondaryButton: { label: 'Record a payment', busy: true, onClick: () => undefined } } as never);
    const menu = one('standard-task-page__phone-actions').findAll((node) => node.props['data-reasons'] !== undefined)[0]!;
    expect(menu.props['data-reasons']).toBe('Working…');
  });

  it('on a phone keeps today’s bottom bar, the main button alone, when there is no menu (RV B-1)', async () => {
    screen.narrow = true;
    await show({ onClose: () => undefined, primary: { label: 'Save', onClick: () => undefined } });
    expect(classed('standard-task-page__phone-actions')).toHaveLength(0);
    expect(one('standard-frame__phone-action').props.className).toBe('standard-frame__phone-action');
  });

  it('puts the ⓘ beside the title, the views after the tags and the refresh icon first among the actions (P13.S7.1, S1.6, S1.2)', async () => {
    const reload = vi.fn();
    await show({
      onClose: () => undefined, title: 'Ahmad', kind: 'Tenant', tags: [{ key: 'a', label: 'Active', tone: 'success' }],
      help: { topic: 'Tenant record', content: <p>What this page holds.</p> },
      views: <div data-views="switch">Leases | Payments</div>,
      refresh: { onClick: reload },
      primary: { label: 'Renew', onClick: () => undefined },
    } as never);
    const title = one('standard-task-page__title');
    const parts = title.children.map((child) => typeof child === 'string' ? child : String(child.props.className ?? child.type));
    expect(parts[0]).toBe('h1');
    expect(parts.slice(1)).toEqual(['standard-task-page__help', 'standard-task-page__meta', 'standard-task-page__views']);
    // UI-1: the kind and the tags are one group, so a tag never wraps onto a line alone.
    const meta = one('standard-task-page__meta');
    expect(meta.children.map((child) => typeof child === 'string' ? child : String(child.props.className))).toEqual(['standard-task-page__kind', 'standard-task-page__tags']);
    expect(title.findAll((node) => node.props['data-views'] === 'switch')).toHaveLength(1);
    const actions = one('standard-task-page__actions');
    const buttons = actions.findAll((node) => node.type === 'button');
    expect(buttons.map((button) => button.props['aria-label'] ?? texts(button))).toEqual(['Refresh', 'Renew']);
    await act(async () => { buttons[0]!.props.onClick({}); });
    expect(reload).toHaveBeenCalledTimes(1);
    // A refresh with nothing else to do adds no «إجراءات أخرى» menu (P13.S1.8).
    expect(actions.findAll((node) => node.props['data-menu'] !== undefined)).toHaveLength(0);
  });

  it('draws the one row for a refresh alone, and a busy refresh turns without reading again', async () => {
    const reload = vi.fn();
    await show({ onClose: () => undefined, refresh: { onClick: reload, busy: true } } as never);
    expect(one('standard-task-page__header').props.className).toContain('standard-task-page__header--row');
    const button = one('standard-task-page__refresh');
    expect(button.props['aria-busy']).toBe(true);
    expect(button.props['data-busy']).toBe('true');
    await act(async () => { button.props.onClick({}); });
    expect(reload).not.toHaveBeenCalled();
  });

  it('on a phone ends Back’s line with the refresh icon and keeps the views beside the title', async () => {
    screen.narrow = true;
    await show({ onClose: () => undefined, title: 'Ahmad', views: <div data-views="switch">Leases | Payments</div>,
      refresh: { onClick: () => undefined }, primary: { label: 'Renew', onClick: () => undefined } } as never);
    const header = one('standard-task-page__header');
    const order = header.children.map((child) => typeof child === 'string' ? child
      : child.props['data-task-back'] !== undefined ? 'back' : String(child.props.className ?? ''));
    expect(order).toEqual(['back', 'standard-task-page__refresh', 'standard-task-page__title']);
    expect(one('standard-task-page__title').findAll((node) => node.props['data-views'] === 'switch')).toHaveLength(1);
    expect(classed('standard-task-page__actions')).toHaveLength(0);
    expect(one('standard-frame__phone-action').findAll((node) => node.type === 'button').map(texts)).toEqual(['Renew']);
  });

  it('on a phone draws the bar for a menu even with no main button', async () => {
    screen.narrow = true;
    await show({ onClose: () => undefined, menu: [{ key: 'statement', label: 'Statement', onClick: () => undefined }] } as never);
    expect(one('standard-task-page').props['data-task-save']).toBe('true');
    expect(menuOf(one('standard-task-page__phone-actions'))).toEqual(['statement']);
  });
});
