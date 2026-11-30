// Website-request HQ screens in both languages, with synthetic requests and no control connection.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createFakeFleetSource } from '../app/src/data/fake';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import type { HqSource } from '../app/src/data/hq';
import { ControlI18nProvider, type Language } from '../app/src/i18n';
import HqRoot from '../app/src/pages/hq/HqRoot';
import { whatsAppUrl } from '../app/src/pages/hq/RequestPage';
import { parseRoute, type HqRoute } from '../app/src/pages/hq/routes';

const SARA = '00000000-0000-4000-8000-000000000b01';
const NOURA = '00000000-0000-4000-8000-000000000b02';
const OMAR = '00000000-0000-4000-8000-000000000b03';
const mounted: ReactTestRenderer[] = [];
const focused: { type: string; text: string; href?: string; value?: string; role?: string }[] = [];
const windowListeners: Record<string, (() => void)[]> = {};
const documentListeners: Record<string, (() => void)[]> = {};

let menuOpen = '1';
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  focused.splice(0);
  menuOpen = '1';
  for (const key of Object.keys(windowListeners)) delete windowListeners[key];
  for (const key of Object.keys(documentListeners)) delete documentListeners[key];
  vi.stubGlobal('window', {
    location: { hash: '' },
    // The side menu opened out (it starts folded otherwise); the folded menu has its own test.
    localStorage: { getItem: (key: string) => (key === 'wassel-hq:menu-open' ? menuOpen : null), setItem: (_key: string, value: string) => { menuOpen = value; } },
    scrollTo: vi.fn(),
    // The shared standard frame reads the screen width; the computer layout unless a test says otherwise.
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener: vi.fn((name: string, listener: () => void) => { (windowListeners[name] ??= []).push(listener); }),
    removeEventListener: vi.fn((name: string, listener: () => void) => {
      windowListeners[name] = (windowListeners[name] ?? []).filter((entry) => entry !== listener);
    }),
  });
  vi.stubGlobal('document', {
    documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} } }, title: '', visibilityState: 'visible',
    addEventListener: vi.fn((name: string, listener: () => void) => { (documentListeners[name] ??= []).push(listener); }),
    removeEventListener: vi.fn((name: string, listener: () => void) => {
      documentListeners[name] = (documentListeners[name] ?? []).filter((entry) => entry !== listener);
    }),
  });
});

afterEach(async () => {
  for (const renderer of mounted.splice(0)) await act(async () => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function flush() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

function childText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(childText).join(' ');
  if (value && typeof value === 'object' && 'props' in value) {
    return childText((value as { props?: { children?: unknown } }).props?.children);
  }
  return '';
}

async function render(language: Language = 'en', source: HqSource = createFakeHqSource(), initialRoute: HqRoute = { name: 'requests' }) {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(
      <ControlI18nProvider initialLanguage={language}>
        <HqRoot hqSource={source} fleetSource={createFakeFleetSource()} fakeMode initialRoute={initialRoute} />
      </ControlI18nProvider>,
      {
        createNodeMock: (element) => ({
          focus: () => focused.push({
            type: String(element.type), text: childText(element.props.children),
            href: element.props.href, value: element.props.value, role: element.props.role,
          }),
          getClientRects: () => [1],
        }),
      },
    );
    await flush();
  });
  mounted.push(renderer!);
  return renderer!;
}

function text(node: ReactTestInstance): string {
  return node.children.map((child) => typeof child === 'string' ? child : text(child)).join(' ').replace(/\s+/g, ' ');
}

function controls(renderer: ReactTestRenderer, label: string) {
  return renderer.root.findAll((node) => (node.type === 'button' || node.type === 'a') && text(node).trim() === label);
}

function buttons(renderer: ReactTestRenderer, label: string) {
  return renderer.root.findAllByType('button').filter((button) => text(button).trim() === label);
}

async function click(renderer: ReactTestRenderer, label: string, index = 0) {
  const control = controls(renderer, label)[index];
  if (!control) throw new Error(`No control "${label}"`);
  await act(async () => {
    control.props.onClick?.({ preventDefault() {}, button: 0, metaKey: false, ctrlKey: false, shiftKey: false });
    await flush();
  });
}

async function type(renderer: ReactTestRenderer, id: string, value: string) {
  const field = renderer.root.find((node) => (node.type === 'input' || node.type === 'textarea') && node.props.id === id);
  await act(async () => { field.props.onChange({ target: { value } }); await flush(); });
}

async function chooseReason(renderer: ReactTestRenderer, value: string) {
  const field = renderer.root.find((node) => node.type === 'input' && node.props.type === 'radio' && node.props.value === value);
  await act(async () => { field.props.onChange(); await flush(); });
}

async function submit(renderer: ReactTestRenderer, containing: string) {
  const form = renderer.root.findAllByType('form').find((node) => text(node).includes(containing));
  if (!form) throw new Error(`No form with "${containing}"`);
  await act(async () => { form.props.onSubmit({ preventDefault() {} }); await flush(); });
}

describe('HQ website requests', () => {
  it('starts with the side menu folded to icons, keeps names for screen readers, and remembers opening it', async () => {
    menuOpen = '0';
    const renderer = await render();
    const aside = renderer.root.findByType('aside');
    expect(String(aside.props.className)).toContain('standard-side-menu--folded');
    const requests = aside.find((node) => node.type === 'a' && node.props.href === '#/requests');
    expect(requests.props.title).toBe('Website requests (New: 2)');
    expect(text(requests)).toContain('Website requests');
    const open = aside.find((node) => node.type === 'button' && node.props['aria-label'] === 'Show the menu');
    expect(open.props['aria-expanded']).toBe(false);
    await act(async () => { open.props.onClick(); await flush(); });
    expect(menuOpen).toBe('1');
    expect(String(renderer.root.findByType('aside').props.className)).not.toContain('folded');
    expect(renderer.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'Hide the menu')).toHaveLength(1);
  });

  it('renders counts, Western digits, quiet announcements, badge text and the retention notice in English', async () => {
    const renderer = await render();
    const page = text(renderer.root);
    expect(page).toContain('Website requests');
    expect(page).toContain('New 2');
    expect(page).toContain('Noura Example');
    expect(page).toContain('Example Fields Co.');
    expect(page).toContain('Planning our first project');
    expect(page).toContain('Finance, Procurement');
    expect(page).toContain('Spam requests are deleted automatically after 30 days, and closed requests after 12 months.');
    expect(page).not.toContain('Omar Sample');
    expect(page).not.toMatch(/[٠-٩]/);
    expect(document.title).toBe('(2) Wassel HQ');
    expect(renderer.root.findAll((node) => node.props['aria-label'] === 'New: 2')).toHaveLength(0);
    expect(renderer.root.findAll((node) => node.props.className === 'sr-only' && text(node) === 'New: 2')).toHaveLength(1);
    expect(renderer.root.findAll((node) => node.type === 'span' && node.props['aria-hidden'] === 'true' && text(node) === '2')).toHaveLength(1);
    // The page's own announcements; the shared frame's buttons keep their own live region.
    const live = renderer.root.findByType('main').findAll((node) => node.props['aria-live'] === 'polite');
    expect(live).toHaveLength(1);
    expect(text(live[0]!)).toBe('Results: 2');
    expect(live[0]!.props.className).toContain('sr-only');
    expect(parseRoute('#/requests')).toEqual({ name: 'requests', status: undefined });
    expect(parseRoute('#/requests?status=contacted')).toEqual({ name: 'requests', status: 'contacted' });
  });

  it('renders Arabic with the exact website labels, operator wording and retention notice', async () => {
    const renderer = await render('ar');
    const page = text(renderer.root);
    expect(page).toContain('طلبات الموقع');
    expect(page).toContain('جديدة 2');
    expect(page).toContain('3 إلى 5 مشاريع');
    expect(page).toContain('المبيعات، التسويق، المشاريع والوحدات');
    expect(page).toContain('نخطّط لأول مشروع');
    expect(page).toContain('تُحذف الطلبات غير المرغوب فيها تلقائيًا بعد 30 يومًا، والطلبات المغلقة بعد 12 شهرًا.');
    expect(page).not.toMatch(/[٠-٩]/);
    expect(document.title).toBe('(2) مقر وصل');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('filters every status in the address and shows all counts', async () => {
    const renderer = await render();
    await click(renderer, 'Contacted 1');
    expect(text(renderer.root)).toContain('Omar Sample');
    expect(text(renderer.root)).not.toContain('Noura Example');
    expect(window.location.hash).toBe('/requests?status=contacted');
    await click(renderer, 'Meeting set 1');
    expect(text(renderer.root)).toContain('ريم الافتراضية');
    await click(renderer, 'Closed 1');
    expect(text(renderer.root)).toContain('Lina Demo');
    await click(renderer, 'Spam 1');
    expect(text(renderer.root)).toContain('إعلان تجريبي');
    await click(renderer, 'All 6');
    const page = text(renderer.root);
    for (const name of ['Noura Example', 'Omar Sample', 'Lina Demo', 'إعلان تجريبي']) expect(page).toContain(name);
  });

  it('opens a refreshable request address and Back restores its originating tab and row focus', async () => {
    const renderer = await render('en', createFakeHqSource(), { name: 'request', id: OMAR, from: 'contacted' });
    expect(text(renderer.root)).toContain('Omar Sample');
    expect(text(renderer.root)).toContain('Operations Director');
    expect(focused.some((entry) => entry.type === 'h1' && entry.text.includes('Omar Sample'))).toBe(true);
    expect(parseRoute(`#/request/${OMAR}?from=contacted`)).toEqual({ name: 'request', id: OMAR, from: 'contacted' });
    focused.splice(0);
    await click(renderer, 'Back to website requests');
    expect(window.location.hash).toBe('/requests?status=contacted');
    expect(text(renderer.root)).toContain('Omar Sample');
    expect(focused.at(-1)?.href).toBe(`#/request/${OMAR}?from=contacted`);
  });

  it('shows owner-facing details, preserves message breaks, hides identifiers and builds contact links', async () => {
    const renderer = await render();
    await click(renderer, 'سارة النموذج');
    expect(focused.at(-1)).toMatchObject({ type: 'h1', text: 'سارة النموذج' });
    const page = text(renderer.root);
    expect(page).toContain('Request details');
    expect(page).toContain('Departments');
    expect(page).toContain('Message');
    expect(page).toContain('sara.example@example.com');
    expect(page).toContain('05 0000 0101');
    expect(page).toContain('Arabic');
    expect(page).toContain('WhatsApp, Email');
    expect(page).toContain('هل تشمل التهيئة تدريب الفريق؟');
    expect(page).toContain('#106');
    expect(page).not.toContain(SARA);
    expect(page).not.toContain('Rate-limit hash');
    expect(page).not.toContain('Request ID');
    const message = renderer.root.findAllByType('p').find((node) => text(node).includes('هل تشمل التهيئة'));
    expect(message?.props.className).toContain('whitespace-pre-wrap');
    const hrefs = renderer.root.findAllByType('a').map((node) => node.props.href);
    expect(hrefs).toContain('mailto:sara.example@example.com');
    expect(hrefs).toContain('tel:05 0000 0101');
    expect(hrefs).toContain('https://wa.me/966500000101');
    expect(whatsAppUrl('05 0000 0101')).toBe('https://wa.me/966500000101');
    expect(buttons(renderer, 'Copy email')).toHaveLength(1);
    expect(buttons(renderer, 'Copy phone')).toHaveLength(1);
    expect(buttons(renderer, 'Save')).toHaveLength(1);
  });

  it('omits phone actions when the optional phone is missing', async () => {
    const renderer = await render();
    await click(renderer, 'Noura Example');
    expect(text(renderer.root)).toContain('English');
    expect(buttons(renderer, 'Copy email')).toHaveLength(1);
    expect(buttons(renderer, 'Copy phone')).toHaveLength(0);
    const hrefs = renderer.root.findAllByType('a').map((node) => node.props.href);
    expect(hrefs).toContain('mailto:noura.example@example.com');
    expect(hrefs.some((href) => typeof href === 'string' && (href.startsWith('tel:') || href.startsWith('https://wa.me/')))).toBe(false);
  });

  it('hides handling and one-click controls without manage but keeps contact actions', async () => {
    const renderer = await render('en', createFakeHqSource({ keys: ['hq.requests.view'] }));
    await click(renderer, 'Noura Example');
    expect(buttons(renderer, 'Save')).toHaveLength(0);
    expect(buttons(renderer, 'Delete request')).toHaveLength(0);
    expect(buttons(renderer, 'Mark as contacted')).toHaveLength(0);
    expect(renderer.root.findAllByType('textarea')).toHaveLength(0);
    expect(buttons(renderer, 'Copy email')).toHaveLength(1);
    expect(text(renderer.root)).toContain('No internal note');
  });

  it('shows the existing no-access state and a plain title without view', async () => {
    const renderer = await render('en', createFakeHqSource({ keys: ['hq.tickets.view'] }));
    expect(text(renderer.root)).toContain('You do not have access to this page');
    expect(text(renderer.root)).toContain('See website requests');
    expect(text(renderer.root)).not.toContain('Noura Example');
    expect(document.title).toBe('Website requests | Wassel HQ');
  });

  it('marks a new request contacted in one click and refreshes the title count', async () => {
    const source = createFakeHqSource();
    const renderer = await render('en', source);
    await click(renderer, 'Noura Example');
    await click(renderer, 'Mark as contacted');
    expect(text(renderer.root)).toContain('Request saved.');
    expect(focused.at(-1)).toMatchObject({ type: 'p', role: 'status', text: 'Request saved.' });
    expect(buttons(renderer, 'Mark as contacted')).toHaveLength(0);
    expect(document.title).toBe('(1) Wassel HQ');
    const result = await source.rpc('hq_website_requests', { p_status: 'contacted' });
    expect((result.data as { items: { id: string; status: string }[] }).items.some((item) => item.id === NOURA && item.status === 'contacted')).toBe(true);
  });

  it('saves status and an internal note, updates counts and audits without the note', async () => {
    const source = createFakeHqSource();
    const renderer = await render('en', source);
    await click(renderer, 'Noura Example');
    await click(renderer, 'Contacted');
    await type(renderer, 'website-request-note', 'Internal follow-up only');
    await submit(renderer, 'Internal only');
    expect(text(renderer.root)).toContain('Request saved.');
    const result = await source.rpc('hq_website_requests', { p_status: 'contacted' });
    const data = result.data as { counts: { new: number }; items: { note: string; status: string }[] };
    expect(data.counts.new).toBe(1);
    expect(data.items.some((item) => item.note === 'Internal follow-up only' && item.status === 'contacted')).toBe(true);
    const audit = await source.rpc('hq_audit_log', {});
    const entry = (audit.data as { action: string; detail: Record<string, unknown> }[]).find((item) => item.action === 'website_request_updated');
    expect(entry?.detail).toEqual({ number: 105, before: 'new', after: 'contacted' });
    expect(JSON.stringify(entry?.detail)).not.toContain('Internal follow-up only');
  });

  it('requires a coded reason, moves focus through deletion, and renders the audit label', async () => {
    const source = createFakeHqSource();
    const renderer = await render('en', source);
    await click(renderer, 'Noura Example');
    await click(renderer, 'Delete request');
    expect(focused.at(-1)).toMatchObject({ type: 'input', value: 'data_deletion' });
    expect(text(renderer.root)).toContain('Use deletion for data-deletion, spam, test or duplicate requests. It cannot be undone.');
    const deleteForm = renderer.root.findAllByType('form').find((node) => text(node).includes('Yes, delete permanently'));
    expect(deleteForm?.props.noValidate).toBe(true);
    const radios = renderer.root.findAll((node) => node.type === 'input' && node.props.type === 'radio');
    expect(radios.map((node) => node.props.value)).toEqual(['data_deletion', 'spam', 'test', 'duplicate']);
    expect(radios.every((node) => node.props.required)).toBe(true);
    await submit(renderer, 'Yes, delete permanently');
    expect(text(renderer.root)).toContain('Choose a deletion reason.');
    expect(buttons(renderer, 'Save')).toHaveLength(1);
    await chooseReason(renderer, 'data_deletion');
    await submit(renderer, 'Yes, delete permanently');
    expect(text(renderer.root)).toContain('Request deleted.');
    expect(text(renderer.root)).not.toContain('Noura Example');
    expect(focused.at(-1)).toMatchObject({ type: 'p', role: 'status' });
    const result = await source.rpc('hq_website_requests', { p_status: 'new' });
    expect((result.data as { counts: { new: number } }).counts.new).toBe(1);
    await click(renderer, 'Change log');
    expect(text(renderer.root)).toContain('Data-deletion request');
    expect(text(renderer.root)).not.toContain('data_deletion');
  });

  it('uses the requested Arabic action wording and localized deletion validation', async () => {
    const renderer = await render('ar');
    await click(renderer, 'Noura Example');
    expect(buttons(renderer, 'وضعه كـ: تم التواصل')).toHaveLength(1);
    await click(renderer, 'حذف الطلب');
    expect(text(renderer.root)).toContain('استخدم الحذف لطلبات حذف البيانات أو غير المرغوب فيها أو التجريبية أو المكررة. لا يمكن التراجع عنه.');
    const deleteForm = renderer.root.findAllByType('form').find((node) => text(node).includes('نعم، احذف نهائياً'));
    expect(deleteForm?.props.noValidate).toBe(true);
    await submit(renderer, 'نعم، احذف نهائياً');
    expect(text(renderer.root)).toContain('اختر سبب الحذف.');
  });

  it('labels the automatic purge actor as System in the change log', async () => {
    const source = createFakeHqSource();
    const original = source.rpc.bind(source);
    source.rpc = (name, args = {}) => name === 'hq_audit_log'
      ? Promise.resolve({ data: [{ id: 1, at: '2026-11-17T21:30:00Z', actor: 'system', actorEmail: null, action: 'website_requests_purged', slug: null, detail: { count: 2 } }], error: null })
      : original(name, args);
    const renderer = await render('en', source, { name: 'audit' });
    expect(text(renderer.root)).toContain('Website requests deleted automatically');
    expect(text(renderer.root)).toContain('by System');
    expect(text(renderer.root)).not.toContain('by system');
  });

  it('uses a fixed table at 1024px, cards below it, and keeps job title out of the table', async () => {
    const renderer = await render();
    const table = renderer.root.findByType('table');
    expect(table.props.className).toContain('table-fixed');
    expect(table.props.className).not.toContain('min-w-');
    expect(table.parent?.props.className).toContain('max-lg:hidden');
    expect(table.parent?.props.className).not.toContain('overflow-x-auto');
    expect(table.findAllByType('th').map((node) => text(node))).toEqual(['Request', 'Received', 'Name', 'Status', 'Company', 'Number of projects', 'Departments']);
    const cards = renderer.root.findAllByType('ul').find((node) => node.props.className?.includes('lg:hidden'));
    expect(cards).toBeTruthy();
    expect(text(cards!)).toContain('Job title');
    // The page's buttons; the shared frame's account buttons are sized by the standard Button.
    for (const button of renderer.root.findByType('main').findAllByType('button')) {
      expect(button.props.className, text(button)).toMatch(/min-h-(?:11|12)/);
      expect(button.props.className, text(button)).toContain('focus-visible');
    }
  });

  it('keeps status tabs visible and disabled while a filter is loading', async () => {
    const source = createFakeHqSource();
    const original = source.rpc.bind(source);
    let release!: () => void;
    source.rpc = (name, args = {}) => {
      if (name === 'hq_website_requests' && args.p_status === 'contacted') {
        return new Promise((resolve) => { release = () => { void original(name, args).then(resolve); }; });
      }
      return original(name, args);
    };
    const renderer = await render('en', source);
    await click(renderer, 'Contacted 1');
    const tabs = renderer.root.findAllByType('button').filter((node) => typeof node.props['aria-pressed'] === 'boolean');
    expect(tabs).toHaveLength(6);
    expect(tabs.every((node) => node.props.disabled)).toBe(true);
    expect(buttons(renderer, 'Contacted')).toHaveLength(1);
    await act(async () => { release(); await flush(); });
    expect(text(renderer.root)).toContain('Omar Sample');
  });

  it('reloads the new count every two minutes and on focus or visibility, then cleans up', async () => {
    vi.useFakeTimers();
    const source = createFakeHqSource();
    const rpc = vi.spyOn(source, 'rpc');
    const renderer = await render('en', source);
    const calls = () => rpc.mock.calls.filter(([name, args]) => name === 'hq_website_requests' && args?.p_status === 'new').length;
    const initial = calls();
    await act(async () => { vi.advanceTimersByTime(120_000); await flush(); });
    expect(calls()).toBe(initial + 1);
    await act(async () => { for (const listener of windowListeners.focus ?? []) listener(); await flush(); });
    expect(calls()).toBe(initial + 2);
    document.visibilityState = 'hidden';
    await act(async () => { for (const listener of documentListeners.visibilitychange ?? []) listener(); await flush(); });
    expect(calls()).toBe(initial + 2);
    document.visibilityState = 'visible';
    await act(async () => { for (const listener of documentListeners.visibilitychange ?? []) listener(); await flush(); });
    expect(calls()).toBe(initial + 3);
    await act(async () => renderer.unmount());
    expect(window.removeEventListener).toHaveBeenCalledWith('focus', expect.any(Function));
    expect(document.removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('isolates Latin names, companies and roles with bdi in Arabic tables, cards and details', async () => {
    const renderer = await render('ar', createFakeHqSource(), { name: 'requests', status: 'contacted' });
    const isolated = (value: string) => renderer.root.findAllByType('bdi').filter((node) => text(node) === value);
    expect(isolated('Omar Sample')).toHaveLength(2);
    expect(isolated('Fictional Developments Ltd.')).toHaveLength(2);
    expect(isolated('Operations Director')).toHaveLength(1);
    await click(renderer, 'Omar Sample');
    for (const value of ['Omar Sample', 'Fictional Developments Ltd.', 'Operations Director']) {
      expect(isolated(value)).not.toHaveLength(0);
    }
  });

  it('passes the design source rules for both request screens', async () => {
    await render();
    for (const name of ['RequestsPage.tsx', 'RequestPage.tsx']) {
      const source = readFileSync(fileURLToPath(new URL(`../app/src/pages/hq/${name}`, import.meta.url)), 'utf8');
      expect(source).not.toMatch(/<select\b|fixed\s+inset-0|(?:window\.)?(?:confirm|alert|prompt)\s*\(/);
      expect(source).not.toMatch(/[٠-٩۰-۹]/u);
    }
  });
});
