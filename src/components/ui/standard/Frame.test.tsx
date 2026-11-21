import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import type { FrameLink } from './frameLinks';
import { currentLinkKey } from './frameLinks';
import { icons } from './icons';
import { PageTop } from './PageTop';
import { PhoneMenu } from './PhoneMenu';
import { PhoneTopBar } from './PhoneTopBar';
import { RecordContactBar, type RecordContactBarProps } from './RecordContactBar';
import { SideMenu } from './SideMenu';
import { StandardFrame } from './StandardFrame';

const language = vi.hoisted(() => ({ value: 'ar' }));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: language.value }),
}));

vi.mock('react-dom', async (original) => ({
  ...await original<typeof import('react-dom')>(),
  createPortal: (children: unknown) => children,
}));

let renderer: ReactTestRenderer | null = null;
const style = { setProperty: vi.fn(), removeProperty: vi.fn() };

function screen(narrow: boolean) {
  vi.stubGlobal('window', Object.assign(globalThis, {
    matchMedia: () => ({ matches: narrow, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  }));
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), fullscreenElement: null, documentElement: { style } });
}

beforeEach(() => {
  language.value = 'ar';
  style.setProperty.mockClear();
  style.removeProperty.mockClear();
  screen(false);
});

afterEach(() => {
  if (renderer) act(() => renderer!.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

const menu: FrameLink[] = [
  { key: 'home', label: 'الرئيسية', href: '/home', icon: icons.home },
  { key: 'sales', label: 'المبيعات', href: '/sales', icon: icons.sales },
  { key: 'marketing', label: 'التسويق', href: '/marketing', icon: icons.marketing },
  { key: 'projects', label: 'المشاريع', href: '/projects', icon: icons.projects },
  { key: 'legal', label: 'القانونية', href: '/legal', icon: icons.legal },
  { key: 'tasks', label: 'المهام', href: '/tasks', icon: icons.tasks },
];

const contact: Omit<RecordContactBarProps, 'placement'> = {
  call: { href: 'tel:+966500001234' },
  whatsapp: { href: 'https://wa.me/966500001234' },
  appointment: { onClick: () => undefined, opensDialog: true },
  activity: { onClick: () => undefined },
  file: { onClick: () => undefined },
};

describe('SideMenu', () => {
  it('lists the workspaces as real links with icons and marks the current one', () => {
    const html = renderToStaticMarkup(<SideMenu items={menu} currentKey="sales" />);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('aria-label="مساحات العمل"');
    expect(html.match(/<a /g)).toHaveLength(6);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/standard-side-menu__item--current" href="\/sales" aria-current="page"/);
    expect(html).toContain('وصل');
  });

  it('moves through the router on a plain click and leaves modified clicks to the browser', () => {
    const onNavigate = vi.fn();
    act(() => { renderer = create(<SideMenu items={menu} currentKey="home" onNavigate={onNavigate} />); });
    const link = renderer!.root.findAllByType('a')[2]!;
    const plain = { button: 0, defaultPrevented: false, preventDefault: vi.fn() };
    act(() => link.props.onClick(plain));
    expect(plain.preventDefault).toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledWith('/marketing');
    const newTab = { button: 0, metaKey: true, defaultPrevented: false, preventDefault: vi.fn() };
    act(() => link.props.onClick(newTab));
    expect(newTab.preventDefault).not.toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});

describe('currentLinkKey', () => {
  const routed: FrameLink[] = [
    { key: 'home', label: 'الرئيسية', href: '/', match: '/' },
    { key: 'sales', label: 'المبيعات', href: '/sales', match: '/sales' },
    { key: 'deals', label: 'الصفقات', href: '/sales/deals', match: '/sales/deals' },
  ];

  it('follows the route through the longest matching prefix, and a given key wins', () => {
    expect(currentLinkKey(routed, undefined, '/sales/clients/42')).toBe('sales');
    expect(currentLinkKey(routed, undefined, '/sales/deals/7?tab=files')).toBe('deals');
    expect(currentLinkKey(routed, undefined, '/salesforce')).toBeUndefined();
    expect(currentLinkKey(routed, undefined, '/files')).toBeUndefined();
    expect(currentLinkKey(routed, undefined, '/?tab=late')).toBe('home');
    expect(currentLinkKey(routed, 'deals', '/')).toBe('deals');
    expect(currentLinkKey(routed.slice(1), undefined, '/marketing')).toBeUndefined();
  });

  it('marks the side menu item from the path', () => {
    const html = renderToStaticMarkup(<SideMenu items={[...menu.slice(0, 1), { ...menu[1]!, match: '/sales' }]} currentPath="/sales/clients/42" />);
    expect(html).toMatch(/href="\/sales" aria-current="page"/);
  });
});

describe('PageTop', () => {
  it('draws the breadcrumb, one h1 with its count and the title-row main button', () => {
    const html = renderToStaticMarkup(
      <PageTop breadcrumb={[{ label: 'المبيعات', href: '/sales' }, { label: 'العملاء' }]} title="العملاء" count={48} action={<Button>إضافة عميل</Button>} />,
    );
    expect(html).toContain('<nav class="standard-page-top__breadcrumb" aria-label="المسار">');
    expect(html).toContain('aria-current="page">العملاء');
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('48');
    expect(html).toContain('data-tone="main"');
  });

  it('puts the utilities beside the breadcrumb and lets a crumb go back with its kept state', () => {
    const back = vi.fn();
    act(() => {
      renderer = create(
        <PageTop breadcrumb={[{ label: 'اليوم', href: '/today', onClick: back }, { label: 'سارة' }]} title="سارة" utilities={<button type="button" aria-label="التنبيهات">!</button>} />,
      );
    });
    expect(renderer!.root.findByProps({ className: 'standard-page-top__utilities' })).toBeTruthy();
    const event = { button: 0, defaultPrevented: false, preventDefault: vi.fn() };
    act(() => renderer!.root.findByType('a').props.onClick(event));
    expect(event.preventDefault).toHaveBeenCalled();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('keeps only the title on a phone', () => {
    const html = renderToStaticMarkup(<PageTop phone breadcrumb={[{ label: 'المبيعات', href: '/sales' }]} title="العملاء" action={<Button>إضافة عميل</Button>} />);
    expect(html).not.toContain('المسار');
    expect(html).not.toContain('data-tone="main"');
    expect(html).toContain('<h1>العملاء</h1>');
  });
});

describe('PhoneTopBar', () => {
  it('puts back with → and the previous page on the right and at most two icon actions', () => {
    const action = (key: string) => ({ key, label: `إجراء ${key}`, icon: <icons.search />, onClick: () => undefined });
    const html = renderToStaticMarkup(<PhoneTopBar back={{ label: 'العملاء', href: '/clients' }} actions={[action('1'), action('2'), action('3')]} />);
    expect(html).toContain('aria-label="رجوع إلى العملاء"');
    expect(html).toContain('lucide-arrow-right');
    expect(html).toContain('إجراء 1');
    expect(html).toContain('إجراء 2');
    expect(html).not.toContain('إجراء 3');
  });

  it('points back to the left in English', () => {
    language.value = 'en';
    const html = renderToStaticMarkup(<PhoneTopBar back={{ label: 'Clients', onClick: () => undefined }} />);
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('lucide-arrow-left');
    expect(html).toContain('Back to Clients');
  });
});

describe('PhoneMenu and RecordContactBar', () => {
  it('shows at most five slots with the current one marked, the fifth opening «المزيد»', () => {
    const html = renderToStaticMarkup(<PhoneMenu items={menu} currentKey="home" />);
    expect(html.match(/<li>/g)).toHaveLength(5);
    expect(html.match(/<a /g)).toHaveLength(4);
    expect(html).toContain('المزيد');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('المهام');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    const five = renderToStaticMarkup(<PhoneMenu items={menu.slice(0, 5)} currentKey="home" />);
    expect(five.match(/<a /g)).toHaveLength(5);
    expect(five).not.toContain('المزيد');
  });

  it('opens a sheet with the rest of the workspaces, the tools and the account section', () => {
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), fullscreenElement: null, documentElement: { style }, activeElement: null, body: { style: {} } });
    const onNavigate = vi.fn();
    act(() => {
      renderer = create(
        <PhoneMenu
          items={menu}
          currentKey="tasks"
          menuFooter={[{ key: 'settings', label: 'الإعدادات', href: '/settings' }]}
          account={<button type="button">تسجيل الخروج</button>}
          onNavigate={onNavigate}
        />,
      );
    });
    const more = renderer!.root.findByProps({ 'aria-haspopup': 'dialog' });
    expect(more.props['aria-current']).toBe('page');
    act(() => more.props.onClick());
    const tree = JSON.stringify(renderer!.toJSON());
    expect(tree).toContain('المهام');
    expect(tree).toContain('الإعدادات');
    expect(tree).toContain('تسجيل الخروج');
    const tasks = renderer!.root.findAll((node) => node.type === 'a' && node.props.href === '/tasks')[0]!;
    expect(tasks.props['aria-current']).toBe('page');
    act(() => tasks.props.onClick({ button: 0, defaultPrevented: false, preventDefault: vi.fn() }));
    expect(onNavigate).toHaveBeenCalledWith('/tasks');
    expect(renderer!.root.findAll((node) => node.type === 'a' && node.props.href === '/tasks')).toHaveLength(0);
  });

  it('lists extra workspaces in the «المزيد» sheet even when the bar has room', () => {
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), fullscreenElement: null, documentElement: { style }, activeElement: null, body: { style: {} } });
    act(() => {
      renderer = create(<PhoneMenu items={menu.slice(0, 2)} moreItems={[{ key: 'legal', label: 'القانونية', href: '/legal', match: '/legal' }]} currentPath="/legal/contracts/9" />);
    });
    expect(renderer!.root.findAll((node) => node.type === 'a')).toHaveLength(2);
    const more = renderer!.root.findByProps({ 'aria-haspopup': 'dialog' });
    expect(more.props['aria-current']).toBe('page');
    act(() => more.props.onClick());
    expect(JSON.stringify(renderer!.toJSON())).toContain('القانونية');
  });

  it('offers the five contact actions in order with a tel: link', () => {
    const html = renderToStaticMarkup(<RecordContactBar {...contact} />);
    const labels = [...html.matchAll(/standard-contact-bar__label">([^<]+)</g)].map((match) => match[1]);
    expect(labels).toEqual(['اتصال', 'واتساب', 'موعد', 'النشاط', 'الملف']);
    expect(html).toContain('href="tel:+966500001234"');
    expect(html).toContain('aria-haspopup="dialog"');
  });
});

describe('StandardFrame', () => {
  it('uses the side menu and page top on a computer, with no phone bars', () => {
    const html = renderToStaticMarkup(
      <StandardFrame menu={menu} currentKey="home" top={{ title: 'اليوم', action: <Button>إضافة عميل</Button> }}><p>المحتوى</p></StandardFrame>,
    );
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('standard-side-menu');
    expect(html).toContain('<main class="standard-frame__main">');
    expect(html).toContain('data-tone="main"');
    expect(html).not.toContain('standard-phone-menu');
    expect(html).not.toContain('standard-phone-top');
  });

  it('uses the top bar and bottom menu on a phone and moves the main button to the bottom', () => {
    screen(true);
    act(() => {
      renderer = create(
        <StandardFrame menu={menu} currentKey="home" top={{ title: 'العملاء', action: <Button>إضافة عميل</Button> }}><p>المحتوى</p></StandardFrame>,
      );
    });
    const tree = JSON.stringify(renderer!.toJSON());
    expect(tree).toContain('standard-phone-top');
    expect(tree).toContain('standard-phone-menu');
    expect(tree).toContain('standard-frame__phone-action');
    expect(tree).not.toContain('standard-side-menu');
    expect(style.setProperty).toHaveBeenCalledWith('--standard-frame-bottom', '136px');
  });

  it('adds the workspaces a custom phone menu leaves out to «المزيد»', () => {
    screen(true);
    const phoneMenu: FrameLink[] = [{ key: 'home', label: 'عملي', href: '/' }, { key: 'clients', label: 'العملاء', href: '/clients' }];
    act(() => {
      renderer = create(<StandardFrame menu={menu} phoneMenu={phoneMenu} currentKey="home"><p>المحتوى</p></StandardFrame>);
    });
    const phone = renderer!.root.findByType(PhoneMenu);
    expect(phone.props.items).toEqual(phoneMenu);
    expect(phone.props.moreItems.map((item: FrameLink) => item.key)).toEqual(menu.filter((item) => item.key !== 'home').map((item) => item.key));
    expect(JSON.stringify(renderer!.toJSON())).toContain('المزيد');
  });

  it('replaces the phone menu with the contact bar on a record page', () => {
    screen(true);
    act(() => {
      renderer = create(<StandardFrame menu={menu} currentKey="sales" contactBar={contact} phoneTitle={false} top={{ title: 'سارة' }}><p>سجل</p></StandardFrame>);
    });
    const tree = JSON.stringify(renderer!.toJSON());
    expect(tree).toContain('standard-contact-bar--bar');
    expect(tree).not.toContain('standard-phone-menu');
    expect(renderer!.root.findAllByType('h1')).toHaveLength(0);
    expect(style.setProperty).toHaveBeenCalledWith('--standard-frame-bottom', '64px');
    act(() => renderer!.unmount());
    renderer = null;
    expect(style.removeProperty).toHaveBeenCalledWith('--standard-frame-bottom');
    expect(style.removeProperty).toHaveBeenCalledWith('--standard-selection-bottom');
  });

  it('puts the tools and account at the foot of the side menu', () => {
    const html = renderToStaticMarkup(
      <StandardFrame menu={menu} currentKey="home" menuFooter={[{ key: 'settings', label: 'الإعدادات', href: '/settings' }]} account={<span>حسابي</span>}>
        <p>المحتوى</p>
      </StandardFrame>,
    );
    expect(html).toContain('standard-side-menu__foot');
    expect(html).toContain('الإعدادات');
    expect(html).toContain('حسابي');
  });

  it('hides the menus and bars for a full-screen page', () => {
    screen(true);
    act(() => {
      renderer = create(<StandardFrame menu={menu} currentKey="home" chrome="none" top={{ title: 'محادثة', action: <Button>إرسال</Button> }}><p>المحادثة</p></StandardFrame>);
    });
    const tree = JSON.stringify(renderer!.toJSON());
    expect(tree).toContain('المحادثة');
    expect(tree).not.toContain('standard-phone-menu');
    expect(tree).not.toContain('standard-phone-top');
    expect(tree).not.toContain('standard-side-menu');
    expect(style.setProperty).toHaveBeenCalledWith('--standard-frame-bottom', '0px');
  });

  it('follows English direction', () => {
    language.value = 'en';
    const html = renderToStaticMarkup(<StandardFrame menu={menu} currentKey="home"><p>Content</p></StandardFrame>);
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('lang="en"');
  });
});
