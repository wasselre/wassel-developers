import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { clientPaginationFixture } from '@/dev/clientPaginationFixture';
import ChatList from '@/pages/Chats/components/ChatList';
import ClientPicker from '@/pages/Chats/components/ClientPicker';
import LookupCombobox from '@/pages/Records/components/LookupCombobox';
import RelatedModelTable from '@/pages/Records/components/RelatedModelTable';
import FieldValueInput from '@/pages/Workflow/components/FieldValueInput';
import ScopeConditionEditor from '@/pages/Settings/components/ScopeConditionEditor';
import AppMyWork from '@/pages/Sales/AppMyWork';
import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
// Zustand's SSR snapshot is its initial (empty) store. Feed these SPA pages the
// current synthetic snapshot while retaining the real store setters/helpers.
vi.mock('@/stores/appStore', async importOriginal => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
// Server rendering reads a store's first state, so the chat list reads access through the store's current state here.
vi.mock('@/lib/access/useAccess', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/access/useAccess')>();
  const store = real.useAccessStore;
  const now = <T,>(select: (state: ReturnType<typeof store.getState>) => T) => select(store.getState());
  return { ...real, useAccessStore: Object.assign(now, store), useCan: (kind: Parameters<typeof real.scopeFor>[1], key: string) => real.scopeFor(store.getState().me, kind, key) };
});
vi.mock('@/lib/recordTranslation/store', () => ({ useRecordTranslationVersion: () => 0, getEntityFieldText: () => null }));


vi.mock('@/lib/valueTranslation/runtime', () => ({ useValueTranslationVersion: () => 0, resolveDisplayText: (text: string) => text }));

describe('all client surfaces at import scale', () => {
  it('resets the render window across search/clear and clamps shrinking collections', () => {
    const items = Array.from({ length: 11_257 }, (_, i) => i);
    const pages: number[] = [];
    function Harness() {
      const [stage, setStage] = useState(0);
      const result = useCollectionPagination(stage === 2 ? [11_256] : items, stage === 2 ? 'query' : 'all');
      pages[stage] = result.page;
      if (!stage) { result.onPageChange(226); setStage(1); }
      else if (stage < 3) setStage(stage + 1);
      return <span>{result.page}</span>;
    }
    renderToStaticMarkup(<Harness />);
    expect(pages).toEqual([1, 226, 1, 1]);
  });
  it('retains every multi-selection while mounting only twenty selected chips', () => {
    const fixture = clientPaginationFixture();
    const original = useAppStore.getState();
    try {
      useAppStore.setState({ ...fixture, initialized: true, language: 'en' });
      const clients = fixture.records[fixture.model('clients').id]!;
      const selected = clients.map(r => r.id);
      const html = renderToStaticMarkup(<LookupCombobox lookupModelId={fixture.model('clients').id} lookupDisplayField="client_name" value={selected} onChange={() => {}} isMulti />);
      expect((html.match(/rounded-full text-xs font-bold/g) ?? []).length).toBe(20);
      expect(html).toContain('Showing 1–20 of 11257');
      expect(selected).toHaveLength(11_257);
    } finally { useAppStore.setState(original); }
  });
  it('mounts fifty related rows while retaining a full count and all-page sorting', () => {
    const fixture = clientPaginationFixture();
    const original = useAppStore.getState();
    try {
      useAppStore.setState({ ...fixture, initialized: true, language: 'en' });
      const html = renderToStaticMarkup(<MemoryRouter><RelatedModelTable model={fixture.model('clients')} matches={fixture.records[fixture.model('clients').id]!} isAr={false} /></MemoryRouter>);
      expect((html.match(/<tr(?: |>)/g) ?? []).length).toBe(51); // one header + fifty body rows
      expect(html).toContain('Showing 1–50 of 11257');
      expect(html).not.toContain('عميل تجريبي 11257');
    } finally { useAppStore.setState(original); }
  });
  it('workflow and scope lookup values preserve a saved client beyond the first 10000', () => {
    const fixture = clientPaginationFixture();
    const original = useAppStore.getState();
    try {
      useAppStore.setState({ ...fixture, initialized: true, language: 'en' });
      const field = fixture.model('followups').schema.sections.flatMap(s => s.fields).find(f => f.name === 'client_id')!;
      const selected = fixture.records[fixture.model('clients').id]!.at(-1)!.id;
      const html = renderToStaticMarkup(<><FieldValueInput field={field} value={selected} onChange={() => {}} /><ScopeConditionEditor model={fixture.model('followups')} conditions={[{ id: 'condition', field: { kind: 'field', field_id: field.id }, operator: 'equals', source: { kind: 'literal', value: selected } }]} onChange={() => {}} /></>);
      expect(html.split('عميل تجريبي 11257')).toHaveLength(3);
      expect((html.match(/<option /g) ?? []).length).toBeLessThan(100);
    } finally { useAppStore.setState(original); }
  });
  it('mounts fifty work cards from thousands of due tasks', () => {
    const fixture = clientPaginationFixture();
    const original = useAppStore.getState();
    fixture.records[fixture.model('followups').id] = fixture.records[fixture.model('followups').id]!.map(r => ({ ...r, data: { ...r.data, scheduled_datetime: '2020-01-01T06:00:00Z' } }));
    try {
      useAppStore.setState({ ...fixture, initialized: true, language: 'en' });
      const html = renderToStaticMarkup(<MemoryRouter><AppMyWork /></MemoryRouter>);
      // My Work loads 50 cards at a time and says the total (P10.5).
      expect(html).toContain('Total: <bdi dir="auto">5629</bdi>');
      expect(html).toContain('Showing <bdi dir="auto">50</bdi>');
      expect((html.match(/<li class="my-work-card/g) ?? []).length).toBe(50);
    } finally { useAppStore.setState(original); }
  });
  it('chat list and new-chat client picker mount fifty and thirty rows respectively', () => {
    const fixture = clientPaginationFixture();
    const original = useAppStore.getState();
    fixture.records[fixture.model('chats').id] = fixture.records[fixture.model('clients').id]!.map((c, i) => ({ ...c, id: fixture.id(400000 + i), model_id: fixture.model('chats').id, data: { name: c.data.client_name, phone: c.data.phone_number, client_link: c.id, kind: 'private', status: 'open', last_message_at: '2026-10-07T09:00:00Z' } }));
    try {
      useAppStore.setState({ ...fixture, initialized: true, language: 'en' });
      // The list waits for access before it sorts chats (no counts that move); a system owner reads every client.
      useAccessStore.setState({ status: 'ready', me: { is_owner: true, workspaces: [] } as never });
      const chatHtml = renderToStaticMarkup(<MemoryRouter><ChatList selectedRecordId={null} /></MemoryRouter>);
      expect(chatHtml).toContain('Showing 1–50 of 11257');
      // One row per conversation (the design-standard rows are buttons marked data-chat-row).
      expect((chatHtml.match(/data-chat-row=/g) ?? []).length).toBe(50);
      const pickerHtml = renderToStaticMarkup(<ClientPicker onPick={() => {}} />);
      expect(pickerHtml).toContain('Showing 1–30 of 11257');
      expect((pickerHtml.match(/class="font-semibold text-sm text-charcoal truncate"/g) ?? []).length).toBe(30);
    } finally { useAppStore.setState(original); useAccessStore.setState({ status: 'idle', me: null }); }
  });

  it('«All» lists its chats while access still loads, with no counts that could move (review UI-2)', () => {
    const fixture = clientPaginationFixture();
    const original = useAppStore.getState();
    fixture.records[fixture.model('chats').id] = fixture.records[fixture.model('clients').id]!.slice(0, 3).map((c, i) => ({ ...c, id: fixture.id(500000 + i), model_id: fixture.model('chats').id, data: { name: c.data.client_name, phone: c.data.phone_number, client_link: c.id, kind: 'private', status: 'open', last_message_at: '2026-10-07T09:00:00Z' } }));
    try {
      useAppStore.setState({ ...fixture, initialized: true, language: 'en' });
      useAccessStore.setState({ status: 'loading', me: null });
      const html = renderToStaticMarkup(<MemoryRouter><ChatList selectedRecordId={null} /></MemoryRouter>);
      expect((html.match(/data-chat-row=/g) ?? []).length).toBe(3);
      expect(html).toContain('standard-tabs__count--pending');
      expect(html).not.toContain('Loading chats');
    } finally { useAppStore.setState(original); useAccessStore.setState({ status: 'idle', me: null }); }
  });

});
