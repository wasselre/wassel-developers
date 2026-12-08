import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { PageTop, splitPageActions, usesPageRow, type PageTopProps } from './PageTop';

const language = vi.hoisted(() => ({ value: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));
// The phone bar is portalled to the page's end; here it is drawn in place so the test can read it.
vi.mock('react-dom', async (original) => ({
  ...await original<typeof import('react-dom')>(),
  createPortal: (children: unknown) => children,
}));

let renderer: ReactTestRenderer | null = null;
beforeEach(() => {
  language.value = 'ar';
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  }));
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), body: {} });
});
afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const text = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');
const byClass = (name: string) => renderer!.root.findAll((node) => typeof node.type === 'string' && String(node.props.className ?? '').split(' ').includes(name));
const buttons = (within: ReactTestInstance) => within.findAll((node) => node.type === 'button');
const named = (within: ReactTestInstance) => buttons(within).map((button) => button.props['aria-label'] ?? text(button));

function show(props: PageTopProps) {
  act(() => { renderer = create(<PageTop {...props} />); });
}

const full: PageTopProps = {
  title: 'العقود',
  count: 48,
  help: { topic: 'العقود', content: 'كل عقود الإيجار وحالتها.' },
  kind: 'إيجار',
  tags: [{ key: 'open', label: 'سارٍ', tone: 'success' }, { key: 'late', label: 'متأخر', tone: 'danger' }],
  views: <div role="tablist" aria-label="عرض العقود" />,
  refresh: { onClick: () => undefined },
  primary: { label: 'عقد جديد', onClick: () => undefined },
  secondaryButton: { label: 'استيراد', onClick: () => undefined },
  menu: [{ key: 'export', label: 'تصدير', onClick: () => undefined }],
};

describe('PageTop without the P13 parts', () => {
  it('draws today’s header exactly, so pages that pass none of them do not change', () => {
    const computer = renderToStaticMarkup(
      <PageTop title="العقود" count={48} subtitle="كل العقود" action={<button>عقد جديد</button>}
        breadcrumb={[{ label: 'الأملاك', href: '/pm' }, { label: 'العقود' }]} utilities={<span>bell</span>} />,
    );
    expect(computer).toBe(
      '<header class="standard-page-top" dir="rtl"><div class="standard-page-top__bar"><nav class="standard-page-top__breadcrumb" aria-label="المسار"><ol><li><a href="/pm">الأملاك</a></li><li class="standard-page-top__separator" aria-hidden="true">·</li><li><span aria-current="page">العقود</span></li></ol></nav><div class="standard-page-top__utilities"><span>bell</span></div></div><div class="standard-page-top__row"><div class="standard-page-top__heading"><h1>العقود <bdi dir="auto" class="standard-page-top__count">48</bdi></h1><p class="standard-page-top__subtitle">كل العقود</p></div><div class="standard-page-top__action"><button>عقد جديد</button></div></div></header>',
    );
    const phone = renderToStaticMarkup(<PageTop phone title="العقود" count={48} subtitle="كل العقود" action={<button>عقد جديد</button>} />);
    expect(phone).toBe(
      '<header class="standard-page-top standard-page-top--phone" dir="rtl"><div class="standard-page-top__row"><div class="standard-page-top__heading"><h1>العقود <bdi dir="auto" class="standard-page-top__count">48</bdi></h1><p class="standard-page-top__subtitle">كل العقود</p></div></div></header>',
    );
  });

  it('treats empty tags and an empty menu as no parts', () => {
    expect(usesPageRow({ tags: [], menu: [] })).toBe(false);
    expect(renderToStaticMarkup(<PageTop title="Plain" tags={[]} menu={[]} />)).not.toContain('standard-page-top--one-row');
    expect(usesPageRow({ refresh: { onClick: () => undefined } })).toBe(true);
  });
});

describe('PageTop one-row header (P13.S1)', () => {
  it('puts the title, ⓘ, kind and tags first, then the views, then refresh, main, secondary and the menu at the row’s end', () => {
    show(full);
    const [row] = byClass('standard-page-top__row--one');
    expect(byClass('standard-page-top--one-row')).toHaveLength(1);
    const [line] = byClass('standard-page-top__title-line');
    expect(text(line.findByType('h1'))).toBe('العقود 48');
    expect(named(line)).toEqual(['شرح العقود']);
    expect(text(byClass('standard-page-top__kind')[0])).toBe('إيجار');
    expect(text(byClass('standard-page-top__tags')[0])).toBe('سارٍمتأخر');
    expect(byClass('standard-page-top__views')).toHaveLength(1);
    const [actions] = byClass('standard-page-top__actions');
    expect(named(actions)).toEqual(['تحديث', 'عقد جديد', 'استيراد', 'إجراءات أخرى']);
    // On a computer nothing goes to a bottom bar.
    expect(byClass('standard-frame__bottom')).toHaveLength(0);
    // Reading order: the heading, then the views, then the actions.
    const order = row.children.filter((child): child is ReactTestInstance => typeof child !== 'string').map((child) => String(child.props.className));
    expect(order).toEqual(['standard-page-top__heading', 'standard-page-top__views', 'standard-page-top__action standard-page-top__actions']);
  });

  it('keeps at most three tags and says so when given more (P13.S1.1)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    show({ title: 'وحدة 12', tags: ['a', 'b', 'c', 'd'].map((key) => ({ key, label: key })) });
    expect(text(byClass('standard-page-top__tags')[0])).toBe('abc');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('P13.S1.1'));
  });

  it('draws «إجراءات أخرى» only when it holds an item (P13.S1.8), and a tag with no tone in sand', () => {
    const html = renderToStaticMarkup(<PageTop title="الوحدات" primary={{ label: 'وحدة جديدة', onClick: () => undefined }} tags={[{ key: 'x', label: 'مسودة' }]} />);
    expect(html).not.toContain('إجراءات أخرى');
    expect(html).toContain('data-tone="sand"');
  });

  it('runs refresh once per press, and not while it is still reading', () => {
    const reload = vi.fn();
    show({ title: 'العقود', refresh: { onClick: reload } });
    const [button] = buttons(byClass('standard-page-top__actions')[0]);
    act(() => button.props.onClick());
    expect(reload).toHaveBeenCalledTimes(1);
    act(() => renderer!.update(<PageTop title="العقود" refresh={{ onClick: reload, busy: true }} />));
    const [busy] = buttons(byClass('standard-page-top__actions')[0]);
    expect(busy.props['aria-disabled']).toBe(true);
    expect(busy.props['aria-busy']).toBe(true);
    act(() => busy.props.onClick());
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('draws a quiet note just before the refresh icon, as text and not a button (P13.S1.2)', () => {
    show({ ...full, note: 'كما في الثلاثاء 8 ديسمبر · 9:29 ص' });
    const [actions] = byClass('standard-page-top__actions');
    const [note] = byClass('standard-page-top__note');
    expect(note.type).toBe('span');
    expect(text(note)).toBe('كما في الثلاثاء 8 ديسمبر · 9:29 ص');
    // The whole note on hover, for one cut short with «…».
    expect(note.props.title).toBe('كما في الثلاثاء 8 ديسمبر · 9:29 ص');
    // First at the row's end, then the refresh icon and the buttons; the note adds no button.
    const order = actions.children.filter((child): child is ReactTestInstance => typeof child !== 'string');
    expect(String(order[0].props.className)).toBe('standard-page-top__note');
    expect(named(actions)).toEqual(['تحديث', 'عقد جديد', 'استيراد', 'إجراءات أخرى']);
  });

  it('counts the note as a part of the one row, alone or beside the refresh icon', () => {
    expect(usesPageRow({ note: 'كما في 9:29 ص' })).toBe(true);
    show({ title: 'اليوم', note: 'كما في 9:29 ص' });
    expect(byClass('standard-page-top--one-row')).toHaveLength(1);
    expect(named(byClass('standard-page-top__actions')[0])).toEqual([]);
    expect(text(byClass('standard-page-top__note')[0])).toBe('كما في 9:29 ص');
    // No note, no empty span: an empty note is not drawn.
    act(() => renderer!.update(<PageTop title="اليوم" note="" refresh={{ onClick: () => undefined }} />));
    expect(byClass('standard-page-top__note')).toHaveLength(0);
  });

  it('says so when a note is more than a few words (P13.S1.2, S7.1)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    show({ title: 'اليوم', refresh: { onClick: () => undefined }, note: 'كما في: الثلاثاء 8 ديسمبر · 9:29 ص' });
    expect(warn).not.toHaveBeenCalled();
    act(() => renderer!.update(<PageTop title="اليوم" refresh={{ onClick: () => undefined }} note={'هذه الأرقام تشمل كل الوحدات المؤجرة والشاغرة في كل المباني'} />));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('`help`'));
  });

  it('names its words in English too', () => {
    language.value = 'en';
    show({ ...full, title: 'Leases', help: { topic: 'leases', content: 'All leases.' } });
    expect(named(byClass('standard-page-top__actions')[0])).toEqual(['Refresh', 'عقد جديد', 'استيراد', 'More actions']);
  });
});

describe('PageTop one-row header on a phone (P13.S9.2)', () => {
  it('keeps the title, one tag (the urgent one), the views and refresh; the main button and the menu go to the bottom bar', () => {
    show({ ...full, phone: true });
    expect(text(byClass('standard-page-top__tags')[0])).toBe('متأخر');
    expect(byClass('standard-page-top__views')).toHaveLength(1);
    expect(byClass('standard-page-top__actions')).toHaveLength(0);
    expect(named(byClass('standard-page-top__phone-tools')[0])).toEqual(['تحديث']);
    // The refresh icon sits on the title's line and comes before the views in the page, so Tab follows the eye.
    const [row] = byClass('standard-page-top__row--one');
    const order = row.children.filter((child): child is ReactTestInstance => typeof child !== 'string').map((child) => String(child.props.className));
    expect(order).toEqual(['standard-page-top__heading', 'standard-page-top__phone-tools', 'standard-page-top__views']);
    const [bar] = byClass('standard-frame__phone-action');
    expect(String(bar.props.className)).toContain('standard-page-top__phone-actions');
    expect(named(bar)).toEqual(['عقد جديد', 'إجراءات أخرى']);
    // The space the fixed bar covers is kept at the page's end, right before the bar.
    expect(byClass('standard-page-top__bottom-space')).toHaveLength(1);
  });

  it('leads the phone menu with the secondary button, greyed with a reason while it runs', () => {
    const menu = vi.fn();
    act(() => {
      renderer = create(<PageTop phone title="العقود" secondaryButton={{ label: 'استيراد', onClick: menu, busy: true }} menu={full.menu} />);
    });
    const [bar] = byClass('standard-frame__phone-action');
    expect(named(bar)).toEqual(['إجراءات أخرى']);
    const items = (renderer!.root.findAll((node) => node.props.items !== undefined && Array.isArray(node.props.items))[0].props.items as { key: string; disabledReason?: string }[]);
    expect(items.map((item) => item.key)).toEqual(['page-top-secondary', 'export']);
    expect(items[0].disabledReason).toBe('جارٍ التنفيذ…');
  });

  it('keeps the note on a phone as the ⓘ’s last line, never in the row (P13.S8.1, S9.2)', () => {
    show({ ...full, phone: true, note: 'كما في الثلاثاء 8 ديسمبر · 9:29 ص' });
    expect(byClass('standard-page-top__note')).toHaveLength(0);
    expect(named(byClass('standard-page-top__phone-tools')[0])).toEqual(['تحديث']);
    const [help] = renderer!.root.findAll((node) => typeof node.type !== 'string' && node.props.topic === 'العقود');
    type Line = { props: { className?: string; children?: unknown } } | string | false | undefined;
    const lines = (node: ReactTestInstance) => (Array.isArray(node.props.children) ? node.props.children : [node.props.children]) as Line[];
    const [explanation, last] = lines(help);
    expect(explanation).toBe('كل عقود الإيجار وحالتها.');
    expect(typeof last === 'object' && last.props.className).toBe('standard-page-top__help-note');
    expect(typeof last === 'object' && last.props.children).toBe('كما في الثلاثاء 8 ديسمبر · 9:29 ص');
    // On a computer the ⓘ holds the explanation alone: the note is in the row.
    act(() => renderer!.update(<PageTop {...full} note="كما في 9:29 ص" />));
    const [computerHelp] = renderer!.root.findAll((node) => typeof node.type !== 'string' && node.props.topic === 'العقود');
    expect(lines(computerHelp).filter(Boolean)).toEqual(['كل عقود الإيجار وحالتها.']);
  });

  it('keeps the note under the title on a phone page with no ⓘ (P13.S8.1)', () => {
    show({ phone: true, title: 'اليوم', note: 'كما في 9:29 ص', refresh: { onClick: () => undefined } });
    const [line] = byClass('standard-page-top__note--line');
    expect(line.type).toBe('p');
    expect(text(line)).toBe('كما في 9:29 ص');
    // Under the title, in the heading; nothing beside the refresh icon.
    expect(byClass('standard-page-top__heading')[0].findAll((node) => node === line)).toHaveLength(1);
    expect(named(byClass('standard-page-top__phone-tools')[0])).toEqual(['تحديث']);
  });

  it('draws no bottom bar when there is nothing to put in it', () => {
    show({ phone: true, title: 'الوحدات', refresh: { onClick: () => undefined }, tags: [{ key: 'a', label: 'سارٍ' }] });
    expect(byClass('standard-frame__bottom')).toHaveLength(0);
    expect(byClass('standard-page-top__bottom-space')).toHaveLength(0);
  });
});

describe('PageTop keeps the old `action` and the one row apart (P13.S1.2, S9.2)', () => {
  // PageTopProps refuses `action` beside any part of the one row, so page code cannot compile the mix (tsc checks src,
  // not these tests). The cases below reach PageTop past the types, as plain JavaScript would.

  it('refuses `action` beside the row’s main button, so a computer never shows two main buttons', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    show({ ...full, action: <button>عقد قديم</button> } as unknown as PageTopProps);
    expect(named(byClass('standard-page-top__actions')[0])).toEqual(['تحديث', 'عقد جديد', 'استيراد', 'إجراءات أخرى']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('`primary`'));
  });

  it('does not keep `action` beside an ⓘ once a note joins it: the note is a part of the row (P13.S1.2)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    show({ title: 'اليوم', help: { topic: 'اليوم', content: 'ما ينتظرك اليوم.' }, note: 'كما في 9:29 ص', action: <button>قديم</button> } as unknown as PageTopProps);
    expect(named(byClass('standard-page-top__actions')[0])).toEqual([]);
    expect(text(byClass('standard-page-top__note')[0])).toBe('كما في 9:29 ص');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('`primary`'));
  });

  it('says so when `action` alone reaches the one row on a phone, where it has no place', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    show({ phone: true, title: 'العقود', refresh: { onClick: () => undefined }, action: <button>عقد قديم</button> } as unknown as PageTopProps);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('P13.S1.2, S9.2'));
    expect(named(renderer!.root)).toEqual(['تحديث']);
  });

  it('draws `action` beside an ⓘ alone at the row’s end on a computer, and leaves it to the page on a phone (P13.S7.1)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const help = { topic: 'العقود', content: <p>كل العقود</p> };
    show({ title: 'العقود', count: 48, help, action: <button>عقد جديد</button> });
    const [actions] = byClass('standard-page-top__actions');
    expect(named(actions)).toEqual(['عقد جديد']);
    expect(byClass('standard-page-top__help')).toHaveLength(1);
    expect(byClass('standard-page-top__subtitle')).toHaveLength(0);
    show({ phone: true, title: 'العقود', help, action: <button>عقد جديد</button> });
    expect(byClass('standard-page-top__actions')).toHaveLength(0);
    expect(byClass('standard-frame__phone-action')).toHaveLength(0);
    expect(error).not.toHaveBeenCalled();
  });

  it('says so when the page draws a second fixed bottom bar beside the row’s', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), body: {}, querySelectorAll: () => ({ length: 2 }) });
    show({ ...full, phone: true });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('2 fixed bottom bars'));
  });

  it('warns when a subtitle and an ⓘ both explain the page (P13.S7.1)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    show({ ...full, subtitle: 'كل عقود الإيجار' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('P13.S7.1'));
  });

  it('turns an action list into the main button and the menu', () => {
    const open = vi.fn();
    const parts = splitPageActions([
      { key: 'new', label: 'دفعة جديدة', onClick: open, disabledReason: 'لا صلاحية' },
      { key: 'export', label: 'تصدير', onClick: () => undefined },
    ]);
    expect(parts.primary).toEqual({ label: 'دفعة جديدة', onClick: open, disabledReason: 'لا صلاحية' });
    expect(parts.menu?.map((item) => item.key)).toEqual(['export']);
    expect(splitPageActions([])).toEqual({});
  });
});

describe('PageTop secondary button result', () => {
  it('shows the saved receipt on a computer, and ends it at once on a phone, where a menu item shows none', () => {
    const end = vi.fn();
    const secondaryButton = { label: 'استيراد', onClick: () => undefined, result: 'saved' as const, onResultEnd: end };
    show({ title: 'العقود', secondaryButton });
    const second = renderer!.root.findAllByType(Button).find((button) => button.props.children === 'استيراد');
    expect(second?.props.result).toBe('saved');
    expect(second?.props.onResultEnd).toBe(end);
    expect(end).not.toHaveBeenCalled();
    act(() => renderer!.update(<PageTop phone title="العقود" secondaryButton={secondaryButton} />));
    expect(end).toHaveBeenCalledTimes(1);
  });
});
