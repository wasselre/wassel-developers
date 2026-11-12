import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedClientSummary } from '@/lib/clientSummary/client';

const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'ar',
  payService: false,
  canPay: true,
  canSummary: true,
  poll: vi.fn(),
}));

vi.mock('@/stores/appStore', () => ({
  useAppStore: <T,>(selector: (value: { language: 'en' | 'ar'; models: never[] }) => T): T => selector({ language: state.language, models: [] }),
}));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/billing/pay' && state.payService }));
vi.mock('@/lib/access/useAccess', () => ({
  useCan: (_kind: string, key: string) => ((key === 'client_summary.view' ? state.canSummary : state.canPay) ? 'all' : 'none'),
  useHas: () => state.canPay,
}));
vi.mock('@/lib/clientSummary/poll', () => ({ startClientSummaryPolling: state.poll }));
vi.mock('@/components/ui/Modal', () => ({ default: () => null }));
vi.mock('./TimelinePanel', () => ({ default: () => null }));
vi.mock('@/pages/Records/components/CallHistoryPanel', () => ({ default: () => null }));
vi.mock('@/pages/Records/components/RecordFormModal', () => ({ default: () => null }));
vi.mock('@/pages/Records/components/WhatsAppHistoryPanel', () => ({ default: () => null }));

import ClientContextCard, { type ClientSummaryApi } from './ClientContextCard';

const baseSummary: SavedClientSummary = {
  summary: null,
  covered_until: null,
  generated_at: null,
  mode: null,
  stale: true,
  pending: false,
  last_error: null,
  waiting_for: null,
  ask_admins: [],
};

const text = (renderer: ReactTestRenderer): string => renderer.root
  .findAll((node) => typeof node.type === 'string')
  .flatMap((node) => node.children.filter((child) => typeof child === 'string' || typeof child === 'number'))
  .join(' ');

async function mount(summary: SavedClientSummary): Promise<{ renderer: ReactTestRenderer; api: ClientSummaryApi }> {
  const api: ClientSummaryApi = { load: vi.fn(async () => summary), refresh: vi.fn(async () => undefined) };
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<MemoryRouter><ClientContextCard
      clientId="client-1" client={{ client_stage: 'Interested' }} currentFollowupId="followup-1" phones={[]} summaryApi={api}
    /></MemoryRouter>);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  return { renderer, api };
}

beforeEach(() => {
  state.language = 'en';
  state.payService = false;
  state.canPay = true;
  state.canSummary = true;
  state.poll.mockReset();
  state.poll.mockReturnValue(() => undefined);
});
afterEach(() => vi.clearAllMocks());

describe('client summary permission', () => {
  it.each(['en', 'ar'] as const)('draws no summary and reads nothing without client_summary.view (%s)', async (language) => {
    state.language = language;
    state.canSummary = false;
    const { renderer, api } = await mount({ ...baseSummary, summary: 'A saved summary.' });
    expect(api.load).not.toHaveBeenCalled();
    expect(api.refresh).not.toHaveBeenCalled();
    expect(state.poll).not.toHaveBeenCalled();
    expect(text(renderer)).not.toContain(language === 'en' ? 'Client summary' : 'ملخص العميل');
    expect(text(renderer)).not.toContain('A saved summary.');
    expect(text(renderer)).toContain(language === 'en' ? 'Previous follow-ups' : 'المتابعات السابقة');
    await act(async () => renderer.unmount());
  });

  it.each(['en', 'ar'] as const)('hides the summary part quietly when the database refuses (42501), keeping the history buttons (%s)', async (language) => {
    state.language = language;
    const api: ClientSummaryApi = {
      load: vi.fn(async () => { throw Object.assign(new Error('Permission required'), { code: '42501' }); }),
      refresh: vi.fn(async () => undefined),
    };
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<MemoryRouter><ClientContextCard
        clientId="client-1" client={{ client_stage: 'Interested' }} currentFollowupId="followup-1" phones={[]} summaryApi={api}
      /></MemoryRouter>);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(api.load).toHaveBeenCalledTimes(1);
    expect(state.poll).not.toHaveBeenCalled();
    const shown = text(renderer);
    expect(shown).not.toContain(language === 'en' ? 'Client summary' : 'ملخص العميل');
    expect(shown).not.toContain(language === 'en' ? 'Try again' : 'إعادة المحاولة');
    expect(shown).not.toContain(language === 'en' ? 'Could not load' : 'تعذّر تحميل');
    expect(shown).toContain(language === 'en' ? 'Previous follow-ups' : 'المتابعات السابقة');
    expect(shown).toContain(language === 'en' ? 'Previous calls' : 'المكالمات السابقة');
    expect(shown).toContain(language === 'en' ? 'WhatsApp chat' : 'محادثة الواتساب');
    await act(async () => renderer.unmount());
  });

  it('still shows a retry for an ordinary failure', async () => {
    const api: ClientSummaryApi = { load: vi.fn(async () => { throw new Error('network'); }), refresh: vi.fn(async () => undefined) };
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<MemoryRouter><ClientContextCard
        clientId="client-1" client={{}} currentFollowupId="followup-1" phones={[]} summaryApi={api}
      /></MemoryRouter>);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(text(renderer)).toContain('Try again');
    expect(state.poll).toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('reads and shows the summary with client_summary.view', async () => {
    const { renderer, api } = await mount({ ...baseSummary, summary: 'A saved summary.', stale: false });
    expect(api.load).toHaveBeenCalledWith('client-1', false);
    expect(text(renderer)).toContain('Client summary');
    expect(text(renderer)).toContain('A saved summary.');
    await act(async () => renderer.unmount());
  });
});

describe('client summary edition availability', () => {
  it('shows an admin the quiet Wassel contact, preserves the saved summary and hides Refresh and polling', async () => {
    const { renderer, api } = await mount({
      ...baseSummary,
      summary: 'A saved summary.',
      not_in_plan: true,
      can_manage_ai: true,
      support: { email: 'support@example.test' },
      pending: true,
    });
    expect(text(renderer)).toContain('Not in your plan. Ask Wassel at support@example.test.');
    expect(text(renderer)).toContain('A saved summary.');
    expect(text(renderer)).not.toContain('Refresh');
    expect(api.refresh).not.toHaveBeenCalled();
    expect(state.poll).not.toHaveBeenCalled();
    const status = renderer.root.findAll((node) => node.type === 'p' && node.props.role === 'status')
      .find((node) => JSON.stringify(node.props.style ?? {}).includes('#E8D9C0'));
    expect(status).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it('asks an Arabic viewer to ask an admin without exposing the support contact', async () => {
    state.language = 'ar';
    const { renderer } = await mount({
      ...baseSummary,
      not_in_plan: true,
      can_manage_ai: false,
      support: { email: 'support@example.test' },
    });
    expect(text(renderer)).toContain('ليست ضمن باقتك. اطلب من أحد المشرفين.');
    expect(text(renderer)).not.toContain('support@example.test');
    const chip = renderer.root.findAll((node) => node.type === 'p' && node.props.role === 'status')
      .find((node) => JSON.stringify(node.props.style ?? {}).includes('#E8D9C0'));
    expect(chip && JSON.stringify(chip.props.children)).not.toContain('·');
    expect(text(renderer)).not.toContain('تحديث');
    expect(text(renderer)).not.toContain('إعادة المحاولة');
    expect(state.poll).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('retains Refresh when an older server omits plan information', async () => {
    const { renderer } = await mount(baseSummary);
    expect(text(renderer)).toContain('Refresh');
    await act(async () => renderer.unmount());
  });
});

describe('client summary wallet budget', () => {
  it.each([
    { language: 'en' as const, payService: true, message: 'The wallet is empty. Top it up on Plan and usage; waiting work resumes by itself.', link: 'Plan and usage' },
    { language: 'en' as const, payService: false, message: 'The wallet is empty. Ask Wassel to top up the wallet. Waiting work resumes by itself.', link: null },
    { language: 'ar' as const, payService: true, message: 'المحفظة فارغة. اشحنها من الباقة والاستخدام؛ تُستأنف الأعمال المنتظرة تلقائيًا.', link: 'الباقة والاستخدام' },
    { language: 'ar' as const, payService: false, message: 'المحفظة فارغة. اطلب من وصل شحن المحفظة. تُستأنف الأعمال المنتظرة تلقائيًا.', link: null },
  ])('shows wallet waiting work in $language with payService=$payService', async ({ language, payService, message, link }) => {
    state.language = language;
    state.payService = payService;
    const { renderer } = await mount({ ...baseSummary, pending: true, waiting_for: 'budget_reached', billing_mode: 'wallet' });
    for (const part of (link ? message.split(link) : [message])) expect(text(renderer)).toContain(part.trim());
    expect(text(renderer)).not.toContain('raise the ceiling');
    expect(text(renderer)).not.toContain('رفع السقف');
    const planLink = renderer.root.findAll((node) => node.type === 'a' && node.props.href === '/settings/plan');
    if (link) {
      expect(planLink).toHaveLength(1);
      expect(text(renderer)).toContain(link);
    } else {
      expect(planLink).toHaveLength(0);
    }
    await act(async () => renderer.unmount());
  });

  it('shows the low-wallet wording for budget_tight and never mentions the ceiling', async () => {
    state.payService = true;
    const { renderer } = await mount({ ...baseSummary, pending: true, waiting_for: 'budget_tight', billing_mode: 'wallet' });
    expect(text(renderer)).toContain('The wallet balance is low. Top it up on');
    expect(text(renderer)).toContain('; waiting work resumes by itself.');
    expect(text(renderer)).toContain('Plan and usage');
    expect(text(renderer)).not.toMatch(/ceiling/i);
    await act(async () => renderer.unmount());
  });

  it('tells a sales employee who cannot pay to ask an admin', async () => {
    state.payService = true;
    state.canPay = false;
    const { renderer } = await mount({ ...baseSummary, pending: true, waiting_for: 'budget_reached', billing_mode: 'wallet' });
    expect(text(renderer)).toContain('The wallet is empty. Ask an admin to top it up. Waiting work resumes by itself.');
    expect(renderer.root.findAll((node) => node.type === 'a' && node.props.href === '/settings/plan')).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it('keeps the postpaid ceiling explanation', async () => {
    const { renderer } = await mount({ ...baseSummary, waiting_for: 'budget_reached', billing_mode: 'ai_postpaid' });
    expect(text(renderer)).toContain("AI is paused for this month's ceiling");
    expect(text(renderer)).toContain('raise the ceiling');
    expect(text(renderer)).not.toContain('The wallet is empty');
    await act(async () => renderer.unmount());
  });
});
