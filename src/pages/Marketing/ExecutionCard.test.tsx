import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import type { Execution } from '@/lib/marketingOS/app';

const studio = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => true }));
vi.mock('./StudioWorkspace', async (importOriginal) => ({
  ...await importOriginal<typeof import('./StudioWorkspace')>(),
  useStudio: () => studio.value,
}));
vi.mock('./workspace/context', () => ({ useOptionalWorkspace: () => ({}) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/access/useAccess')>(),
  useHas: () => true, useCan: () => true,
}));

import { ExecutionCard } from './StudioPages';
import { Status } from './StudioWorkspace';
import { StatusChip } from '@/components/ui/standard/Chips';

const row = (patch: Partial<Execution>): Execution => ({
  id: '00000000-0000-4000-8000-000000000155', kind: 'meta_ad', subject_id: 's', campaign_id: 'c', content_id: 'content', publication_id: null,
  revision: 1, destination: 'meta', status: 'blocked', reason: 'meta_not_configured', snapshot: {}, external_id: null, external_url: null,
  published_at: null, attempts: 0, ...patch,
});

let tree: ReactTestRenderer | undefined;
afterEach(() => { if (tree) act(() => tree!.unmount()); tree = undefined; });
async function render(execution: Execution, ar = false) {
  studio.value = { ar, text: (a: string, e: string) => ar ? a : e, href: (to: string) => to, busy: false, act: vi.fn() };
  await act(async () => { tree = create(<MemoryRouter><ExecutionCard execution={execution} /></MemoryRouter>); });
  return tree!;
}
const textOf = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : textOf(child)).join('');
const buttons = (t: ReactTestRenderer) => t.root.findAll((node) => node.type === 'button' || node.type === 'a').map(textOf);

describe('an approved Meta ad not created in Meta yet (C-155, Video B)', () => {
  it('never says Meta is not connected; it says only that the approved ad is not all created in Meta yet', async () => {
    const t = await render(row({}));
    const text = textOf(t.root);
    // The old sentence claimed the account was disconnected, even with Meta connected and the ad already created.
    expect(text).not.toContain('Meta is not connected');
    expect(text).not.toContain('Needs attention');
    expect(text).toContain('Waiting for Meta creation');
    expect(text).toContain('Approved. Its ads are not all created in Meta yet.');
    // Waiting is not a fault: the status is neutral, not the attention colour.
    expect(t.root.findAllByType(Status).map((node) => node.props.tone)).toEqual(['neutral']);
    // Recheck only re-blocks a Meta row, and the settings link cannot create it: neither is offered.
    expect(buttons(t)).not.toContain('Recheck');
    expect(buttons(t)).not.toContain('Connections');
  });

  it('says the same in Arabic', async () => {
    const t = await render(row({}), true);
    const text = textOf(t.root);
    expect(text).not.toContain('حساب Meta غير مربوط');
    expect(text).toContain('بانتظار الإنشاء في Meta');
    expect(text).toContain('معتمد، ولم تُنشأ كل إعلاناته في Meta بعد.');
  });

  it('shows the created ad as created and paused, with Meta’s id', async () => {
    const t = await render(row({ status: 'succeeded', reason: null, external_id: '120200000000000155' }));
    expect(textOf(t.root)).toContain('Created · paused');
    expect(textOf(t.root)).toContain('120200000000000155');
  });

  it('shows a paused Meta ad in sand and a published post in green', async () => {
    const chip = (t: ReactTestRenderer) => t.root.findAllByType(StatusChip).map((node) => [node.props.tone, textOf(node)]);
    expect(chip(await render(row({ status: 'succeeded', reason: null })))).toEqual([['sand', 'Created · paused']]);
    act(() => tree!.unmount());
    expect(chip(await render(row({ kind: 'organic', status: 'succeeded', reason: null })))).toEqual([['success', 'Created']]);
  });

  it('keeps an organic post waiting for its account as before: needs attention, with Recheck', async () => {
    const t = await render(row({ kind: 'organic', reason: 'account_not_connected' }));
    expect(textOf(t.root)).toContain('Needs attention');
    expect(t.root.findAllByType(Status).map((node) => node.props.tone)).toEqual(['attention']);
    expect(textOf(t.root)).toContain('The destination account and publishing service are not connected.');
    expect(buttons(t)).toContain('Recheck');
  });
});
