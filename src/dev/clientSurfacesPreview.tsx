import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import ChatList from '@/pages/Chats/components/ChatList';
import ClientPicker from '@/pages/Chats/components/ClientPicker';
import LookupCombobox from '@/pages/Records/components/LookupCombobox';
import RelatedModelTable from '@/pages/Records/components/RelatedModelTable';
import TableView from '@/pages/Records/components/TableView';
import FieldFilterPopover from '@/pages/Records/components/FieldFilterPopover';
import FieldValueInput from '@/pages/Workflow/components/FieldValueInput';
import ScopeConditionEditor from '@/pages/Settings/components/ScopeConditionEditor';
import ReservationTool from '@/components/ReservationTool';
import AlkhoyoolMyWork from '@/pages/Sales/AlkhoyoolMyWork';
import AlkhoyoolOverview from '@/pages/Sales/AlkhoyoolOverview';
import { clientPaginationFixture } from './clientPaginationFixture';
import type { ScopeFilterCondition } from '@/types';
import type { AdhocFieldFilter } from '@/lib/adhocFilterUtils';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');
const fixture = clientPaginationFixture();
fixture.records[fixture.model('followups').id] = fixture.records[fixture.model('followups').id]!.map(r => ({ ...r, data: { ...r.data, scheduled_datetime: '2020-01-01T06:00:00Z' } }));
fixture.records[fixture.model('chats').id] = fixture.records[fixture.model('clients').id]!.map((c, i) => ({ ...c, id: fixture.id(400000 + i), model_id: fixture.model('chats').id, data: { name: c.data.client_name, phone: c.data.phone_number, client_link: c.id, last_message_at: '2026-10-07T09:00:00Z', kind: 'private', status: 'open', last_message_flow: 'in' } }));
const lookup = fixture.model('followups').schema.sections.flatMap(s => s.fields).find(f => f.name === 'client_id')!;
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname.startsWith('/api/')) return Promise.resolve(new Response(JSON.stringify({ changes: [], registrations: [], events: [], messages: [] }), { headers: { 'Content-Type': 'application/json' } }));
  if (url.origin !== location.origin) return Promise.reject(new Error('Synthetic preview blocks remote requests.'));
  return originalFetch(input, init);
};
useAppStore.setState({ initialized: true, models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
  currentUserId: fixture.currentUserId, language: 'en',
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'Synthetic preview: writes disabled.' }),
  loadChatsFromHaberchat: async () => {}, subscribeToAllChats: () => {}, unsubscribeFromAllChats: () => {} });
const disabledActions = { generate: async () => { throw new Error('Synthetic writes disabled.'); }, preserve: async () => { throw new Error('Synthetic writes disabled.'); } };
function Preview() {
  const language = useAppStore(s => s.language);
  const [tab, setTab] = useState('Fields');
  const [single, setSingle] = useState<string | string[] | undefined>();
  const [multi, setMulti] = useState<string | string[] | undefined>(fixture.records[fixture.model('clients').id]!.slice(-45).map(r => r.id));
  const [workflow, setWorkflow] = useState<unknown>('');
  const [conditions, setConditions] = useState<ScopeFilterCondition[]>([{ id: 'scope-preview', field: { kind: 'field', field_id: lookup.id }, operator: 'equals', source: { kind: 'literal', value: '' } }]);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [filter, setFilter] = useState<AdhocFieldFilter>();
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, [language]);
  return <HashRouter><div className="bg-chocolate px-4 py-3 text-white">LOCAL PREVIEW · 11,257 SYNTHETIC CLIENTS · NO LIVE ACTIONS
    <div className="flex flex-wrap gap-4 mt-3">{['Fields', 'Related records', 'Work queue', 'Overview', 'Reservation', 'Chats', 'Chat client picker'].map(t => <button key={t} onClick={() => setTab(t)}>{t}</button>)}<button onClick={() => useAppStore.setState(s => ({ language: s.language === 'ar' ? 'en' : 'ar' }))}>العربية / English</button></div></div>
    <main className="p-6 max-w-6xl mx-auto">
      {tab === 'Fields' && <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        <section aria-label="Single client"><h2>Single client</h2><LookupCombobox lookupModelId={fixture.model('clients').id} lookupDisplayField="client_name" value={single} onChange={setSingle} disableCreate placeholder="Single client search" /></section>
        <section aria-label="Multiple clients"><h2>Multiple clients · 45 saved selections</h2><LookupCombobox lookupModelId={fixture.model('clients').id} lookupDisplayField="client_name" value={multi} onChange={setMulti} isMulti disableCreate placeholder="Multiple client search" /></section>
        <section aria-label="Workflow client"><h2>Workflow client</h2><FieldValueInput field={lookup} value={workflow} onChange={setWorkflow} /></section>
        <section aria-label="Permission client"><h2>Permission client condition</h2><ScopeConditionEditor model={fixture.model('followups')} conditions={conditions} onChange={setConditions} /></section>
        <section aria-label="Client filter"><h2>Client filter</h2><button className="alk-secondary" onClick={e => setAnchor(e.currentTarget)}>Open client filter</button>{anchor && <FieldFilterPopover anchorEl={anchor} field={lookup} value={filter} onChange={setFilter} onClose={() => setAnchor(null)} />}</section>
        <section aria-label="Inline client"><h2>Inline table client</h2><TableView model={fixture.model('followups')} records={[{ ...fixture.records[fixture.model('followups').id]![0]!, data: { client_id: '' } }]} onRowClick={() => {}} onDelete={() => {}} /></section>
      </div>}
      {tab === 'Chats' && <div className="h-[700px]"><ChatList selectedRecordId={null} /></div>}
      {tab === 'Chat client picker' && <ClientPicker onPick={() => {}} />}
      {tab === 'Related records' && <RelatedModelTable model={fixture.model('clients')} matches={fixture.records[fixture.model('clients').id]!} isAr={language === 'ar'} />}
      {tab === 'Work queue' && <AlkhoyoolMyWork />}
      {tab === 'Overview' && <AlkhoyoolOverview />}
      {tab === 'Reservation' && <ReservationTool clientId={fixture.records[fixture.model('clients').id]!.slice(-1)[0]!.id} onClose={() => setTab('Fields')} actions={disabledActions} />}
    </main></HashRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
