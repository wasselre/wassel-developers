// Wassel HQ screens against the in-memory synthetic HQ: lists, switches with reasons, empty prices, tickets, access and states.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createFakeFleetSource } from '../app/src/data/fake';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import { nextMonthStarts, type HqSource } from '../app/src/data/hq';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatDay, parseAmount } from '../app/src/hqI18n';
import { ControlI18nProvider, type Language } from '../app/src/i18n';
import HqRoot from '../app/src/pages/hq/HqRoot';
import { parseRoute, routeHref, type HqRoute } from '../app/src/pages/hq/routes';
import type { SecondFactorApi } from '../app/src/pages/hq/SecondFactorPage';

const mounted: ReactTestRenderer[] = [];
const ALL_KEYS = ['hq.clients.view', 'hq.switches.manage', 'hq.prices.view', 'hq.prices.manage', 'hq.wallet.view', 'hq.tickets.view', 'hq.tickets.manage', 'hq.audit.view'];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} } }, title: '' });
  // The shared standard frame reads the screen width; these tests draw the computer layout.
  if (typeof window === 'undefined') {
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { hash: '' },
      innerWidth: 1366, innerHeight: 900, scrollY: 0, scrollTo() {}, addEventListener() {}, removeEventListener() {},
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms), clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    });
  }
});

afterEach(async () => {
  for (const renderer of mounted.splice(0)) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
});

async function flush() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

async function render(route: HqRoute, options: { source?: HqSource; language?: Language; fakeMode?: boolean; secondFactor?: SecondFactorApi } = {}) {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(
      <ControlI18nProvider initialLanguage={options.language ?? 'en'}>
        <HqRoot hqSource={options.source ?? createFakeHqSource()} fleetSource={createFakeFleetSource()} fakeMode={options.fakeMode ?? true} initialRoute={route} secondFactor={options.secondFactor} />
      </ControlI18nProvider>,
    );
    await flush();
  });
  mounted.push(renderer!);
  return renderer!;
}

function text(node: ReactTestInstance): string {
  return node.children.map((child) => typeof child === 'string' ? child : text(child)).join(' ').replace(/\s+/g, ' ');
}

function buttons(renderer: ReactTestRenderer, label: string) {
  return renderer.root.findAllByType('button').filter((button) => text(button).trim() === label);
}

async function click(renderer: ReactTestRenderer, label: string, index = 0) {
  const button = buttons(renderer, label)[index];
  if (!button) throw new Error(`No button "${label}"`);
  await act(async () => { button.props.onClick?.({ preventDefault() {} }); await flush(); });
}

async function type(renderer: ReactTestRenderer, id: string, value: string) {
  const field = renderer.root.find((node) => (node.type === 'input' || node.type === 'textarea') && node.props.id === id);
  await act(async () => { field.props.onChange({ target: { value } }); await flush(); });
}

/** The smallest price row (a div) whose name is exactly this item. */
function rowOf(renderer: ReactTestRenderer, name: string): ReactTestInstance {
  const rows = renderer.root.findAll((node) => node.type === 'div' && typeof node.props.className === 'string'
    && /(^|\s)(p-4|py-3)(\s|$)/.test(node.props.className)
    && node.findAll((child) => child.type === 'p' && text(child).trim() === name).length > 0);
  if (!rows.length) throw new Error(`No row "${name}"`);
  return rows.at(-1)!;
}

async function submit(renderer: ReactTestRenderer, containing: string) {
  const form = renderer.root.findAllByType('form').find((node) => text(node).includes(containing));
  if (!form) throw new Error(`No form with "${containing}"`);
  await act(async () => { form.props.onSubmit({ preventDefault() {} }); await flush(); });
}

describe('HQ clients', () => {
  it('lists the synthetic clients with tickets, waiting switches and wallet read-backs', async () => {
    const renderer = await render({ name: 'clients' });
    const page = text(renderer.root);
    expect(page).toContain('Sample data — Wassel HQ is not connected to the control project');
    for (const name of ['Sample Developer A', 'Sample Developer B', 'Sample Developer C']) expect(page).toContain(name);
    expect(page).toContain('urgent');
    expect(page).toContain('waiting to reach the company');
    expect(page).toContain('Owed');
    expect(page).toContain('Not read yet');
  });

  it('filters by search and offers to clear an empty search', async () => {
    const renderer = await render({ name: 'clients' });
    await type(renderer, 'hq-client-search', 'nothing-like-this');
    expect(text(renderer.root)).toContain('No client matches this search');
    await click(renderer, 'Clear the search');
    expect(text(renderer.root)).toContain('Sample Developer B');
  });

  it('shows the load failure with a retry, and the permission name when refused', async () => {
    const failing = await render({ name: 'clients' }, { source: createFakeHqSource({ failWith: { code: 'P0001', message: 'synthetic outage' } }) });
    expect(text(failing.root)).toContain('We could not read this from Wassel HQ');
    const denied = await render({ name: 'clients' }, { source: createFakeHqSource({ keys: ['hq.prices.view'] }) });
    expect(text(denied.root)).toContain('You do not have access to this page');
    expect(text(denied.root)).toContain('See clients');
  });

  it('defaults to Arabic with Latin digits', async () => {
    const renderer = await render({ name: 'clients' }, { language: 'ar' });
    const page = text(renderer.root);
    expect(page).toContain('شركة نموذجية أ');
    expect(page).toContain('بيانات تجريبية');
    expect(page).not.toMatch(/[٠-٩]/);
  });
});

describe('HQ client switches', () => {
  it('groups AI features under their workspace and lists separate products', async () => {
    const renderer = await render({ name: 'client', slug: 'sample-developer-a' });
    const page = text(renderer.root);
    expect(page).toContain('Workspaces');
    expect(page).toContain('AI features');
    expect(page).toContain('Separate products');
    expect(page).toContain('Official WhatsApp line');
    expect(page.indexOf('Sales')).toBeLessThan(page.indexOf('WhatsApp AI agent'));
  });

  it('asks for a reason in place, refuses a short one, then saves and marks it waiting', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'client', slug: 'sample-developer-b' }, { source });
    const before = buttons(renderer, 'Turn off').length;
    await click(renderer, 'Turn off');
    await type(renderer, 'reason-sales', 'no');
    await submit(renderer, 'Turn off for this client');
    expect(text(renderer.root)).toContain('Write a reason of at least three letters.');
    await type(renderer, 'reason-sales', 'Pilot ended');
    await submit(renderer, 'Turn off for this client');
    const page = text(renderer.root);
    expect(page).toContain('Saved in HQ. It reaches the company with the next push.');
    expect(page).toContain('Waiting to reach the company');
    expect(page).toContain('Pilot ended');
    expect(buttons(renderer, 'Turn off').length).toBe(before - 1);
    const log = await source.rpc('hq_audit_log', {});
    expect((log.data as { action: string; detail: { reason: string } }[])[0]).toMatchObject({ action: 'hq_switch_set', detail: { reason: 'Pilot ended' } });
  });

  it('hides switch, ticket and wallet actions the operator may not use', async () => {
    const renderer = await render({ name: 'client', slug: 'sample-developer-a' }, { source: createFakeHqSource({ keys: ['hq.clients.view'] }) });
    expect(buttons(renderer, 'Turn on')).toHaveLength(0);
    expect(buttons(renderer, 'Turn off')).toHaveLength(0);
    expect(buttons(renderer, 'Open a ticket')).toHaveLength(0);
    expect(text(renderer.root)).toContain('You cannot see this client’s wallet');
    expect(text(renderer.root)).toContain('You cannot see this client’s tickets');
  });

  it('shows the wallet read-back and says top-ups are made with the billing tool', async () => {
    const renderer = await render({ name: 'client', slug: 'sample-developer-a' });
    const page = text(renderer.root);
    expect(page).toContain('Top-ups and corrections are made with the billing tool');
    expect(page).toContain('Bank transfer');
    expect(page).toMatch(/SAR\s?5,000/);
  });

  it('explains a missing client', async () => {
    const renderer = await render({ name: 'client', slug: 'no-such-client' });
    expect(text(renderer.root)).toContain('This client was not found');
  });

  it('opens a ticket for the client from its page', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'client', slug: 'sample-developer-b' }, { source });
    await click(renderer, 'Open a ticket');
    await type(renderer, 'new-ticket-title', 'Cannot export the report');
    await type(renderer, 'new-ticket-body', 'The export button does nothing.');
    await click(renderer, 'High');
    await submit(renderer, 'Open the ticket');
    const page = text(renderer.root);
    expect(page).toContain('Cannot export the report');
    expect(page).toContain('Not answered yet');
    expect(page).toContain('The export button does nothing.');
  });
});

describe('HQ review round 1', () => {
  it('shows riyal in Arabic, translated wallet state and edition, and the at-a-glance strip', async () => {
    const renderer = await render({ name: 'client', slug: 'sample-developer-a' }, { language: 'ar' });
    const page = text(renderer.root);
    expect(page).toContain('ريال');
    expect(page).not.toMatch(/SAR/);
    expect(page).toContain('نشطة');
    expect(page).toContain('المطوّرون');
    expect(page).not.toContain('developers');
    expect(page).toContain('التذاكر');
    expect(page.indexOf('تذاكر الدعم')).toBeLessThan(page.indexOf('مساحات العمل وميزات'));
  });

  it('flags a pushed switch the company disagrees with, here and in the clients list', async () => {
    const client = await render({ name: 'client', slug: 'sample-developer-a' });
    expect(text(client.root)).toContain('Differs from the company');
    const list = await render({ name: 'clients' });
    expect(text(list.root)).toContain('differ from the company');
  });

  it('draws a chosen option in sand with a copper outline, never as a main button', async () => {
    const renderer = await render({ name: 'tickets' });
    const chosen = renderer.root.findAllByType('button').filter((node) => node.props['aria-pressed'] === true);
    expect(chosen.length).toBeGreaterThan(0);
    for (const node of chosen) {
      expect(node.props.className).toContain('bg-brand-sand');
      expect(node.props.className).not.toContain('bg-brand-earth');
    }
  });

  it('refuses a past or malformed day for a price start', async () => {
    const renderer = await render({ name: 'prices' });
    await click(renderer, 'Set a price');
    await type(renderer, 'price-sales-amount', '100');
    await click(renderer, 'Another day');
    await type(renderer, 'price-sales-day', '2020-01-01');
    await submit(renderer, 'Save the price');
    expect(text(renderer.root)).toContain('Write a day from today on');
    await type(renderer, 'price-sales-day', '2099-01-15');
    await submit(renderer, 'Save the price');
    expect(text(renderer.root)).toContain('Price saved.');
    expect(text(renderer.root)).toContain('January 15, 2099');
  });

  it('says HQ does not send replies and shows how to reach the requester', async () => {
    const renderer = await render({ name: 'ticket', id: '00000000-0000-4000-8000-0000000000a2' });
    const page = text(renderer.root);
    expect(page).toContain('HQ does not send messages');
    expect(page).toContain('demo@example.test');
  });

  it('asks for a subject separately from the message when opening a ticket', async () => {
    const renderer = await render({ name: 'client', slug: 'sample-developer-b' });
    await click(renderer, 'Open a ticket');
    await type(renderer, 'new-ticket-body', 'Something broke.');
    await submit(renderer, 'Open the ticket');
    expect(text(renderer.root)).toContain('Write a subject of at least three letters.');
  });
});

describe('HQ recheck 1', () => {
  it('explains a disabled save, converts Arabic digits as typed, and confirms a typed day in words', async () => {
    const renderer = await render({ name: 'prices' });
    await click(renderer, 'Set a price');
    expect(text(renderer.root)).toContain('Write the amount first.');
    await type(renderer, 'price-sales-amount', '٥٠٠');
    const amount = renderer.root.find((node) => node.type === 'input' && node.props.id === 'price-sales-amount');
    expect(amount.props.value).toBe('500');
    expect(text(renderer.root)).not.toContain('Write the amount first.');
    await click(renderer, 'Another day');
    await type(renderer, 'price-sales-day', '2099-03-10');
    expect(text(renderer.root)).toMatch(/Starts on ?: March 10, 2099/);
  });

  it('shows no command line on screen for a waiting switch', async () => {
    const renderer = await render({ name: 'client', slug: 'sample-developer-a' });
    const page = text(renderer.root);
    expect(page).toContain('reaches the company with the owner');
    expect(page).not.toMatch(/node scripts|hq-sync|--slug/);
  });

  it('keeps an unanswered ticket neutral for four hours, then marks it late', async () => {
    const { unansweredTone } = await import('../app/src/pages/hq/TicketsPage');
    const now = Date.parse('2026-11-13T12:00:00Z');
    expect(unansweredTone('2026-11-13T10:00:00Z', now)).toBe('neutral');
    expect(unansweredTone('2026-11-13T07:00:00Z', now)).toBe('danger');
  });

  it('titles a missing client with the page heading', async () => {
    const renderer = await render({ name: 'client', slug: 'no-such-client' });
    expect(renderer.root.findAllByType('h1').map((node) => text(node).trim())).toContain('This client was not found');
  });
});

describe('HQ live review', () => {
  it('names fleet actions and the system actor in the change log, never raw codes', async () => {
    const fake = createFakeHqSource();
    const rows = [
      { id: 3, at: '2026-11-15T13:30:00Z', actor: 'service:owner-connector', actorEmail: null, action: 'operator_added', slug: null, detail: {} },
      { id: 2, at: '2026-11-13T15:42:00Z', actor: 'service_role', actorEmail: null, action: 'company_upsert', slug: 'test', clientNameEn: 'Sample Developer', detail: {} },
      { id: 1, at: '2026-11-13T15:41:00Z', actor: 'service_role', actorEmail: null, action: 'something_new', slug: null, detail: {} },
    ];
    const source: HqSource = { rpc: (name, args) => name === 'hq_audit_log' ? Promise.resolve({ data: rows, error: null }) : fake.rpc(name, args) };
    const renderer = await render({ name: 'audit' }, { source });
    const page = text(renderer.root);
    expect(page).toContain('HQ operator added');
    expect(page).toContain('Company added or updated in the registry');
    expect(page).toContain('Other change');
    expect(page).toContain('by System');
    expect(page).toContain('by owner-connector');
    expect(page).not.toMatch(/operator_added|company_upsert|something_new|service_role/);
  });
});

describe('HQ prices', () => {
  it('starts with every price not set', async () => {
    const renderer = await render({ name: 'prices' });
    const page = text(renderer.root);
    expect(page).toContain('Every price is empty until you set it');
    expect(page).not.toMatch(/SAR\s?\d/);
    expect(page.split('Not set').length - 1).toBeGreaterThanOrEqual(30);
  });

  it('refuses malformed amounts, reads Arabic-keyboard digits, and saves a price from today', async () => {
    const renderer = await render({ name: 'prices' });
    await click(renderer, 'Set a price');
    expect(buttons(renderer, 'Save the price')[0]!.props.disabled).toBe(true);
    expect(buttons(renderer, 'Remove the price from that day')).toHaveLength(0);
    await type(renderer, 'price-sales-amount', '12abc');
    await submit(renderer, 'Save the price');
    expect(text(renderer.root)).toContain('Write the amount with Western digits');
    await type(renderer, 'price-sales-amount', '٤٥٬٠٠٠');
    await submit(renderer, 'Save the price');
    const page = text(renderer.root);
    expect(page).toContain('Price saved.');
    expect(page).toMatch(/SAR\s?45,000/);
  });

  it('records a future price as coming, and an empty amount as removing the price', async () => {
    const renderer = await render({ name: 'prices' });
    await click(renderer, 'Set a price');
    await type(renderer, 'price-sales-amount', '9000');
    const nextMonth = renderer.root.findAllByType('button').find((node) => text(node).trim().startsWith('First of next month'))!;
    await act(async () => { nextMonth.props.onClick(); await flush(); });
    await submit(renderer, 'Save the price');
    expect(text(renderer.root)).toContain('Coming');
    await click(renderer, 'Set a price');
    await type(renderer, 'price-sales-amount', '');
    expect(buttons(renderer, 'Remove the price from that day')).toHaveLength(1);
  });

  it('marks wallet items once with a short chip, explains them once, and keeps them monthly only', async () => {
    const renderer = await render({ name: 'prices' });
    const page = text(renderer.root);
    expect(page).toContain('Storage pack 50 GB');
    expect(page).toContain('Point-in-time recovery');
    expect(page.split('Charged monthly from the wallet').length - 1).toBe(5);
    expect(page.split('have a monthly price only').length - 1).toBe(1);
    expect(page).toContain('Every other price is a contract price: it is not charged by the wallet. Plans are invoiced on the contract, not from the wallet.');
    expect(page).not.toContain('Contract price, not charged');
    const storage = rowOf(renderer, 'Storage pack 50 GB');
    expect(text(storage)).toContain('Not set in HQ — each company keeps its own wallet price');
    expect(text(storage)).not.toContain('Per year');
    expect(text(storage)).not.toContain('One time');
    const chip = storage.findAll((node) => node.type === 'span' && typeof node.props.className === 'string' && node.props.className.includes('rounded-full')
      && text(node).includes('Charged monthly from the wallet'))[0]!;
    expect(chip.props.className).toContain('whitespace-nowrap');
    expect(chip.props.style.background ?? chip.props.style.backgroundColor).not.toMatch(/#E2ECDF/i);
    const icon = chip.findAll((node) => node.props['aria-hidden'] === 'true' && typeof node.props.className === 'string' && node.props.className.includes('text-brand-copper'));
    expect(icon.length).toBeGreaterThan(0);
    const sales = rowOf(renderer, 'Sales');
    expect(text(sales)).toContain('Per year');
    expect(text(sales)).not.toContain('Charged monthly');
    const arabic = await render({ name: 'prices' }, { language: 'ar' });
    const arabicPage = text(arabic.root);
    expect(arabicPage).toContain('يُخصم شهرياً من المحفظة');
    expect(arabicPage).toContain('لم يُحدد في المقر — تحتفظ كل شركة بسعر محفظتها');
    expect(arabicPage).toContain('تُفوتر الباقات بموجب العقد');
    expect(arabicPage).toContain('باقة تخزين 50 جيجابايت');
    expect(arabicPage).not.toMatch(/[٠-٩]/);
  });

  it('offers a wallet item only a monthly price from the 1st of the next six months, then six more, with no remove', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'prices' }, { source });
    const edit = rowOf(renderer, 'Storage pack 50 GB').findAllByType('button').find((node) => text(node).trim() === 'Set a price')!;
    await act(async () => { edit.props.onClick(); await flush(); });
    const form = () => rowOf(renderer, 'Storage pack 50 GB').findAllByType('form')[0]!;
    const months = nextMonthStarts(12);
    const choiceButtons = () => form().findAllByType('button').filter((node) => node.props['aria-pressed'] !== undefined);
    expect(choiceButtons().map((node) => text(node).trim())).toEqual([...months.slice(0, 6).map((day) => formatDay(day, 'en')), 'Another month']);
    expect(choiceButtons()[0]!.props['aria-pressed']).toBe(true);
    await act(async () => { choiceButtons().at(-1)!.props.onClick(); await flush(); });
    const choices = choiceButtons();
    expect(choices.map((node) => text(node).trim())).toEqual(months.map((day) => formatDay(day, 'en')));
    expect(choices[0]!.props['aria-pressed']).toBe(true);
    expect(text(form())).toContain('Charged from each client’s wallet from the 1st of the month you choose.');
    expect(text(form())).not.toMatch(/Per year|One time|Today|Another day/);
    expect(form().findAll((node) => node.type === 'input' && node.props.id === 'price-storage_pack_50-day')).toHaveLength(0);
    expect(buttons(renderer, 'Save the price')[0]!.props.disabled).toBe(true);
    expect(buttons(renderer, 'Remove the price from that day')).toHaveLength(0);
    await act(async () => { choices[2]!.props.onClick(); await flush(); });
    await type(renderer, 'price-storage_pack_50-amount', '45');
    await submit(renderer, 'from the 1st of the month you choose');
    const catalogue = await source.rpc('hq_catalogue', {});
    const storage = (catalogue.data as { item: string; upcoming: { period: string; amountSar: number; from: string }[] }[]).find((item) => item.item === 'storage_pack_50')!;
    expect(storage.upcoming).toEqual([{ period: 'month', amountSar: 45, from: months[2] }]);
    await click(renderer, 'Set a price', 0);
    await type(renderer, 'price-sales-amount', '');
    expect(buttons(renderer, 'Save the price').length).toBeGreaterThan(0);
  });

  it('refuses in fake HQ what the database refuses for wallet prices, and logs the price before the change', async () => {
    const source = createFakeHqSource();
    const months = nextMonthStarts(2);
    expect((await source.rpc('hq_price_set', { p_item: 'pitr', p_period: 'year', p_amount_sar: 1, p_from: months[0] })).error?.message).toBe('wallet_price_monthly_only');
    expect((await source.rpc('hq_price_set', { p_item: 'pitr', p_period: 'month', p_amount_sar: 1, p_from: '2099-01-15' })).error?.message).toBe('wallet_price_starts_on_first');
    expect((await source.rpc('hq_price_set', { p_item: 'pitr', p_period: 'month', p_amount_sar: null, p_from: months[0] })).error?.message).toBe('wallet_price_required');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
    await source.rpc('hq_price_set', { p_item: 'sales', p_period: 'year', p_amount_sar: 100, p_from: today });
    await source.rpc('hq_price_set', { p_item: 'sales', p_period: 'year', p_amount_sar: 200, p_from: today });
    const log = (await source.rpc('hq_audit_log', {})).data as { action: string; detail: { before: number | null; after: number } }[];
    expect(log[0]!.detail).toMatchObject({ before: 100, after: 200 });
    expect(log[1]!.detail).toMatchObject({ before: null, after: 100 });
  });

  it('leaves the year out of a day in the current Riyadh year, and says contract prices start on the chosen day', async () => {
    const now = new Date('2026-11-15T09:00:00Z');
    expect(formatDay('2026-12-01', 'en', now)).toBe('December 1');
    expect(formatDay('2027-01-01', 'en', now)).toBe('January 1, 2027');
    expect(formatDay('2026-12-01', 'ar', now)).not.toContain('2026');
    expect(formatDay('2027-01-01', 'ar', now)).toContain('2027');
    const renderer = await render({ name: 'prices' });
    expect(text(renderer.root)).toContain('Contract prices start on the day you choose.');
  });

  it('names a price push in the change log', async () => {
    const fake = createFakeHqSource();
    const source: HqSource = { rpc: async (name, args) => name === 'hq_audit_log'
      ? { data: [{ id: 9, at: '2026-11-15T10:00:00Z', actor: 'service:owner', actorEmail: null, action: 'hq_wallet_prices_pushed', slug: 'sample-developer-a',
        clientNameAr: 'شركة نموذجية أ', clientNameEn: 'Sample Developer A', detail: { written: 3, kept: 1, replaced: 2, items: [] } }], error: null }
      : fake.rpc(name, args) };
    const renderer = await render({ name: 'audit' }, { source });
    const page = text(renderer.root);
    expect(page).toContain('Prices sent to a company');
    expect(page).toContain('Written: 3 · Kept the company’s own price: 1 · Replaced the company’s own price: 2');
    expect(page).not.toContain('hq_wallet_prices_pushed');
  });

  it('reads Arabic-keyboard digits in both code boxes', async () => {
    const app = readFileSync(fileURLToPath(new URL('../app/src/App.tsx', import.meta.url)), 'utf8');
    expect(app).toContain('setToken(toLatinDigits(event.target.value).replace(/\\D/g, ""))');
    let level = 'aal1';
    const source: HqSource = { rpc: (name, args) => name === 'hq_me'
      ? Promise.resolve({ data: { operator: true, aal: level, secondFactorRequired: true, keys: ALL_KEYS, email: null }, error: null })
      : createFakeHqSource().rpc(name, args) };
    const verify = vi.fn(async () => { level = 'aal2'; });
    const renderer = await render({ name: 'clients' }, { source, fakeMode: false, secondFactor: { factors: async () => [{ id: 'f1' }], enroll: vi.fn(), verify } });
    await type(renderer, 'hq-totp', '١٢٣٤٥٦');
    await submit(renderer, 'Confirm the code');
    expect(verify).toHaveBeenCalledWith('f1', '123456');
  });

  it('gives the client column of the clients table a minimum width, and short chip words with the long ones as a tooltip', async () => {
    const renderer = await render({ name: 'clients' });
    const cell = renderer.root.findAllByType('td')[0]!;
    expect(cell.props.className).toMatch(/min-w-\[\d+px\]/);
    const table = renderer.root.findByType('table');
    const waiting = table.findAll((node) => node.type === 'span' && node.props.title === 'waiting to reach the company');
    expect(waiting).toHaveLength(1);
    expect(text(waiting[0]!).trim()).toMatch(/1\s+waiting$/);
    expect(text(table)).not.toContain('waiting to reach the company');
    expect(text(renderer.root)).toContain('waiting to reach the company');
    const arabic = await render({ name: 'clients' }, { language: 'ar' });
    expect(arabic.root.findByType('table').findAll((node) => node.type === 'span' && node.props.title === 'بانتظار الوصول إلى الشركة')).toHaveLength(1);
  });

  it('keeps wallet-only products off the client switches', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'client', slug: 'sample-developer-a' }, { source });
    const page = text(renderer.root);
    expect(page).toContain('Official WhatsApp line');
    expect(page).not.toContain('Storage pack 50 GB');
    expect(page).not.toContain('Point-in-time recovery');
    const refused = await source.rpc('hq_switch_set', { p_slug: 'sample-developer-a', p_item: 'pitr', p_enabled: true, p_reason: 'Client asked' });
    expect(refused.error?.message).toBe('item_not_switchable');
  });

  it('hides price changes without the permission', async () => {
    const renderer = await render({ name: 'prices' }, { source: createFakeHqSource({ keys: ['hq.prices.view'] }) });
    expect(buttons(renderer, 'Set a price')).toHaveLength(0);
  });
});

describe('HQ tickets', () => {
  it('lists open tickets most urgent first and filters closed ones', async () => {
    const renderer = await render({ name: 'tickets' });
    const page = text(renderer.root);
    expect(page.indexOf('لوحة المبيعات')).toBeLessThan(page.indexOf('طلب إعادة تفعيل'));
    await click(renderer, 'Closed');
    expect(text(renderer.root)).toContain('No tickets here');
  });

  it('adds an internal note without changing the status, closes at once and can undo', async () => {
    const renderer = await render({ name: 'ticket', id: '00000000-0000-4000-8000-0000000000a1' });
    await click(renderer, 'Internal note (the client never sees it)');
    await type(renderer, 'ticket-reply', 'Checking the import job.');
    await submit(renderer, 'Add to the ticket');
    let page = text(renderer.root);
    expect(page).toContain('Added to the ticket.');
    expect(page).toContain('Internal note');
    expect(page).toContain('Checking the import job.');
    await click(renderer, 'Close the ticket');
    page = text(renderer.root);
    expect(page).toContain('Ticket closed.');
    expect(page).toContain('This ticket is closed. Reopen it to add a message.');
    expect(page).not.toContain('Change the priority');
    await click(renderer, 'Undo');
    page = text(renderer.root);
    expect(page).not.toContain('This ticket is closed.');
    expect(buttons(renderer, 'Close the ticket')).toHaveLength(1);
  });

  it('records a reply to the client as waiting for the client', async () => {
    const renderer = await render({ name: 'ticket', id: '00000000-0000-4000-8000-0000000000a1' });
    await type(renderer, 'ticket-reply', 'We are looking at it now.');
    await submit(renderer, 'Add to the ticket');
    expect(text(renderer.root)).toContain('Waiting for the client');
  });
});

describe('HQ change log and frame', () => {
  it('shows changes newest first in words', async () => {
    const renderer = await render({ name: 'audit' });
    expect(text(renderer.root)).toContain('Switch changed');
    expect(text(renderer.root)).toContain('AI client summary: Not chosen → On');
    expect(text(renderer.root)).toContain('Sample Developer A');
    expect(text(renderer.root)).not.toContain('ai_summary');
  });

  it('embeds the fleet view without a second header or banner', async () => {
    const renderer = await render({ name: 'fleet' });
    const page = text(renderer.root);
    expect(page).toContain('Fleet');
    expect(page).not.toContain('Sample data — the control project is not connected');
    expect(document.title).toBe('(2) Wassel HQ');
  });

  it('parses and builds hash routes, and reads amounts', () => {
    expect(parseRoute('#/clients/sample-a')).toEqual({ name: 'client', slug: 'sample-a' });
    expect(parseRoute('#/tickets/abc')).toEqual({ name: 'ticket', id: 'abc' });
    expect(parseRoute('#/unknown')).toEqual({ name: 'clients' });
    expect(routeHref({ name: 'client', slug: 'a b' })).toBe('#/clients/a%20b');
    expect(parseAmount('1,500.50')).toBe(1500.5);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('1.234')).toBeUndefined();
    expect(parseAmount('-5')).toBeUndefined();
    expect(parseAmount('١٢٠٠٠')).toBe(12000);
    expect(parseAmount('١٢٫٥')).toBe(12.5);
  });
});

describe('HQ sign-in levels', () => {
  const meSource = (me: Record<string, unknown>): HqSource => {
    const fake = createFakeHqSource();
    return { rpc: (name, args) => name === 'hq_me' ? Promise.resolve({ data: { keys: ALL_KEYS, email: null, ...me }, error: null }) : fake.rpc(name, args) };
  };

  it('asks for the authenticator code before HQ when the session is not at the second level', async () => {
    let level = 'aal1';
    const source: HqSource = { rpc: (name, args) => name === 'hq_me'
      ? Promise.resolve({ data: { operator: true, aal: level, secondFactorRequired: true, keys: ALL_KEYS, email: null }, error: null })
      : createFakeHqSource().rpc(name, args) };
    const verify = vi.fn(async () => { level = 'aal2'; });
    const renderer = await render({ name: 'clients' }, { source, fakeMode: false, secondFactor: { factors: async () => [{ id: 'f1' }], enroll: vi.fn(), verify } });
    expect(text(renderer.root)).toContain('Confirm with your authenticator app');
    await type(renderer, 'hq-totp', '123456');
    await submit(renderer, 'Confirm the code');
    expect(verify).toHaveBeenCalledWith('f1', '123456');
    expect(text(renderer.root)).toContain('Sample Developer A');
  });

  it('explains when the authenticator app is switched off for the project', async () => {
    const renderer = await render({ name: 'clients' }, {
      source: meSource({ operator: true, aal: 'aal1', secondFactorRequired: true }), fakeMode: false,
      secondFactor: { factors: async () => [], enroll: async () => { throw new Error('mfa disabled'); }, verify: vi.fn() },
    });
    await click(renderer, 'Set up the authenticator app');
    expect(text(renderer.root)).toContain('The authenticator app is not switched on for Wassel HQ yet');
  });

  it('turns away a signed-in account that is not an operator', async () => {
    const renderer = await render({ name: 'clients' }, { source: meSource({ operator: false, aal: 'aal2', secondFactorRequired: true, keys: [] }), fakeMode: false });
    expect(text(renderer.root)).toContain('This account is not a Wassel HQ operator');
  });
});
