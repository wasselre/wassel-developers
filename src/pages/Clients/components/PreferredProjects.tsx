import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, ChevronDown } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanEditRecord } from '@/hooks/usePermission';
import { CLIENT_OPTION_STATUS_META, updateOptionStatus, type ClientOptionStatus } from '@/lib/matching/clientOptions';
import type { AppModel, AppRecord } from '@/types';
import MainProjectInterest from '@/pages/Sales/components/MainProjectInterest';
import AddOptionModal from './AddOptionModal';
import ClientOptionsTab from './tabs/ClientOptionsTab';

function OptionRow({ option, model, isAr, canEdit }: { option: AppRecord; model: AppModel; isAr: boolean; canEdit: boolean }) {
  const addToast = useAppStore(s => s.addToast);
  const editable = useCanEditRecord(model, option) && canEdit;
  const [busy, setBusy] = useState(false);
  const status = String(option.data.status ?? 'suitable') as ClientOptionStatus;
  const meta = CLIENT_OPTION_STATUS_META[status];
  const source = option.data.source_type === 'unit' ? 'units' : option.data.source_type === 'market_listing' ? 'market_listings' : 'all_projects';
  const update = async (value: ClientOptionStatus) => {
    if (!editable || busy) return;
    setBusy(true);
    try {
      const result = await updateOptionStatus(option.id, value);
      addToast(result.ok ? (result.status === 'queued' ? (isAr ? 'حُفظ محلياً — بانتظار المزامنة.' : 'Saved locally — awaiting sync.') : (isAr ? 'تم تحديث الاهتمام.' : 'Interest updated.')) : (isAr ? 'تعذر تحديث الاهتمام.' : 'Could not update interest.'), result.ok ? result.status === 'queued' ? 'info' : 'success' : 'error');
    } catch { addToast(isAr ? 'تعذر تحديث الاهتمام.' : 'Could not update interest.', 'error'); }
    finally { setBusy(false); }
  };
  return <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sand/40 p-3">
    <div className="min-w-0 flex-1">
      <Link className="text-sm font-bold text-chocolate hover:underline" to={`/model/${source}/${String(option.data.source_id)}`}>{String(option.data.source_name || (isAr ? 'خيار بدون اسم' : 'Unnamed option'))}</Link>
      <p className="mt-1 text-xs text-charcoal/50">{option.data.source_type === 'unit' ? (isAr ? 'وحدة' : 'Unit') : option.data.source_type === 'market_listing' ? (isAr ? 'إعلان سوق' : 'Market listing') : (isAr ? 'مشروع' : 'Project')}</p>
    </div>
    {editable && ['suitable', 'presented', 'interested', 'not_interested'].includes(status) ? <select className="form-input w-auto max-w-full text-xs" aria-label={isAr ? `اهتمام العميل: ${option.data.source_name}` : `Client interest: ${option.data.source_name}`} disabled={busy} value={status} onChange={e => void update(e.target.value as ClientOptionStatus)}>
      {(['suitable', 'presented', 'interested', 'not_interested'] as const).map(value => <option key={value} value={value}>{isAr ? CLIENT_OPTION_STATUS_META[value].ar : CLIENT_OPTION_STATUS_META[value].en}</option>)}
    </select> : <span className="rounded-full px-2.5 py-1 text-xs font-bold" style={{ color: meta?.color, background: `${meta?.color ?? '#8E4E3A'}14` }}>{meta ? isAr ? meta.ar : meta.en : status}</span>}
  </li>;
}

export default function PreferredProjects({ client, isAr, canEdit, openDetails = false }: { client: AppRecord; isAr: boolean; canEdit: boolean; openDetails?: boolean }) {
  const models = useAppStore(s => s.models);
  const records = useAppStore(s => s.records);
  const [adding, setAdding] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [detailed, setDetailed] = useState(openDetails);
  const model = models.find(m => m.name === 'client_property_options');
  const options = model ? (records[model.id] ?? []).filter(r => r.data.client_id === client.id) : [];
  const inactive = options.filter(r => ['eliminated', 'not_interested', 'closed'].includes(String(r.data.status)));
  const visible = options.filter(r => showInactive || !inactive.includes(r));
  return <section id="profile-options" className="card p-5">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-bold text-chocolate">{isAr ? 'المشاريع والوحدات المفضلة' : 'Preferred projects and units'}</h2>
      {canEdit && model && <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-copper/10 px-3 py-2 text-xs font-bold text-copper"><Plus size={14} />{isAr ? 'إضافة مشروع أو وحدة' : 'Add project or unit'}</button>}
    </div>
    <MainProjectInterest client={client} canEdit={canEdit} />
    <p className="my-3 text-xs leading-relaxed text-charcoal/50">{isAr ? 'تم العرض تعني أننا أرسلنا الخيار؛ مهتم تعني أن العميل أبدى اهتمامه.' : 'Presented means we sent the option; Interested means the client expressed interest.'}</p>
    {visible.length && model ? <ul className="space-y-2">{visible.map(option => <OptionRow key={option.id} option={option} model={model} isAr={isAr} canEdit={canEdit} />)}</ul> : <p className="rounded-xl bg-cream/60 p-4 text-sm text-charcoal/50">{isAr ? 'لا توجد خيارات نشطة محفوظة.' : 'No active options saved.'}</p>}
    {inactive.length > 0 && <button type="button" className="mt-3 text-xs font-semibold text-copper" onClick={() => setShowInactive(!showInactive)}>{showInactive ? (isAr ? 'إخفاء الخيارات السابقة' : 'Hide previous options') : (isAr ? `الخيارات السابقة (${inactive.length})` : `Previous options (${inactive.length})`)}</button>}
    <div className="mt-4 border-t border-sand/40 pt-3">
      <button type="button" aria-expanded={detailed} onClick={() => setDetailed(!detailed)} className="inline-flex items-center gap-1 text-xs font-semibold text-charcoal/60"><ChevronDown size={14} className={detailed ? 'rotate-180' : ''} />{isAr ? 'تفاصيل الخيارات وإدارتها' : 'Option details and management'}</button>
      {detailed && <div className="mt-4"><ClientOptionsTab client={client} isAr={isAr} canEdit={canEdit} /></div>}
    </div>
    {adding && <AddOptionModal clientId={client.id} isAr={isAr} onClose={() => setAdding(false)} />}
  </section>;
}
