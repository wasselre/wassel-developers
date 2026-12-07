import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageTop, usesPageRow, type PageTopProps } from './PageTop';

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

  it('draws no bottom bar when there is nothing to put in it', () => {
    show({ phone: true, title: 'الوحدات', refresh: { onClick: () => undefined }, tags: [{ key: 'a', label: 'سارٍ' }] });
    expect(byClass('standard-frame__bottom')).toHaveLength(0);
    expect(byClass('standard-page-top__bottom-space')).toHaveLength(0);
  });
});
