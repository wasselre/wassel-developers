import { existsSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { ProcApiContext } from '@/lib/procurement/api';
import { useAppStore } from '@/stores/appStore';
import OrdersPage from '@/pages/Procurement/OrdersPage';
import RequestsPage from '@/pages/Procurement/RequestsPage';
import { asciiNumber, dayWords, lateAfter, lateLine, procMoney, procTone, whenWords } from '@/pages/Procurement/standardParts';
import { buildProcFixture, type ProcRole } from './fixture';

// Zustand's server snapshot is the initial (empty) store: read the current state instead, keeping the real setters.
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
vi.mock('@/lib/access/useAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/access/useAccess')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAccessStore.getState>) => unknown) => {
    const state = actual.useAccessStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAccessStore);
  return { ...actual, useAccessStore: hook };
});

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();

function render(screen: 'requests' | 'orders', { role = 'manager', language = 'ar' }: { role?: ProcRole; language?: 'ar' | 'en' } = {}) {
  const fixture = buildProcFixture({ role });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({ language, currentUserId: fixture.me.id, initialized: true });
  return renderToStaticMarkup(<ProcApiContext.Provider value={fixture.api}>{screen === 'orders' ? <OrdersPage /> : <RequestsPage />}</ProcApiContext.Provider>);
}

afterEach(() => {
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
});

// Every Procurement screen is on the standard: the workspace and all seven sections, and their shared pieces.
const SOURCES = ['ProcurementWorkspace', 'TodayPage', 'RequestsPage', 'PackagesPage', 'OrdersPage', 'SuppliersPage', 'ApprovalsPage', 'SettingsPage', 'ProcSettingsPage', 'ProcMoneyField', 'standardParts']
  .map((name) => `src/pages/Procurement/${name}.tsx`)
  .map((path) => [path, readFileSync(path, 'utf8')] as const);

describe('Procurement requests and orders on the design standard', () => {
  it('draws no old workspace head or section row: the shared frame does (WorkspaceFrame)', () => {
    const workspace = readFileSync('src/pages/Procurement/ProcurementWorkspace.tsx', 'utf8');
    expect(workspace).toContain('<WorkspaceFrame');
    expect(workspace).not.toMatch(/app-sales-head|app-sales-brand|app-section-bar|wassel-symbol/);
    expect(existsSync('src/pages/Procurement/parts.tsx')).toBe(false);
  });

  it('reads Arabic and Persian digits typed into a number as the database does', () => {
    expect(asciiNumber('\u0661\u0662\u066B\u0665')).toBe('12.5');
    expect(asciiNumber('\u06F1,\u06F2\u06F0\u06F0')).toBe('1200');
    expect(asciiNumber('1,340,000')).toBe('1340000');
  });

  it('uses no browser dropdown, date box, grey box, hand-made colour or Arabic-Indic digit', () => {
    for (const [path, source] of SOURCES) {
      expect(source, path).not.toMatch(/<select|type="date"|type="datetime-local"|window\.(confirm|alert|prompt)|\bconfirm\(/);
      expect(source, path).not.toMatch(/(?:text|bg|border)-(?:red|amber|emerald|slate|green)-\d{2,3}|#[0-9a-fA-F]{6}/);
      expect(source, path).not.toMatch(/[٠-٩۰-۹]/);
      expect(source, path).not.toMatch(/\bMoneyField\b/);
    }
  });

  it('draws the loading state first, with one page title and no main button yet', () => {
    for (const screen of ['requests', 'orders'] as const) {
      const html = render(screen);
      expect(html.match(/<h1/g), screen).toHaveLength(1);
      expect(html).not.toMatch(/data-tone="main"/);
      expect(html).toContain('standard-loading');
    }
    expect(render('requests')).toContain('طلبات الشراء');
    expect(render('orders')).toContain('الأوامر والاستلام');
    expect(render('requests', { language: 'en' })).toContain('Purchase requests');
    expect(render('orders', { language: 'en' })).toContain('Orders &amp; deliveries');
  });

  it('writes money, dates and lateness the standard way', () => {
    expect(procMoney('1311.00', 'ar')).toBe('\u2067\u20661,311.00\u2069\u00a0ر.س\u061c\u2069');
    expect(procMoney('1140.50', 'en')).toBe('SAR\u00a01,140.50');
    expect(procMoney(null, 'ar')).toBe('—');
    const now = new Date('2026-11-12T09:00:00+03:00');
    expect(dayWords('2026-11-16', 'ar', now)).toBe('الاثنين 16 نوفمبر');
    expect(dayWords('2027-01-03', 'en', now)).toContain('2027');
    expect(dayWords(null, 'ar', now)).toBe('—');
    // A moment from the database keeps its offset and is shown in Riyadh time.
    expect(whenWords('2026-11-12T13:30:00+00:00', 'ar', now)).toContain('4:30');
    expect(lateAfter('2026-11-12', now.getTime())).toBe(0);
    // C4: date-only deadlines count whole Riyadh calendar days, at least one: yesterday is a day late, never hours.
    expect(lateAfter('2026-11-10', now.getTime())).toBe(2 * 86_400_000);
    expect(lateLine('مطلوب قبل', '2026-11-11', 'ar', now.getTime())).toBe('مطلوب قبل الأربعاء 11 نوفمبر · متأخرة يوماً');
    expect(lateLine('مطلوب قبل', '2026-11-09', 'ar', now.getTime())).toBe('مطلوب قبل الاثنين 9 نوفمبر · متأخرة 3 أيام');
    expect(lateLine('Need by', '2026-11-11', 'en', new Date('2026-11-12T00:30:00+03:00').getTime())).toBe('Need by Wednesday 11 November · 1 day late');
    expect(lateLine('Need by', '2026-11-20', 'en', now.getTime())).toBeUndefined();
  });

  it('keeps red and green for refused and done only (B1.6)', () => {
    expect(procTone('good')).toBe('success');
    expect(procTone('bad')).toBe('danger');
    expect(procTone('warn')).toBe('sand');
    expect(procTone('info')).toBe('sand');
    expect(procTone('quiet')).toBe('quiet');
  });

  it('keeps every action and permission check of the old screens', () => {
    const source = (name: string) => SOURCES.find(([path]) => path.endsWith(`/${name}.tsx`))![1];
    const requests = source('RequestsPage');
    for (const action of ["'take_repair'", "'refuse_repair'", "'save'", "'submit'", "'approve'", "'reject'", "'cancel'", "'sync_repair'", "entity: 'request'"]) {
      expect(requests).toContain(action);
    }
    for (const check of ['can.edit', 'can.set_cost', 'can.submit', 'can.approve', 'can.cancel', 'can.sync_repair', 'can.history', 'can.create', 'take_repairs']) {
      expect(requests).toContain(check);
    }
    const orders = source('OrdersPage');
    for (const action of ["'issue'", "'update'", "'send'", "'revise'", "'cancel'", "'variation_propose'", "'variation_decide'", "'finalise'", "'discard'", "'correct'",
      'recordEvidence', "entity: 'receipt'", 'orderPdfFile']) {
      expect(orders).toContain(action);
    }
    for (const check of ["'procurement.orders.view'", "'procurement.receiving.inspect'", 'can.issue', 'can.edit', 'can.send', 'can.revise', 'can.propose_variation',
      'can.cancel', 'can.decide_variation', 'can.history', 'can.finalise', 'can.correct', 'record_evidence']) {
      expect(orders).toContain(check);
    }
    // The sections moved onto the standard later keep their calls, actions and checks too.
    const kept: Record<string, string[]> = {
      TodayPage: ['api.today()', 'to_approve.requests', 'to_approve.awards', 'to_approve.variations', 'incoming_repairs', 'repair_updates_waiting', 'ready_to_package',
        'deliveries_open', 'held_lines', 'draft_receipts', 'orders_waiting', 'my_requests', "to: 'approvals'", "to: 'packages'", "to: 'orders'", "to: 'requests'"],
      ApprovalsPage: ['a.approvals()', "requestAction('approve'", "requestAction('reject'", "packageAction('award_decide'", "orderAction('variation_decide'", 'r.can?.approve',
        'data.can.requests', 'data.can.awards', 'a.mine', 'v.mine', 'a.current'],
      ProcSettingsPage: ['api.settings()', 'api.saveSettings(patch)', 'POLICY_KEYS', 'PREFIX_KEYS', 'enabled: !latest.enabled', 'switch_reason: reason', 'data.history', 'procSettingsMayWrite', 'knownSettingsRefusal', 'settingsChanged'],
      SuppliersPage: ['api.parties(search || null)', 'api.saveParty(null, null', 'api.saveTrade(party.id, party.version', 'data?.can.create', 'data?.can.trade', "status: 'provisional'"],
      PackagesPage: ['api.packages({ closed })', 'a.package(id)', "packageAction('save'", "packageAction('quote_save'", "packageAction('quote_withdraw'", "packageAction('adjust'",
        "packageAction('recommend'", "packageAction('award_decide'", "packageAction('award_withdraw'", "packageAction('cancel'", "orderAction('draft'", '/procurement/orders?proc-open-x-order=',
        'can.edit', 'can.quote', 'can?.recommend', 'can.withdraw_award', 'can.decide_award', 'can.draft_order', 'can.cancel', 'can.history', 'a.parties(null)', 'a.packages({})'],
    };
    for (const [name, words] of Object.entries(kept)) {
      for (const word of words) expect(source(name), `${name}: ${word}`).toContain(word);
    }
  });
});
