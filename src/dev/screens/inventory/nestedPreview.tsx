import PartnerInventory, { type PartnerInventoryApi } from '@/pages/ProjectsInventory/PartnerInventory';
import type { PartnerObservation } from '@/lib/inventory/partnerCatalog';
import Modal from '@/components/ui/Modal';
import {Button} from '@/components/ui/standard/Button';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import { TaskPageBoundary } from '@/components/ui/standard/TaskPageHost';
import i18n from '@/lib/i18n';
import '@/brand.css';
/** DEV-only actual nested inventory UI; synthetic records and local commands, no business writes. */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { UnitPartsApiContext } from '@/lib/units/unitParts';
import { unitPartsStandIn } from '../unitparts/standIn';
import { BrowserRouter } from 'react-router-dom';
import { InventoryDateField, InventoryForm, InventorySelect, InventoryButton } from '@/pages/ProjectsInventory/InventoryControls';
import ReservationGates, { ReservationGateActionsContext, type ReservationGateActions } from '@/pages/ProjectsInventory/ReservationGates';
import { DealMoneyApiContext } from '@/lib/deals/money';
import { moneyApiOf, sampleMoney } from '../brokers/moneyFixture';
import { SmsDisabledError, type StaffSigningState } from '@/lib/reservations/signing';
import { installRecordFilesPreview } from '@/pages/Records/components/RecordFilesPanel';
import ReservationFilePreview from '@/pages/ProjectsInventory/ReservationFilePreview';
import CommercialPanel from '@/pages/ProjectsInventory/CommercialPanel';
import UnitsInventory from '@/pages/Projects/components/UnitsInventory';
import { TextField } from '@/components/ui/standard/Field';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { installAccessPreviewRpc } from '@/lib/access/client';
import { installInventoryPreviewRpc, useInventoryState } from '@/lib/inventory/client';
import { buildInventoryFixture } from './inventoryFixture';
import type { AppRecord } from '@/types';
import '@/index.css';
import '@/components/ui/standard/tokens.css';
if (!import.meta.env.DEV || supabase) throw new Error('Nested inventory fixtures require DEV and no database client.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'en' ? 'en' : 'ar', ar = language === 'ar';
void i18n.changeLanguage(language);
document.documentElement.lang = language; document.documentElement.dir = ar ? 'rtl' : 'ltr';
const nativeFetch = window.fetch.bind(window); window.fetch = (input, init) => { const url = new URL(input instanceof Request ? input.url : String(input), location.origin); if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) return Promise.reject(new Error('Nested fixtures block business traffic.')); return nativeFetch(input, init); };
const fixture = buildInventoryFixture(), model = (name: string) => fixture.models.find((entry) => entry.name === name)!;
const unit = fixture.records[model('units').id]![0]!, stamp = '2026-11-19T10:00:00.000Z';
const clients = Array.from({ length: 12 }, (_, n) => ({ id: `00000000-0000-4000-9000-${String(n + 1).padStart(12, '0')}`, model_id: model('clients').id, version: 1, data: { client_name: `TEST client ${n+1}` }, created_at: stamp, updated_at: stamp } as AppRecord));
fixture.records[model('clients').id] = clients;
fixture.access.model_grants.push({ ...fixture.access.model_grants[0]!, model: 'clients' });
fixture.access.workspaces[0]!.permissions['partner_inventory.manage'] = 'all';
const offer: AppRecord = { id: '00000000-0000-4000-9001-000000000001', model_id: model('offer_prices').id, version: Number(params.get('offer-version')) === 2 ? 2 : 1, data: { unit_id: unit.id, client_id: clients[0]!.id, sales_rep: fixture.currentUserId, offer_amount: 1000.25, offer_status: 'draft', offer_date: '2026-11-20', valid_until: '2026-11-27T20:37:00+03:00', terms: '', notes: '' }, created_at: stamp, updated_at: stamp };
fixture.records[offer.model_id] = [offer];
// ?money=1: a confirmed reservation whose client has paid, so cancelling it must decide on that money.
const paidReservation: AppRecord = { ...offer, id: 'd4', model_id: model('reservations').id, data: { unit_id: unit.id, client_id: clients[0]!.id, reservation_status: 'confirmed', reservation_number: 'TEST-R4', agreed_price: 1000000, reservation_amount: 20000, payment_status: 'paid', expires_at: '2026-12-30T20:37:00+03:00' } };
fixture.records[model('reservations').id] = params.get('money') ? [paidReservation] : [];
const moneyApi = moneyApiOf(sampleMoney([{ id: 'd4', unit: '21', status: 'confirmed' }]), { request: true, approve: true, pay: true }, async (work) => work());
const calls: Array<{ name: string; args: unknown }> = []; let actionRefused = false;
installAccessPreviewRpc(async (name) => name === 'app_access_me' ? fixture.access : []);
installRecordFilesPreview({ list: async () => [], types: async () => [] });
installInventoryPreviewRpc(async (name, args) => {
  calls.push({ name, args });
  if (name === 'app_inventory_action') {
    if (params.get('fail') === 'action' && !actionRefused) { actionRefused = true; throw new Error('SIMULATED private refusal 42501'); }
    if (args?.p_action === 'draft_offer' && args?.p_transaction === offer.id) {
      const payload = args.p_payload as Record<string, unknown>;
      if (String(payload.expected_version) !== String(offer.version)) throw new Error('version_conflict: TEST changed draft');
      offer.data = { ...offer.data, ...Object.fromEntries(['client_id','sales_rep','offer_amount','offer_date','valid_until','terms','notes'].filter(key=>key in payload).map(key=>[key,payload[key]])) };
      offer.version = (offer.version ?? 1) + 1; offer.updated_at = '2026-11-19T10:01:00.000Z';
    }
    if (args?.p_action === 'cancel_reservation') paidReservation.data = { ...paidReservation.data, reservation_status: 'cancelled' };
    return { transaction_id: offer.id };
  }
  if (name === 'app_inventory_snapshot_lean') return { records: fixture.snapshotRecords(), events: [], documents: [], discount_limit: 5, server_time: stamp };
  throw new Error('Unsupported synthetic inventory call.');
});
useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
useAppStore.setState({ initialized: true, models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles.map((profile) => ({ ...profile, is_admin: true })), currentUserId: fixture.currentUserId, authUid: fixture.currentUserId, previewProfileId: null, language } as never);
useInventoryState.setState({ ready: true, loading: false, error: null, refused: false, events: [], documents: [], discountLimit: 5, serverTime: stamp });
let partnerSaved = false; const partnerFailures = new Set<string>();
let partnerRows: PartnerObservation[] = Array.from({ length: 27 }, (_, n) => ({ supplier: `TEST supplier ${n+1}`, supplier_key: `SUP-${n+1}`, project_code: 'TEST-P', unit_code: `U-${n+1}`, source_note: 'TEST supplier report', observed_at: '2026-11-19T17:37:00.000Z', availability: n === 0 ? 'available' : 'unknown', price_sar: n === 0 ? 1234.25 : null }));
const partnerOperation = async (action: string, args: unknown) => { calls.push({ name: action, args }); await new Promise((resolve) => setTimeout(resolve, 200)); if (params.get('fail')?.split(',').includes(action) && (!params.get('after') || partnerSaved) && !partnerFailures.has(action)) { partnerFailures.add(action); throw Object.assign(new Error('SIMULATED private partner refusal 42501'), { code: action === 'partner.save' ? 'WS409' : 'NETWORK' }); } };
const partnerApi: PartnerInventoryApi = {
  read: async (offset, pageSize) => { await partnerOperation('partner.read', { offset, pageSize }); return partnerRows.slice(offset, offset + pageSize + 1); },
  save: async (observation) => { await partnerOperation('partner.save', observation); partnerSaved = true; partnerRows = [observation, ...partnerRows]; },
};
let signedReads = 0;
const viewFile = async () => { signedReads++; if (signedReads === 1) throw new Error('SIMULATED private signed-url refusal 42501'); return { url: '/fixture/nested-readable.pdf', mime_type: 'application/pdf' }; };
Object.assign(window, { inventoryNestedCalls: calls, inventoryNestedSignedReads: () => signedReads,
  inventoryNestedRevoke: () => { useAppStore.setState({ profiles: fixture.profiles.map((profile) => ({ ...profile, is_admin: false })) }); useAccessStore.setState({ me: { ...fixture.access, workspaces: fixture.access.workspaces.map((workspace) => ({ ...workspace, permissions: {} })) } }); },
  inventoryNestedSwitchActor: () => useAppStore.setState({ currentUserId: '00000000-0000-4000-9002-000000000002', authUid: '00000000-0000-4000-9002-000000000002' }),
});
const gateRecord: AppRecord = { ...offer, id: 'TEST-reservation', model_id: model('reservations').id, data: { reservation_status: params.get('refund') ? 'cancelled' : 'draft', reservation_number: 'TEST-R', reservation_amount: 1000.25, sales_rep: 'TEST-another-agent', sent_at: stamp, client_signed_at: stamp, payment_evidence_file_id: 'TEST-receipt', payment_method: '', reservation_date: stamp } };
let gateData = { ...gateRecord.data }, gateWrote = false;
const gateFailures = new Set<string>();
const gateOperation = async (name: string, args: unknown) => {
  calls.push({ name, args }); await new Promise((resolve) => setTimeout(resolve, 200));
  if (params.get('fail')?.split(',').includes(name) && (!params.get('after') || gateWrote) && !gateFailures.has(name)) {
    gateFailures.add(name); throw new Error('SIMULATED private gate failure 42501 details');
  }
};
const gateState = (): StaffSigningState => ({ events: [], document_hash: 'TEST-only-hash', data: gateData, document: null, link: { created_at: stamp, phone_masked: 'TEST masked phone', last_code_at: null, verified_at: null }, signatures: [], signed_copy: gateData.reservation_status === 'confirmed' ? { file_id: 'TEST-signed', created_at: stamp } : null, company_signature_ready: true, held: false });
const gateActions: ReservationGateActions = {
  run: async (name, id, payload) => { await gateOperation(`gate:${name}`, { id, payload }); gateWrote = true; if (name === 'set_payment_method') gateData = { ...gateData, payment_method: payload?.payment_method }; if (name === 'confirm_reservation') gateData = { ...gateData, reservation_status: 'confirmed' }; },
  listFiles: async () => { await gateOperation('gate.files', {}); return [{ id: 'TEST-receipt', name: 'TEST receipt.pdf', mime: 'application/pdf' }]; },
  staff: async <T,>(name: string, id: string, payload?: Record<string, unknown>) => { await gateOperation(`gate.${name}`, { id, payload }); if (name === 'revoke_link') gateWrote = true; return gateState() as T; },
  sms: async () => { await gateOperation('gate.sms', {}); throw new SmsDisabledError(); },
  viewFile: async () => ({ url: '/fixture/nested-readable.pdf', mime_type: 'application/pdf' }),
};
function GatePreview() {
  const can = useAppStore((state) => state.profiles.some((profile) => profile.is_admin));
  return <ReservationGateActionsContext.Provider value={gateActions}><ReservationGates reservation={gateRecord} isAr={ar} canAct={can} canConfirm={can} busy={false} run={gateActions.run} /></ReservationGateActionsContext.Provider>;
}
function Controls() {
  const [choice, setChoice] = useState(params.has('unavailable') ? '00000000-0000-4000-9000-000000000099' : ''), [date, setDate] = useState(''), [appointment, setAppointment] = useState(''), [amount, setAmount] = useState(''), [saved, setSaved] = useState('');
  return <InventoryForm className="grid gap-4" onSubmit={(data) => setSaved(JSON.stringify(Object.fromEntries(data)))}>
    <InventorySelect label={ar ? 'العميل' : 'Client'} name="client" required value={choice} onChange={(e) => setChoice(e.target.value)}><option value="">{ar ? 'اختر العميل' : 'Choose client'}</option>{clients.map((client, index) => <option value={client.id} key={client.id} disabled={index===10}>TEST client {index+1}</option>)}</InventorySelect>
    <TextField label={ar ? 'المبلغ' : 'Amount'} name="amount" type="number" required value={amount} onChange={setAmount} min={0} step="0.01" />
    <InventoryDateField label={ar ? 'التاريخ' : 'Date'} name="date" value={date} onChange={setDate} required />
    <InventoryDateField label={ar ? 'الموعد' : 'Appointment'} name="appointment" value={appointment} onChange={setAppointment} required withTime />
    <InventoryButton tone="main">{ar ? 'حفظ' : 'Save'}</InventoryButton><output style={{ overflowWrap: "anywhere", minWidth: 0 }}>{saved}</output>
  </InventoryForm>;
}
function LegacyModalCase(){const [open,setOpen]=useState(false),[note,setNote]=useState(''),[day,setDay]=useState('2026-11-20');return <><Button onClick={()=>setOpen(true)}>{ar?'فتح المهمة التجريبية':'Open TEST task'}</Button><Button tone="quiet">{ar?'خارج النافذة':'Outside modal'}</Button><Modal open={open} title={ar?'المهمة التجريبية':'TEST task'} onClose={()=>setOpen(false)} footer={<Button tone="secondary" onClick={()=>setOpen(false)}>{ar?'رجوع':'Back'}</Button>}><TextField label={ar?'ملاحظة تجريبية':'TEST note'} value={note} onChange={setNote}/><DatePicker label={ar?'موعد تجريبي':'TEST date'} value={day} onChange={setDay} allowPast/></Modal></>;}
function HostedUnits() { const [open,setOpen]=useState(true);return <Modal open={open} onClose={()=>setOpen(false)} title={ar?'وحدات المشروع التجريبي':'TEST project units'} maxWidth="max-w-6xl"><UnitsInventory isAr={ar}/></Modal>; }
function Preview() { const partnerCanManage = useAppStore((state) => state.profiles.some((profile) => profile.is_admin)); return <BrowserRouter><TaskPageBoundary><main className="inventory-commercial" style={{ maxWidth: 1050, padding: 20, marginInline: 'auto' }}><h1>{ar ? 'معاينة المخزون التجريبية' : 'TEST nested inventory'}</h1>
  {params.get('case')==='legacy-modal'?<LegacyModalCase/>:params.get('case') === 'gates' ? <GatePreview /> : params.get('case') === 'partner' ? <PartnerInventory isAr={ar} canManage={partnerCanManage} api={partnerApi} /> : params.get('case') === 'file' ? <ReservationFilePreview fileId="TEST-file" name="TEST original reservation PDF" viewLabel={ar ? 'عرض الملف' : 'View file'} isAr={ar} view={viewFile} />
    : params.get('case') === 'commercial' ? <DealMoneyApiContext.Provider value={moneyApi}><CommercialPanel unit={unit} isAr={ar} /></DealMoneyApiContext.Provider> : params.get('case') === 'units' ? params.get('host') === 'modal' ? <HostedUnits/> : <UnitsInventory isAr={ar} /> : <Controls />}
</main></TaskPageBoundary></BrowserRouter>; }
// The unit window's strip reads a stand-in (no network), so the window shows as it does in the app.
const unitParts = unitPartsStandIn(ar ? 'ar' : 'en');
(window as unknown as { unitPartsViews: string[] }).unitPartsViews = unitParts.views;
createRoot(document.getElementById('root')!).render(<UnitPartsApiContext.Provider value={unitParts}><Preview /></UnitPartsApiContext.Provider>);
