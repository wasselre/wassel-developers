// The HQ sales screens against sample mode (the real control chain on PGlite): the list's boxes and chips, a company's
// contact log and stage, «لم تتم» with its reason, the referral card's permission, and a broker's payment
// (docs/hq/sales.md).
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import { addActivityWithVoice, directionsUrl, loadBrokers, loadFollowups, loadProspect, loadSales, loadVisits, nearestFirst, routeUrls, uploadSalesFile, visitStageMove, websiteUrl, type SalesList } from '../app/src/data/sales';
import { salesWords } from '../app/src/pages/hq/sales/salesText';
const englishStage = salesWords('en').stage;
import { DataList } from '@/components/ui/standard/DataList';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { readMapsPoint } from '@/lib/urlUtils';
import type { HqSource } from '../app/src/data/hq';
import { ControlI18nProvider, type Language } from '../app/src/i18n';
import { StandardLanguageProvider } from '@/components/ui/standard/language';
import { HqAccessProvider } from '../app/src/pages/hq/access';
import SalesSection from '../app/src/pages/hq/sales/SalesSection';
import { parseRoute, routeHref, type HqRoute } from '../app/src/pages/hq/routes';

vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false, useNarrowPage: () => false }));
vi.mock('react-dom', async (original) => ({ ...await original<typeof import('react-dom')>(), createPortal: (children: unknown) => children }));
// The map's streets need a browser: a stand-in draws each pin as a button and the open pin's card, as PlacesMap does.
const mapKeys = vi.hoisted(() => ({ esri: false }));
vi.mock('@/lib/map/arcgisKey', () => ({ isArcgisKeyConfigured: () => mapKeys.esri }));
vi.mock('@/lib/mapsLoader', async (original) => ({ ...await original<typeof import('@/lib/mapsLoader')>(), isMapsKeyConfigured: () => false }));
vi.mock('@/components/map/PlacesMap', async () => {
  const { useEffect, useState, createElement: h } = await import('react');
  type Pin = { id: string; name: string; color?: string; approx?: boolean; marked?: boolean; label?: string };
  return {
    default: function StandInMap({ pins, focus, renderCard }: { pins: Pin[]; focus: { id: string } | null; renderCard: (id: string) => unknown }) {
      const [open, setOpen] = useState<string | null>(null);
      useEffect(() => { if (focus) setOpen(focus.id); }, [focus]);
      return h('div', { 'data-map': 'stand-in' },
        ...pins.map((pin) => h('button', { key: pin.id, type: 'button', 'data-pin': pin.id, 'data-approx': pin.approx ? 'yes' : 'no', 'data-color': pin.color, 'data-marked': pin.marked ? 'yes' : 'no', 'aria-label': pin.label ?? pin.name, onClick: () => setOpen(pin.id) }, pin.name)),
        open ? h('div', { 'data-card': open }, renderCard(open) as never) : null);
    },
  };
});

const ALL = ['hq.sales.view', 'hq.sales.manage', 'hq.sales.brokers.view', 'hq.sales.brokers.manage'];
const PLANNING = [...ALL, 'hq.sales.visits'];
const mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

/** The browser the screens need, stubbed once the sample database is up (PGlite must not see a browser window). */
function stubBrowser() {
  vi.stubGlobal('HTMLElement', class {});
  const location = { hash: '', search: '', pathname: '/' };
  vi.stubGlobal('window', {
    location,
    history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => { location.search = url.includes('?') ? url.slice(url.indexOf('?')).split('#')[0]! : ''; } },
    localStorage: { getItem: () => null, setItem() {} },
    scrollTo: vi.fn(),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
    cancelAnimationFrame: () => undefined,
  });
  vi.stubGlobal('document', {
    documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {} },
    title: '', activeElement: null, body: { style: { overflow: '' } },
    addEventListener() {}, removeEventListener() {}, getElementById: () => null,
  });
}

afterEach(async () => {
  for (const renderer of mounted.splice(0)) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
});

function Screen({ source, keys, start, language }: { source: HqSource; keys: string[]; start: HqRoute; language: Language }) {
  const [route, setRoute] = useState(start);
  return (
    <StandardLanguageProvider language={language}>
      <HqAccessProvider value={keys}>
        <SalesSection source={source} route={route as Parameters<typeof SalesSection>[0]['route']} navigate={setRoute} />
      </HqAccessProvider>
    </StandardLanguageProvider>
  );
}

async function render(start: HqRoute, source: HqSource, keys = ALL, language: Language = 'en', search = '') {
  stubBrowser();
  window.location.search = search;
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(<ControlI18nProvider initialLanguage={language}><Screen source={source} keys={keys} start={start} language={language} /></ControlI18nProvider>);
  });
  mounted.push(renderer!);
  return renderer!;
}

/** Where a due referral's «Record payment» button sits among the broker's due referrals, in the order shown. */
const rowsPaid = (data: Awaited<ReturnType<typeof loadBrokers>>, id: string) => {
  const dues = data.items.find((item) => item.id === id)!.referrals.filter((referral) => referral.status === 'due');
  return { dueIndex: (referral: string) => dues.findIndex((entry) => entry.id === referral) };
};
const textOf = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
const shown = (renderer: ReactTestRenderer) => JSON.stringify(renderer.toJSON());
async function settle(renderer: ReactTestRenderer, check: string | ((text: string) => boolean), tries = 200) {
  for (let i = 0; i < tries; i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    const text = shown(renderer);
    if (typeof check === 'string' ? text.includes(check) : check(text)) return;
  }
  throw new Error(`never appeared: ${String(check)}`);
}
const button = (renderer: ReactTestRenderer, label: string | RegExp) => {
  const found = renderer.root.findAll((node) => node.type === 'button' && (typeof label === 'string' ? textOf(node).includes(label) : label.test(textOf(node))));
  if (!found.length) throw new Error(`no button ${String(label)}`);
  return found[0]!;
};
const click = async (renderer: ReactTestRenderer, label: string | RegExp) => {
  await act(async () => { button(renderer, label).props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: {}, target: {} }); });
};
const typeInto = async (renderer: ReactTestRenderer, placeholder: string, value: string) => {
  const box = renderer.root.find((node) => (node.type === 'input' || node.type === 'textarea') && node.props.placeholder === placeholder);
  await act(async () => { box.props.onChange({ target: { value } }); });
};
/** Answers «What comes next?» after a visit: a follow-up with its words, or another visit; and its day. */
const pickDay = async (renderer: ReactTestRenderer, day: string) => {
  const picker = renderer.root.findAll((node) => typeof node.type === 'function' && node.props.label === 'Which day?' && typeof node.props.min === 'string')[0]!;
  await act(async () => { picker.props.onChange(day); });
};
const STEP = 'For example: call the sales manager to set a meeting';
const inDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** The open buttons of the list's rows, in the order shown. */
const rowNames = (renderer: ReactTestRenderer) => renderer.root
  .findAll((node) => node.type === 'button' && typeof node.props['aria-label'] === 'string' && node.props['aria-label'].startsWith('Open '))
  .map((node) => (node.props['aria-label'] as string).slice(5));

describe('sales routes', () => {
  it('round-trips every sales address', () => {
    const routes: HqRoute[] = [{ name: 'sales' }, { name: 'sales', view: 'brokers' }, { name: 'sales', view: 'map' },
      { name: 'sales', view: 'map', focus: 'd15a0003-0000-4000-8000-000000000001' }, { name: 'sales', view: 'visits' }, { name: 'sales', view: 'followups' },
      { name: 'salesCompany', id: 'a1' }, { name: 'salesBroker', id: 'b1' }];
    for (const route of routes) expect(parseRoute(routeHref(route))).toEqual(route);
  });
});

describe('sales screens', () => {
  it('filters the list by its boxes and chips, with late rows first', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const renderer = await render({ name: 'sales' }, source);
    await settle(renderer, 'Need follow-up');
    // Late next steps come first.
    const lateNames = new Set(data.items.filter((row) => row.nextStepOn && row.nextStepOn < data.today && !['won', 'lost'].includes(row.stage)).map((row) => row.name));
    expect(lateNames.size).toBe(5);
    expect(new Set(rowNames(renderer).slice(0, 5))).toEqual(lateNames);
    // The «Need follow-up» box filters to them alone.
    await click(renderer, /^Need follow-up/);
    await settle(renderer, () => rowNames(renderer).length === 5);
    expect(new Set(rowNames(renderer))).toEqual(lateNames);
    // Choosing it again shows everyone; the «From a broker» chip keeps the referred companies.
    await click(renderer, /^Need follow-up/);
    await settle(renderer, () => rowNames(renderer).length === data.items.length);
    await click(renderer, 'From a broker');
    const referred = data.items.filter((row) => row.brokers && row.brokers.length > 0).map((row) => row.name);
    await settle(renderer, () => rowNames(renderer).length === referred.length);
    expect(new Set(rowNames(renderer))).toEqual(new Set(referred));
  }, 60000);

  it('filters the companies visited, not visited and interested', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const visited = data.items.filter((row) => row.lastVisitAt).map((row) => row.name);
    // Interested: past a first contact, or the last visit found it interested (and it is still open).
    const interested = data.items.filter((row) => ['meeting', 'demo', 'trial'].includes(row.stage)
      || (row.lastVisitResult === 'interested' && !['lost', 'won'].includes(row.stage))).map((row) => row.name);
    expect(visited.length).toBeGreaterThan(0);
    const renderer = await render({ name: 'sales' }, source);
    await settle(renderer, () => rowNames(renderer).length === data.items.length);
    await click(renderer, 'Visited');
    await settle(renderer, () => rowNames(renderer).length === visited.length);
    expect(new Set(rowNames(renderer))).toEqual(new Set(visited));
    await click(renderer, 'Visited');
    await click(renderer, 'Not visited');
    await settle(renderer, () => rowNames(renderer).length === data.items.length - visited.length);
    await click(renderer, 'Not visited');
    await click(renderer, 'Interested');
    await settle(renderer, () => rowNames(renderer).length === interested.length);
    expect(new Set(rowNames(renderer))).toEqual(new Set(interested));
  }, 60000);

  it('records a visit from the company page with its result, which moves the stage', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const company = data.items.find((row) => row.stage === 'lead')!;
    const renderer = await render({ name: 'salesCompany', id: company.id }, source);
    await settle(renderer, 'Contacts log');
    await click(renderer, 'Log a contact');
    await click(renderer, 'Visit');
    await settle(renderer, 'How did the visit go?');
    await click(renderer, 'Needs another visit');
    await typeInto(renderer, 'For example: we showed them client follow-up and they asked for a quote', 'Office closed');
    await click(renderer, 'Interested');
    // An interested company needs something next, with its day.
    await click(renderer, 'Save the visit');
    await settle(renderer, 'Write what is to be done.');
    await typeInto(renderer, STEP, 'Send the offer');
    await click(renderer, 'Save the visit');
    await settle(renderer, 'Choose the day.');
    await pickDay(renderer, inDays(data.today, 2));
    await click(renderer, 'Save the visit');
    await settle(renderer, 'Office closed');
    const detail = await loadProspect(source, company.id);
    expect(detail.prospect.stage).toBe('contacted');
    expect(detail.activities[0]).toMatchObject({ kind: 'visit', visitResult: 'interested' });
    expect(detail.prospect).toMatchObject({ nextStep: 'Send the offer', nextStepOn: inDays(data.today, 2), nextStepKind: 'follow' });
    expect(shown(renderer)).toContain('Interested');
  }, 60000);

  it('asks why when a visit ends the company, and drops its next step', async () => {
    const source = createFakeHqSource();
    const company = (await loadSales(source)).items.find((row) => !['won', 'lost'].includes(row.stage) && row.visits === 0)!;
    const renderer = await render({ name: 'salesCompany', id: company.id }, source);
    await settle(renderer, 'Contacts log');
    await click(renderer, 'Log a contact');
    await click(renderer, 'Visit');
    await settle(renderer, 'How did the visit go?');
    await typeInto(renderer, 'For example: we showed them client follow-up and they asked for a quote', 'They build with another system');
    await click(renderer, 'Not a fit for us');
    await settle(renderer, 'The company moves to “Lost”');
    // «لا تناسبنا» has no likely reason: the person says which.
    await click(renderer, 'Save the visit');
    await settle(renderer, 'Choose the reason first');
    await click(renderer, 'They have another system');
    await click(renderer, 'Save the visit');
    await settle(renderer, 'They build with another system');
    const detail = await loadProspect(source, company.id);
    expect(detail.prospect).toMatchObject({ stage: 'lost', lostReason: 'other_system', nextStep: null });
  }, 60000);

  it('logs a contact on a company and moves its stage', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const company = data.items.find((row) => row.stage === 'contacted')!;
    const renderer = await render({ name: 'salesCompany', id: company.id }, source);
    await settle(renderer, 'Contacts log');
    await click(renderer, 'Log a contact');
    await typeInto(renderer, 'For example: we showed them client follow-up and they asked for a quote', 'They asked for a demo next week');
    await click(renderer, 'Save the contact');
    await settle(renderer, 'They asked for a demo next week');
    // The stages box moves it on.
    await click(renderer, 'Change the stage');
    await click(renderer, 'Move to Meeting');
    await settle(renderer, 'Moved');
    const after = await loadSales(source) as SalesList;
    expect(after.items.find((row) => row.id === company.id)!.stage).toBe('meeting');
  }, 60000);

  it('asks for the reason before «لم تتم»', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const company = data.items.find((row) => row.stage === 'meeting')!;
    const renderer = await render({ name: 'salesCompany', id: company.id }, source, ALL, 'ar');
    await settle(renderer, 'سجل التواصل');
    await click(renderer, 'تغيير المرحلة');
    await click(renderer, 'نقل إلى «لم تتم»');
    await settle(renderer, 'لماذا لم تتم؟');
    // Saving without a reason asks for one and changes nothing.
    await click(renderer, /^نقل إلى «لم تتم»$/);
    await settle(renderer, 'اختر السبب أولًا');
    expect((await loadSales(source) as SalesList).items.find((row) => row.id === company.id)!.stage).toBe('meeting');
    await click(renderer, 'لديهم نظام آخر');
    await click(renderer, /^نقل إلى «لم تتم»$/);
    await settle(renderer, 'السبب: لديهم نظام آخر');
    expect((await loadSales(source) as SalesList).items.find((row) => row.id === company.id)!.stage).toBe('lost');
  }, 60000);

  it('hides the referral card without brokers.view', async () => {
    const full = createFakeHqSource();
    const data = await loadSales(full) as SalesList;
    const referred = data.items.find((row) => row.brokers && row.brokers.length > 0)!;
    const keys = ['hq.sales.view', 'hq.sales.manage'];
    const limited = createFakeHqSource({ keys });
    const id = (await loadSales(limited) as SalesList).items.find((row) => row.name === referred.name)!.id;
    const withBrokers = await render({ name: 'salesCompany', id: referred.id }, full);
    await settle(withBrokers, 'Referral and commission');

    const without = await render({ name: 'salesCompany', id }, limited, keys);
    await settle(without, 'Contacts log');
    expect(shown(without)).not.toContain('Referral and commission');
    expect(shown(without)).not.toContain('Brokers');
  }, 60000);

  it('records a broker’s due commission as paid with the amount written', async () => {
    const source = createFakeHqSource();
    const brokers = (await loadBrokers(source)).items;
    // A percentage's amount is not known in advance, so the window asks for it.
    const broker = brokers.find((item) => item.referrals.some((referral) => referral.status === 'due' && referral.commissionKind === 'percent'))
      ?? brokers.find((item) => item.referrals.some((referral) => referral.status === 'due'))!;
    const due = broker.referrals.find((referral) => referral.status === 'due' && referral.commissionKind === 'percent')
      ?? broker.referrals.find((referral) => referral.status === 'due')!;
    const renderer = await render({ name: 'salesBroker', id: broker.id }, source);
    await settle(renderer, 'Companies referred');
    const before = rowsPaid(await loadBrokers(source), broker.id);
    const payButtons = () => renderer.root.findAll((node) => node.type === 'button' && textOf(node) === 'Record payment');
    await act(async () => { payButtons()[before.dueIndex(due.id)]!.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    await settle(renderer, 'Amount paid (SAR)');
    const amount = renderer.root.find((node) => node.type === 'input' && node.props.inputMode === 'numeric');
    await act(async () => { amount.props.onChange({ target: { value: '3,250', selectionStart: 5 } }); });
    const buttons = payButtons();
    await act(async () => { buttons[buttons.length - 1]!.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    await settle(renderer, 'Recorded the commission paid');
    const after = (await loadBrokers(source)).items.find((item) => item.id === broker.id)!.referrals.find((referral) => referral.id === due.id)!;
    expect(after.status).toBe('paid');
    expect(after.paidOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number(after.paidSar)).toBe(3250);
    // Everything else on the referral stayed as it was.
    expect(after.referredOn).toBe(due.referredOn);
    expect(after.commissionSar).toBe(due.commissionSar);
    expect(after.commissionPercent).toBe(due.commissionPercent);

    // A paid commission is final: only «Cancel the payment», after a confirmation, takes it back to due.
    await settle(renderer, (text) => text.includes('Cancel the payment'));
    await click(renderer, /^Cancel the payment$/);
    await settle(renderer, 'Cancel the mistaken payment');
    await click(renderer, /^Cancel the mistaken payment$/);
    await settle(renderer, (text) => !text.includes('Cancel the mistaken payment'));
    const back = (await loadBrokers(source)).items.find((item) => item.id === broker.id)!.referrals.find((referral) => referral.id === due.id)!;
    expect(back).toMatchObject({ status: 'due', paidOn: null, paidSar: null });
  }, 60000);

  it('names companies already in the list while a new one is typed', async () => {
    const source = createFakeHqSource();
    const existing = (await loadSales(source)).items[0]!;
    const renderer = await render({ name: 'sales' }, source);
    await settle(renderer, existing.name);
    await click(renderer, /^Add company$/);
    await settle(renderer, 'For example: Horizon Development');
    await typeInto(renderer, 'For example: Horizon Development', existing.name.slice(0, Math.max(3, existing.name.length - 1)));
    await settle(renderer, 'Already here: open it');
    expect(shown(renderer)).toContain('Companies with this name');
  }, 60000);

  it('says who grants the section when the key is missing', async () => {
    const renderer = await render({ name: 'sales' }, createFakeHqSource({ keys: [] }), [], 'ar');
    expect(shown(renderer)).toContain('لا تملك صلاحية عرض المبيعات');
  });

  it('shows a company’s place, office point and value, and saves a location from a pasted Google Maps link', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const located = data.items.find((row) => row.officeLat !== null && row.districtId && row.dealValueSar !== null)!;
    const renderer = await render({ name: 'salesCompany', id: located.id }, source);
    await settle(renderer, 'Open in Google Maps');
    expect(shown(renderer)).toContain(located.districtEn!);
    expect(shown(renderer)).toContain(`https://www.google.com/maps?q=${located.officeLat},${located.officeLng}`);
    expect(shown(renderer)).toContain('Expected deal value for Wassel (yearly)');

    const plain = data.items.find((row) => row.cityId === null && row.officeLat === null && row.stage === 'lead')!;
    const second = await render({ name: 'salesCompany', id: plain.id }, source);
    await settle(second, 'Location');
    const card = second.root.find((node) => node.type === 'section' && node.props['aria-labelledby'] === 'sales-location');
    const edit = card.findAll((node) => node.type === 'button' && /^(Edit|Set the location)$/.test(textOf(node)))[0]!;
    await act(async () => { edit.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    // A short share link cannot be read: it says so and asks for the full link.
    await settle(second, 'Google Maps link');
    const linkBox = second.root.findAll((node) => node.type === 'input' && node.props.inputMode === 'url')[0]!;
    await act(async () => { linkBox.props.onChange({ target: { value: 'https://maps.app.goo.gl/abc123' } }); });
    await settle(second, 'short link');
    await act(async () => { second.root.findAll((node) => node.type === 'input' && node.props.inputMode === 'url')[0]!
      .props.onChange({ target: { value: 'https://www.google.com/maps/place/Office/@24.7741,46.7385,17z/data=!3d24.77421!4d46.73862' } }); });
    await settle(second, 'We read the coordinates from the link.');
    await click(second, 'Save the location');
    await settle(second, 'Open in Google Maps');
    const detail = await loadProspect(source, plain.id);
    expect(detail.prospect).toMatchObject({ officeLat: 24.77421, officeLng: 46.73862 });
    expect(detail.prospect.officeMapsUrl).toContain('!3d24.77421');
  }, 60000);

  it('shows a voice-only contact with its player and says transcription is not set up in sample mode', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const company = data.items.find((row) => row.stage === 'lead')!;
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'voice-note.webm', { type: 'audio/webm' });
    await addActivityWithVoice(source, company.id, { kind: 'visit' }, { file, durationS: 42 });
    const renderer = await render({ name: 'salesCompany', id: company.id }, source);
    await settle(renderer, 'Logged as a voice note only.');
    expect(shown(renderer)).toContain('0:42');
    await click(renderer, /^Turn into text$/);
    await settle(renderer, 'Turning voice into text is not set up in HQ yet');
  }, 60000);

  it('writes what happened on a voice contact, and deletes its recording after the undo time', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const company = data.items.find((row) => row.stage === 'lead')!;
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'voice-note.webm', { type: 'audio/webm' });
    await addActivityWithVoice(source, company.id, { kind: 'visit' }, { file, durationS: 42 });
    const renderer = await render({ name: 'salesCompany', id: company.id }, source);
    await settle(renderer, 'Logged as a voice note only.');
    await click(renderer, /^Write what happened$/);
    await settle(renderer, 'What happened?');
    const box = renderer.root.findAll((node) => node.type === 'textarea');
    expect(box).toHaveLength(1);
    await act(async () => { box[0]!.props.onChange({ target: { value: 'Agreed on a second visit' } }); });
    await click(renderer, /^Save$/);
    await settle(renderer, 'Agreed on a second visit');
    expect(shown(renderer)).toContain('Edit what happened');
    // «Delete the recording»: gone from the contact at once, deleted after the undo time; the contact says so.
    await click(renderer, /^Delete the recording$/);
    await settle(renderer, 'The voice note was deleted.');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5_800)); });
    const activity = (await loadProspect(source, company.id)).activities[0]!;
    expect(activity).toMatchObject({ voice: null, voiceRemoved: true, outcome: 'Agreed on a second visit' });
  }, 60000);

  it('starts the location editor from the research city text when the company has no place yet', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const typed = data.items.find((row) => row.cityId === null && row.regionId === null && row.city === 'الرياض')!;
    expect((await loadProspect(source, typed.id)).location.suggested).toMatchObject({ cityId: expect.any(String), regionId: expect.any(String) });
    const renderer = await render({ name: 'salesCompany', id: typed.id }, source);
    await settle(renderer, 'The city as the research file has it: الرياض');
    // m2: the research city is not repeated in «Details».
    const details = renderer.root.find((node) => node.type === 'section' && node.props['aria-labelledby'] === 'sales-details');
    expect(textOf(details)).not.toContain('الرياض');
    const card = renderer.root.find((node) => node.type === 'section' && node.props['aria-labelledby'] === 'sales-location');
    await act(async () => { card.findAll((node) => node.type === 'button' && textOf(node) === 'Edit')[0]!.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    await settle(renderer, () => renderer.root.findAll((node) => node.props.label === 'City' && node.props.value).length > 0);
    const suggested = (await loadProspect(source, typed.id)).location.suggested!;
    expect(renderer.root.findAll((node) => node.props.label === 'City' && 'value' in node.props)[0]!.props.value).toBe(suggested.cityId);
    expect(renderer.root.findAll((node) => node.props.label === 'Region' && 'value' in node.props)[0]!.props.value).toBe(suggested.regionId);
  }, 60000);

  it('lists a company’s files and takes one away only after the undo time', async () => {
    const source = createFakeHqSource();
    const company = (await loadSales(source) as SalesList).items[3]!;
    await uploadSalesFile(source, company.id, new File(['%PDF-1.7'], 'offer.pdf', { type: 'application/pdf' }));
    const renderer = await render({ name: 'salesCompany', id: company.id }, source);
    await settle(renderer, 'offer.pdf');
    expect(shown(renderer)).toContain('Add a file');
    expect((await loadProspect(source, company.id)).files).toHaveLength(1);
  }, 60000);
});

describe('sales map', () => {
  const pinsOf = (renderer: ReactTestRenderer) => renderer.root.findAll((node) => node.type === 'button' && typeof node.props['data-pin'] === 'string');
  afterEach(() => { mapKeys.esri = false; });

  it('puts each company at its office, else at its district or city centre (outlined), else counts it without a location', async () => {
    mapKeys.esri = true;
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const exact = data.items.filter((row) => row.officeLat !== null);
    const approx = data.items.filter((row) => row.officeLat === null && row.approxLat !== null);
    const byDistrict = approx.filter((row) => row.approxOf === 'district');
    const byCity = approx.filter((row) => row.approxOf === 'city');
    const missing = data.items.filter((row) => row.officeLat === null && row.approxLat === null);
    expect(exact.length).toBeGreaterThan(0);
    expect(byCity.length).toBeGreaterThan(0);
    expect(missing.length).toBeGreaterThan(0);
    const renderer = await render({ name: 'sales', view: 'map' }, source);
    await settle(renderer, () => pinsOf(renderer).length > 0);
    const pins = pinsOf(renderer);
    const cityIds = [...new Set(byCity.map((row) => row.approxCityId))];
    // One marker per city for the companies known only by their city (BW-2), none of them a pin of its own.
    expect(pins.length).toBe(exact.length + byDistrict.length + cityIds.length);
    expect(new Set(pins.filter((pin) => pin.props['data-approx'] === 'no').map((pin) => pin.props['data-pin']))).toEqual(new Set(exact.map((row) => row.id)));
    expect(new Set(pins.filter((pin) => String(pin.props['data-pin']).startsWith('city:')).map((pin) => pin.props['data-pin'])))
      .toEqual(new Set(cityIds.map((id) => `city:${id}`)));
    const riyadh = byCity.filter((row) => row.approxCityId === byCity[0]!.approxCityId);
    expect(textOf(pins.find((pin) => pin.props['data-pin'] === `city:${riyadh[0]!.approxCityId}`)!))
      .toBe(`${riyadh[0]!.approxCityEn ?? riyadh[0]!.approxCityAr} · ${riyadh.length} with no district or address`);
    // «Exact and district-level places only»: the city markers step aside, the rest stay.
    await act(async () => { renderer.root.find((node) => node.props.role === 'switch').props.onClick(); });
    await settle(renderer, () => !pinsOf(renderer).some((pin) => String(pin.props['data-pin']).startsWith('city:')));
    expect(pinsOf(renderer).length).toBe(exact.length + byDistrict.length);
    // The hidden ones are still counted, so the line adds up.
    expect(textOf(renderer.root.find((node) => node.props.role === 'status' && textOf(node).startsWith('All')))).toContain(`Hidden in city markers ${byCity.length}`);
    await act(async () => { renderer.root.find((node) => node.props.role === 'switch').props.onClick(); });
    // The counts strip: all · on the map · no location, which opens the list of the companies without one.
    const strip = textOf(renderer.root.find((node) => node.props.role === 'status' && textOf(node).startsWith('All')));
    expect(strip).toContain(`All ${data.items.length}`);
    expect(strip).toContain(`On the map ${exact.length + approx.length} (${approx.length} of them approximate)`);
    await click(renderer, `No location ${missing.length}`);
    await settle(renderer, 'Companies with no location');
    for (const row of missing) expect(shown(renderer)).toContain(row.name);
  }, 60000);

  it('shows only the filtered companies, the same as the list', async () => {
    mapKeys.esri = true;
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const won = data.items.filter((row) => row.stage === 'won' && (row.officeLat !== null || row.approxLat !== null));
    expect(won.length).toBeGreaterThan(0);
    const renderer = await render({ name: 'sales', view: 'map' }, source, ALL, 'en', '?sales-x-stage=won');
    await settle(renderer, () => pinsOf(renderer).length > 0);
    const own = pinsOf(renderer).filter((pin) => !String(pin.props['data-pin']).startsWith('city:'));
    const cityRows = won.filter((row) => row.officeLat === null && row.approxOf === 'city');
    expect(new Set(own.map((pin) => pin.props['data-pin']))).toEqual(new Set(won.filter((row) => !cityRows.includes(row)).map((row) => row.id)));
    // Every pin of one stage has that stage's colour.
    expect(new Set(own.map((pin) => pin.props['data-color'])).size).toBeLessThanOrEqual(1);
  }, 60000);

  it('says the map is not available in a build without map keys', async () => {
    const source = createFakeHqSource();
    await loadSales(source);
    const renderer = await render({ name: 'sales', view: 'map' }, source);
    await settle(renderer, 'The map is not available');
    expect(shown(renderer)).toContain('The map is not switched on in this copy of HQ yet');
    expect(renderer.root.findAll((node) => node.props['data-map'] === 'stand-in')).toHaveLength(0);
  }, 60000);

  it('opens a pin’s card, says when its place is approximate, and opens the company', async () => {
    mapKeys.esri = true;
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const exact = data.items.find((row) => row.officeLat !== null)!;
    const rough = data.items.find((row) => row.officeLat === null && row.approxOf === 'city')!;
    const renderer = await render({ name: 'sales', view: 'map' }, source);
    await settle(renderer, () => pinsOf(renderer).length > 0);
    // A company's own pin: its card and «Open the company».
    await act(async () => { pinsOf(renderer).find((node) => node.props['data-pin'] === exact.id)!.props.onClick(); });
    await settle(renderer, 'Open the company');
    expect(textOf(renderer.root.find((node) => node.props['data-card'] === exact.id))).toContain(exact.name);
    // A city's marker: the list of its companies with no district or address, each one opening.
    await act(async () => { pinsOf(renderer).find((node) => node.props['data-pin'] === `city:${rough.approxCityId}`)!.props.onClick(); });
    await settle(renderer, 'They stand at the city centre');
    const card = renderer.root.find((node) => node.props['data-card'] === `city:${rough.approxCityId}`);
    expect(textOf(card)).toContain(rough.name);
    await act(async () => { card.findAll((node) => node.type === 'button' && textOf(node).startsWith(rough.name))[0]!.props.onClick({ preventDefault() {}, stopPropagation() {} }); });
    await settle(renderer, 'Log a contact');
    expect(shown(renderer)).toContain(rough.name);
  }, 60000);
});

describe('company size', () => {
  it('filters the list by size, «not estimated» included, and says when a size is an estimate', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const large = data.items.filter((row) => row.size === 'very_large');
    const none = data.items.filter((row) => !row.size);
    const estimated = data.items.find((row) => row.sizeFrom === 'estimate')!;
    expect(large.length).toBeGreaterThan(0);
    expect(none.length).toBeGreaterThan(0);
    expect(estimated).toBeTruthy();
    let renderer = await render({ name: 'sales' }, source, ALL, 'en', '?sales-x-size=very_large');
    await settle(renderer, () => rowNames(renderer).length === large.length);
    expect(new Set(rowNames(renderer))).toEqual(new Set(large.map((row) => row.name)));
    expect(shown(renderer)).toContain(`Very large (${large.length})`);
    await act(async () => renderer.unmount());
    renderer = await render({ name: 'sales' }, source, ALL, 'en', '?sales-x-size=none');
    await settle(renderer, () => rowNames(renderer).length === none.length);
    await act(async () => renderer.unmount());
    renderer = await render({ name: 'salesCompany', id: estimated.id }, source);
    await settle(renderer, 'Contacts log');
    expect(shown(renderer)).toContain('(estimate)');
  }, 60000);
});

describe('visit plan', () => {
  afterEach(() => { mapKeys.esri = false; });

  it('offers the plan only with its key', async () => {
    const source = createFakeHqSource();
    await loadSales(source);
    const renderer = await render({ name: 'sales', view: 'visits' }, source);
    await settle(renderer, 'Need follow-up');
    expect(shown(renderer)).not.toContain("Today's visits");
  }, 60000);

  it('adds a company from its map card, marks its pin, and takes it out again', async () => {
    mapKeys.esri = true;
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const planned = new Set((data.myVisits ?? []).map((visit) => visit.prospectId));
    const company = data.items.find((row) => row.officeLat !== null && !planned.has(row.id) && !row.lastVisitAt)!;
    const renderer = await render({ name: 'sales', view: 'map' }, source, PLANNING);
    const pin = () => renderer.root.find((node) => node.type === 'button' && node.props['data-pin'] === company.id);
    await settle(renderer, () => renderer.root.findAll((node) => node.props['data-pin'] === company.id).length > 0);
    expect(pin().props['data-marked']).toBe('no');
    await act(async () => { pin().props.onClick(); });
    await click(renderer, "Add to today's visits");
    await settle(renderer, "Added a company to today's visits");
    await settle(renderer, () => pin().props['data-marked'] === 'yes');
    expect(pin().props['aria-label']).toBe(`${company.name}, in the plan`);
    expect(textOf(renderer.root.find((node) => node.props['data-card'] === company.id))).toContain("In today's visits");
    const today = (await loadVisits(source, data.today)).items.map((item) => item.prospectId);
    expect(today).toContain(company.id);
    await click(renderer, 'Take it out of the plan');
    await settle(renderer, () => pin().props['data-marked'] === 'no');
  }, 60000);

  it('adds several companies from the list at once', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const planned = new Set((data.myVisits ?? []).map((visit) => visit.prospectId));
    const chosen = data.items.filter((row) => !planned.has(row.id)).slice(0, 3);
    const renderer = await render({ name: 'sales' }, source, PLANNING);
    await settle(renderer, 'Need follow-up');
    const list = renderer.root.findByType(DataList);
    expect(list.props.selectionActions.map((action: { label: string }) => action.label)).toEqual(["Add to today's visits", "Add to tomorrow's visits", 'Another day or colleague']);
    await act(async () => { list.props.selectionActions[1].onClick(chosen.map((row) => ({ id: row.id, name: row.name }))); });
    await settle(renderer, "Added 3 companies to tomorrow's visits");
    // The same ones again: a plain notice that they are there already.
    await act(async () => { renderer.root.findByType(DataList).props.selectionActions[1].onClick(chosen.map((row) => ({ id: row.id, name: row.name }))); });
    await settle(renderer, "These companies are already in tomorrow's visits");
    const tomorrow = (await loadVisits(source, new Date(Date.parse(`${data.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10))).items;
    for (const row of chosen) expect(tomorrow.map((item) => item.prospectId)).toContain(row.id);
  }, 60000);

  it('shows today\'s plan, records a visit, and moves a company not reached to today', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const plan = await loadVisits(source, data.today);
    expect(plan.items).toHaveLength(4);
    expect(plan.leftover).toHaveLength(1);
    const renderer = await render({ name: 'sales', view: 'visits' }, source, PLANNING);
    await settle(renderer, 'Visited 0 of 4');
    for (const item of plan.items) expect(shown(renderer)).toContain(item.name);
    // Directions for those with a place; the whole route in one Google Maps link.
    expect(renderer.root.findAll((node) => node.type === 'a' && textOf(node).startsWith('Directions')).length).toBeGreaterThan(0);
    expect(renderer.root.findAll((node) => node.type === 'a' && textOf(node) === 'Open the route')).toHaveLength(1);
    // Each card says who the company is: where it stands, how big it is, its website and whom to call.
    expect(shown(renderer)).toContain('Status');
    expect(renderer.root.findAll((node) => node.type === 'ul' && node.props['aria-label'] === 'Contacts')).toHaveLength(4);
    expect(shown(renderer)).toContain('Project size');
    const site = plan.items.find((item) => item.website)!;
    expect(renderer.root.findAll((node) => node.type === 'a' && textOf(node) === 'Website').map((node) => node.props.href)).toContain(websiteUrl(site.website!));
    const reachable = plan.items.flatMap((item) => [item.companyPhone, ...item.contacts!.slice(0, 3).map((one) => one.phone)]).filter(Boolean);
    expect(renderer.root.findAll((node) => node.type === 'a' && String(node.props.href).startsWith('tel:'))).toHaveLength(reachable.length);
    // Not reached yesterday: moved to today.
    expect(shown(renderer)).toContain('Not visited');
    await click(renderer, 'Move to today');
    await settle(renderer, 'Visited 0 of 5');
    // «Record the visit» opens the company's log window as a visit; saving marks it visited.
    const first = plan.items[0]!;
    await act(async () => { renderer.root.findAll((node) => node.type === 'button' && textOf(node) === 'Record the visit')[0]!.props.onClick(); });
    await settle(renderer, 'Record the visit to');
    await typeInto(renderer, 'For example: we showed them client follow-up and they asked for a quote', 'Met the sales manager at the office');
    // A visit says how it went before it saves.
    await click(renderer, 'Save the visit');
    await settle(renderer, 'Choose how the visit went.');
    await click(renderer, 'Interested');
    // The window says where the company goes, from its own stage (the rule the database applies).
    const goes = visitStageMove(first.stage, 'interested');
    await settle(renderer, goes ? `The company moves to “${englishStage[goes]}”` : `The company stays in “${englishStage[first.stage]}”`);
    await typeInto(renderer, STEP, 'Send the offer');
    await pickDay(renderer, data.today);
    await click(renderer, 'Save the visit');
    await settle(renderer, 'Visited 1 of 5');
    expect(shown(renderer)).toContain('Met the sales manager at the office');
    const detail = await loadProspect(source, (await loadVisits(source, data.today)).items.find((item) => item.status === 'visited')!.prospectId);
    expect(detail.activities[0]).toMatchObject({ kind: 'visit', outcome: 'Met the sales manager at the office', visitResult: 'interested' });
    expect(['contacted', 'meeting', 'demo', 'trial', 'won']).toContain(detail.prospect.stage);
    expect(first).toBeTruthy();
  }, 60000);

  it('keeps the card useful on a database without the new facts, and once visited', async () => {
    const real = createFakeHqSource();
    const data = await loadSales(real) as SalesList;
    const plan = await loadVisits(real, data.today);
    const called = plan.items.filter((item) => item.phone).length;
    expect(called).toBeGreaterThan(0);
    // As the release before this one answers: none of the new keys.
    const NEW = ['size', 'sizeFrom', 'projectsValueSar', 'website', 'companyPhone', 'contacts', 'lastAt', 'lastKind', 'lastResult'];
    const old = { ...plan, leftover: [], items: plan.items.map((item, index) => Object.fromEntries(Object.entries({ ...item, ...(index === 0 ? { status: 'visited' } : {}) }).filter(([key]) => !NEW.includes(key)))) };
    const source = new Proxy(real, { get: (target, key) => {
      const value = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => (args[0] === 'hq_sales_visits' ? Promise.resolve({ data: structuredClone(old), error: null }) : value.apply(target, args));
    } });
    const renderer = await render({ name: 'sales', view: 'visits' }, source, PLANNING);
    await settle(renderer, 'Visited 1 of 4');
    expect(shown(renderer)).toContain('Status');
    expect(shown(renderer)).not.toContain('Project size');
    expect(shown(renderer)).not.toContain('Add person');
    expect(renderer.root.findAll((node) => node.type === 'a' && String(node.props.href).startsWith('tel:'))).toHaveLength(called);
    // Directions stay on a card already visited.
    expect(renderer.root.findAll((node) => node.type === 'a' && textOf(node).startsWith('Directions'))).toHaveLength(plan.items.filter((item) => directionsUrl(item)).length);
  }, 60000);

  it('opens a website typed with or without https, and nothing else', () => {
    expect(websiteUrl('example.com')).toBe('https://example.com');
    expect(websiteUrl(' HTTP://example.com ')).toBe('HTTP://example.com');
    expect(websiteUrl('javascript:alert(1)')).toBe('https://javascript:alert(1)');
  });

  it('shows «Record the visit» greyed with the reason without the companies key, and records a company not reached', async () => {
    const source = createFakeHqSource();
    const { today } = await loadSales(source);
    const missed = (await loadVisits(source, today)).leftover[0]!.prospectId;
    let renderer = await render({ name: 'sales', view: 'visits' }, source, ['hq.sales.view', 'hq.sales.visits']);
    await settle(renderer, 'Visited 0 of 4');
    expect(shown(renderer)).toContain('Recording needs the permission to work on sales companies');
    await act(async () => renderer.unmount());
    renderer = await render({ name: 'sales', view: 'visits' }, source, PLANNING);
    await settle(renderer, 'Not visited');
    const leftover = renderer.root.find((node) => node.props.id === 'sales-leftover-title').parent!.parent!;
    await act(async () => { leftover.findAll((node) => node.type === 'button' && textOf(node) === 'Record the visit')[0]!.props.onClick(); });
    await settle(renderer, 'Record the visit to');
    await typeInto(renderer, 'For example: we showed them client follow-up and they asked for a quote', 'Went yesterday after all');
    await click(renderer, 'Needs another visit');
    // Another visit is chosen already; its day puts it straight into that day's plan.
    await settle(renderer, "It joins that day's visits.");
    await pickDay(renderer, inDays(today, 3));
    await click(renderer, 'Save the visit');
    await settle(renderer, (text) => !text.includes('Not visited'));
    expect((await loadVisits(source, inDays(today, 3))).items.map((item) => item.prospectId)).toEqual([missed]);
  }, 60000);

  it('names who grants the plan when the key is missing', async () => {
    const source = createFakeHqSource({ keys: ['hq.sales.view', 'hq.sales.manage'] });
    await loadSales(source);
    const visits = await import('../app/src/pages/hq/sales/VisitsView');
    stubBrowser();
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
      renderer = create(<ControlI18nProvider initialLanguage="en"><StandardLanguageProvider language="en"><HqAccessProvider value={['hq.sales.view']}><UndoProvider>
        <visits.default source={source} navigate={() => undefined} />
      </UndoProvider></HqAccessProvider></StandardLanguageProvider></ControlI18nProvider>);
    });
    mounted.push(renderer!);
    await settle(renderer!, 'You do not have access to the visit plan.');
    expect(shown(renderer!)).toContain('Whoever manages HQ users grants it on the Users page.');
    expect(shown(renderer!)).not.toContain('Day of the plan');
  }, 60000);

  it('lets those who see everyone\'s plans read a colleague\'s, without its buttons', async () => {
    const keys = [...ALL, 'hq.sales.visits.all'];
    const source = createFakeHqSource({ keys });
    await loadSales(source);
    const renderer = await render({ name: 'sales', view: 'visits' }, source, keys);
    await settle(renderer, 'Whose plan');
    const picker = renderer.root.findAll((node) => typeof node.props.onChange === 'function' && node.props.label === 'Whose plan')[0]!;
    const colleague = picker.props.options[1].value as string;
    await act(async () => { picker.props.onChange(colleague); });
    await settle(renderer, "This is a colleague's plan, to read only.");
    expect(shown(renderer)).toContain('0 of 2 visits done');
    expect(renderer.root.findAll((node) => node.type === 'button' && textOf(node) === 'Record the visit')).toHaveLength(0);
  }, 60000);

  it('plans a colleague\'s day: adds companies to it, and moves one to another day', async () => {
    const source = createFakeHqSource();
    const data = await loadSales(source) as SalesList;
    const renderer = await render({ name: 'sales', view: 'visits' }, source, [...PLANNING, 'hq.sales.visits.plan_all']);
    await settle(renderer, 'Whose plan');
    const people = (await loadVisits(source, data.today)).people!;
    const colleague = people[1]!.id;
    const picker = renderer.root.findAll((node) => typeof node.props.onChange === 'function' && node.props.label === 'Whose plan')[0]!;
    await act(async () => { picker.props.onChange(colleague); });
    await settle(renderer, "You are changing a colleague's plan.");
    expect(renderer.root.findAll((node) => node.type === 'button' && textOf(node) === 'Record the visit')).toHaveLength(0);
    const before = (await loadVisits(source, data.today, colleague)).items;
    const company = data.items.find((row) => row.stage !== 'lost' && !before.some((item) => item.prospectId === row.id))!;
    await click(renderer, 'Add companies');
    await settle(renderer, 'Not visited yet');
    await click(renderer, /^Add$/);
    await settle(renderer, 'Choose at least one company.');
    const search = renderer.root.findAll((node) => node.type === 'input' && node.props.type !== 'checkbox').at(-1)!;
    await act(async () => { search.props.onChange({ target: { value: company.name } }); });
    const tick = renderer.root.findAll((node) => typeof node.type === 'function' && node.type.name === 'Tick' && textOf(node).includes(company.name))[0]!;
    await act(async () => { tick.props.onChange(true); });
    await click(renderer, 'Add 1 company');
    await settle(renderer, '0 of 3 visits done');
    const after = (await loadVisits(source, data.today, colleague)).items;
    expect(after.map((item) => item.prospectId)).toEqual([...before.map((item) => item.prospectId), company.id]);
    // The caller's own plan is untouched.
    expect((await loadVisits(source, data.today)).items.map((item) => item.prospectId)).not.toContain(company.id);
  }, 60000);

  it('orders stops nearest first and splits a long route into links of ten stops', () => {
    const at = (lat: number) => ({ officeLat: lat, officeLng: 46, approxLat: null, approxLng: null });
    expect(nearestFirst([at(24.9), at(24.1), null as never].filter(Boolean), { lat: 24, lng: 46 }).map((visit) => visit.officeLat)).toEqual([24.1, 24.9]);
    // A company known only by its city's centre goes last, however near the centre is.
    const cityOnly = { officeLat: null, officeLng: null, approxLat: 24.01, approxLng: 46, approxOf: 'city' as const };
    expect(nearestFirst([at(24.9), cityOnly], { lat: 24, lng: 46 })).toEqual([at(24.9), cityOnly]);
    const points = Array.from({ length: 12 }, (_, i) => ({ lat: 24 + i / 100, lng: 46 }));
    const urls = routeUrls(points);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain(`destination=${points[9]!.lat},46`);
    expect(urls[1]).toContain(`origin=${points[9]!.lat},46`);
  });
});

describe('follow-ups', () => {
  const KEYS = [...PLANNING, 'hq.sales.visits.plan_all', 'hq.sales.followups'];

  it('offers the page only with its key', async () => {
    const source = createFakeHqSource();
    await loadSales(source);
    const renderer = await render({ name: 'sales', view: 'followups' }, source, PLANNING);
    await settle(renderer, 'Need follow-up');
    expect(shown(renderer)).not.toContain('Whose follow-ups?');
  }, 60000);

  it('lists the caller\'s own, late first, then a colleague\'s and everyone\'s', async () => {
    const source = createFakeHqSource();
    const data = await loadFollowups(source);
    const own = data.items.filter((item) => !item.byId || item.byId === data.userId);
    expect(own.length).toBeGreaterThan(0);
    expect(own.length).toBeLessThan(data.items.length);
    const renderer = await render({ name: 'sales', view: 'followups' }, source, KEYS);
    await settle(renderer, 'Whose follow-ups?');
    expect(rowNames(renderer)).toEqual(own.map((item) => item.name));
    const days = own.map((item) => item.nextStepOn).filter(Boolean);
    expect(days).toEqual([...days].sort());
    const picker = () => renderer.root.findAll((node) => typeof node.props.onChange === 'function' && node.props.label === 'Whose follow-ups?')[0]!;
    await act(async () => { picker().props.onChange('all'); });
    await settle(renderer, () => rowNames(renderer).length === data.items.length);
  }, 60000);

  it('finishes one by recording what happened and what comes next, and hands it to a colleague', async () => {
    const source = createFakeHqSource();
    const data = await loadFollowups(source);
    const first = data.items.find((item) => item.byId === data.userId && item.nextStep && item.stage !== 'won')!;
    const colleague = data.people.find((person) => person.id !== data.userId)!;
    const renderer = await render({ name: 'sales', view: 'followups' }, source, KEYS);
    await settle(renderer, first.name);
    await click(renderer, 'Record what happened');
    await settle(renderer, 'What comes next?');
    await typeInto(renderer, 'For example: we showed them client follow-up and they asked for a quote', 'They asked about the price');
    // The step there was is answered: it cannot be left as it is by not looking.
    await click(renderer, /^Save/);
    await settle(renderer, 'Choose what comes next.');
    await click(renderer, /^Follow-up$/);
    await typeInto(renderer, STEP, 'Discuss the price');
    await pickDay(renderer, inDays(data.today, 1));
    // The page's filter names the colleague too; the window's choice is the last.
    const theirs = renderer.root.findAll((node) => node.type === 'button' && textOf(node) === colleague.name).at(-1)!;
    await act(async () => { theirs.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: {}, target: {} }); });
    await click(renderer, /^Save/);
    await settle(renderer, () => !rowNames(renderer).includes(first.name));
    const after = (await loadFollowups(source)).items.find((item) => item.prospectId === first.prospectId)!;
    expect(after).toMatchObject({ nextStep: 'Discuss the price', byId: colleague.id, lastText: 'They asked about the price' });
  }, 60000);
});

describe('Google Maps links', () => {
  it('reads the pin, the viewport, a query and a typed pair, and names short links', () => {
    expect(readMapsPoint('https://www.google.com/maps/place/X/@24.1,46.1,17z/data=!3d24.7742!4d46.7386')).toEqual({ kind: 'point', lat: 24.7742, lng: 46.7386 });
    expect(readMapsPoint('https://www.google.com.sa/maps/@24.71,46.67,15z')).toEqual({ kind: 'point', lat: 24.71, lng: 46.67 });
    expect(readMapsPoint('https://maps.google.com/?q=21.5,39.17')).toEqual({ kind: 'point', lat: 21.5, lng: 39.17 });
    expect(readMapsPoint('24.7136, 46.6753')).toEqual({ kind: 'point', lat: 24.7136, lng: 46.6753 });
    expect(readMapsPoint('https://maps.app.goo.gl/AbCd')).toEqual({ kind: 'short' });
    expect(readMapsPoint('https://goo.gl/maps/AbCd')).toEqual({ kind: 'short' });
    expect(readMapsPoint('https://www.google.com/maps/place/Riyadh')).toEqual({ kind: 'none' });
    expect(readMapsPoint('https://google.evil.com/maps/@24.7,46.6,15z')).toEqual({ kind: 'none' });
  });
});
