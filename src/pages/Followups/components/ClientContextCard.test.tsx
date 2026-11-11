import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedClientSummary } from '@/lib/clientSummary/client';

const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'ar',
  payService: false,
  poll: vi.fn(),
}));

vi.mock('@/stores/appStore', () => ({
  useAppStore: <T,>(selector: (value: { language: 'en' | 'ar'; models: never[] }) => T): T => selector({ language: state.language, models: [] }),
}));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/billing/pay' && state.payService }));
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
  state.poll.mockReset();
  state.poll.mockReturnValue(() => undefined);
});
afterEach(() => vi.clearAllMocks());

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
