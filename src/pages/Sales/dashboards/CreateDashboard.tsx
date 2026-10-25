/**
 * «لوحة جديدة» (owner request, 25 October 2026; docs/sales/dashboard-creation.md):
 * choose the type, answer its few questions, tick the blocks, then see the
 * dashboard as it will look and edit any card before creating it. The
 * dashboard opens in «لوحاتي».
 */
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, BadgeDollarSign, Headphones, LayoutGrid, Megaphone, Pencil, Trash2, TrendingUp, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { DashboardOptions, DashboardsApi } from '@/lib/dashboards/client';
import {
  BLOCKS, DASH_TYPES, defaultSettings, filtersOf, syncBlocks, type BlockDef, type BlockItem, type BlockKey, type DashSettings, type DashType, type Filter,
} from '@/lib/dashboards/blocks';
import { BlockEditor, BlockPicker, SettingsForm, useAdCampaigns } from './BlockLibrary';

const ICONS = { sales: TrendingUp, marketing: BadgeDollarSign, broadcasts: Megaphone, service: Headphones, mixed: LayoutGrid } as const;
/** What each type asks before its blocks; a mixed dashboard asks nothing up front. */
export const TYPE_FILTERS: Record<DashType, Filter[]> = {
  sales: ['period', 'audience', 'owners'], marketing: ['period', 'campaign'], broadcasts: ['period', 'broadcasts'], service: ['period'], mixed: [],
};
const NAMES: Record<DashType, [string, string]> = {
  sales: ['Sales dashboard', 'لوحة المبيعات'], marketing: ['Marketing dashboard', 'لوحة التسويق'], broadcasts: ['Broadcasts dashboard', 'لوحة البث'],
  service: ['Customer service dashboard', 'لوحة خدمة العملاء'], mixed: ['My dashboard', 'لوحتي'],
};
const MAX_ITEMS = 24;

export default function CreateDashboard({ api, options, available, renderBlock, onCreate, onCancel }: {
  api: DashboardsApi; options: DashboardOptions | null; available: (b: BlockDef) => boolean;
  /** A card as the dashboard will show it, with these settings. */
  renderBlock: (item: BlockItem, settings: DashSettings, actions: ReactNode) => ReactNode;
  onCreate: (name: string, items: BlockItem[], settings: DashSettings) => Promise<void>; onCancel: () => void;
}) {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [type, setType] = useState<DashType | null>(null);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<DashSettings>({});
  const [picked, setPicked] = useState<Set<BlockKey>>(new Set());
  const [items, setItems] = useState<BlockItem[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const campaigns = useAdCampaigns(api, type === 'marketing' || step === 4);
  const choose = (k: DashType) => {
    setType(k); setName(isAr ? NAMES[k][1] : NAMES[k][0]); setSettings(defaultSettings(k)); setItems([]);
    setPicked(new Set(BLOCKS.filter((b) => b.starter && b.segment === k && available(b)).map((b) => b.key)));
    setStep(2);
  };
  const toggleBlock = (k: BlockKey) => setPicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const review = () => { setItems((cur) => syncBlocks(cur, [...picked])); setEditing(null); setStep(4); };
  const move = (i: number, by: -1 | 1) => setItems((cur) => { const n = [...cur]; const j = i + by; if (j < 0 || j >= n.length) return cur; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const drop = (id: string) => setItems((cur) => { const n = cur.filter((x) => x.id !== id); setPicked(new Set(n.map((x) => x.block))); return n; });
  const steps = useMemo(() => [t('Type', 'النوع'), t('Settings', 'الإعدادات'), t('Blocks', 'البطاقات'), t('Review and edit', 'المراجعة والتعديل')], [isAr]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = async () => {
    const chosen = step === 4 ? items : syncBlocks(items, [...picked]);
    if (!type || !chosen.length || !name.trim()) return;
    setBusy(true);
    try { await onCreate(name.trim(), chosen, settings); } finally { setBusy(false); }
  };
  const count = step === 4 ? items.length : picked.size;
  const createLabel = busy ? t('Creating…', 'جارٍ الإنشاء…') : t(`Create (${count} blocks)`, `إنشاء اللوحة (${count.toLocaleString('ar-SA')} بطاقة)`);
  const reviewFilters = filtersOf(items);
  return <section className="rounded-2xl border-2 border-copper/30 bg-white p-4 sm:p-5 space-y-4" aria-label={t('New dashboard', 'لوحة جديدة')}>
    <div className="flex items-center gap-3">
      <h3 className="text-lg font-bold text-chocolate">{t('New dashboard', 'لوحة جديدة')}</h3>
      <ol className="hidden sm:flex items-center gap-1.5 text-xs text-charcoal/55">{steps.map((s, i) => <li key={s} className={`rounded-full px-2.5 py-0.5 ${step === i + 1 ? 'bg-copper/15 text-copper font-semibold' : ''}`}>{`${i + 1}. ${s}`}</li>)}</ol>
      <button type="button" className="ms-auto p-1 text-charcoal/55" aria-label={t('Close', 'إغلاق')} onClick={onCancel}><X size={18} /></button>
    </div>

    {step === 1 && <div className="space-y-2">
      <p className="text-sm text-charcoal/70">{t('What is this dashboard about?', 'عن ماذا هذه اللوحة؟')}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">{DASH_TYPES.map((d) => { const Icon = ICONS[d.key]; return <button key={d.key} type="button" onClick={() => choose(d.key)}
        className={`rounded-xl border p-3 text-start space-y-1.5 hover:border-copper hover:bg-copper/5 ${type === d.key ? 'border-copper bg-copper/5' : 'border-sand'}`}>
        <Icon size={20} className="text-copper" /><b className="block text-chocolate">{isAr ? d.ar : d.en}</b>
        <span className="block text-xs text-charcoal/60 leading-snug">{isAr ? d.aboutAr : d.aboutEn}</span></button>; })}</div>
    </div>}

    {step === 2 && type && <div className="space-y-4">
      <label className="grid gap-1 max-w-md"><span className="text-sm font-semibold text-chocolate">{t('Name', 'الاسم')}</span>
        <input className="form-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
      {TYPE_FILTERS[type].length ? <SettingsForm layout="form" settings={settings} onChange={setSettings} filters={TYPE_FILTERS[type]} options={options} campaigns={campaigns} />
        : <p className="text-sm text-charcoal/60">{t('Nothing to set up front: each block follows the dashboard’s period, and any card can get its own filter when you edit it.', 'لا شيء تضبطه الآن: كل بطاقة تتبع فترة اللوحة، ويمكن إعطاء أي بطاقة فلتراً خاصاً عند تعديلها.')}</p>}
      <p className="text-xs text-charcoal/55">{t('These filters belong to the dashboard and apply to every block; you can change them on the dashboard at any time.', 'هذه الفلاتر للوحة كلها وتنطبق على كل بطاقة، ويمكنك تغييرها من اللوحة في أي وقت.')}</p>
    </div>}

    {step === 3 && type && <div className="space-y-2">
      <p className="text-sm text-charcoal/70">{t('Tick what to show. Next you will see the dashboard and can edit each card.', 'اختر ما تريد عرضه. بعدها سترى اللوحة ويمكنك تعديل كل بطاقة.')}</p>
      <BlockPicker type={type} selected={picked} onToggle={toggleBlock} available={available} full={picked.size >= MAX_ITEMS} />
    </div>}

    {step === 4 && type && <div className="space-y-3">
      <p className="text-sm text-charcoal/70">{t('This is your dashboard as it will look, with real numbers. Edit any card (its name, what it shows, its own filter), reorder or remove it, then create the dashboard.',
        'هذه لوحتك كما ستظهر، بأرقام حقيقية. عدّل أي بطاقة (اسمها، وماذا تعرض، وفلترها الخاص)، أو رتّبها، أو احذفها، ثم أنشئ اللوحة.')}</p>
      {!!reviewFilters.length && <div className="rounded-xl border border-sand bg-cream/40 p-3 space-y-2">
        <p className="text-xs font-semibold text-charcoal/70">{t('Dashboard filters: every card follows them unless it has its own', 'فلاتر اللوحة: تتبعها كل البطاقات إلا ما له فلتر خاص')}</p>
        <SettingsForm settings={settings} onChange={setSettings} filters={reviewFilters} options={options} campaigns={campaigns} />
      </div>}
      <div className="grid gap-4 lg:grid-cols-2">{items.map((it, i) => {
        const open = editing === it.id;
        const actions = <>
          <button type="button" aria-label={t('Edit', 'تعديل')} title={t('Edit', 'تعديل')} className={open ? 'text-copper' : ''} onClick={() => setEditing(open ? null : it.id)}><Pencil size={14} /></button>
          <button type="button" aria-label={t('Move up', 'إلى الأعلى')} disabled={i === 0} className="disabled:opacity-30" onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
          <button type="button" aria-label={t('Move down', 'إلى الأسفل')} disabled={i === items.length - 1} className="disabled:opacity-30" onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
          <button type="button" aria-label={t('Remove', 'حذف')} onClick={() => drop(it.id)}><Trash2 size={14} /></button></>;
        return <Fragment key={it.id}>
          {open && <BlockEditor item={it} settings={settings} options={options} campaigns={campaigns}
            onApply={(n) => setItems((cur) => cur.map((x) => (x.id === n.id ? n : x)))} onClose={() => setEditing(null)} />}
          {renderBlock(it, settings, actions)}
        </Fragment>;
      })}</div>
      {!items.length && <p className="text-sm text-charcoal/55">{t('No cards left. Go back to tick some.', 'لم تبقَ بطاقات. ارجع لاختيار بعضها.')}</p>}
    </div>}

    {step > 1 && <div className="flex flex-wrap items-center gap-2 border-t border-sand/50 pt-3">
      <button type="button" className="rounded-xl px-3 py-2 border border-sand text-sm" onClick={() => setStep(step === 4 ? 3 : step === 3 ? 2 : 1)}>{t('Back', 'رجوع')}</button>
      {step === 2 && <button type="button" disabled={!name.trim()} className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm disabled:opacity-50" onClick={() => setStep(3)}>{t('Next: choose blocks', 'التالي: اختيار البطاقات')}</button>}
      {step === 3 && <button type="button" disabled={!picked.size} className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm disabled:opacity-50" onClick={review}>{t('Next: review and edit the cards', 'التالي: مراجعة البطاقات وتعديلها')}</button>}
      {(step === 3 || step === 4) && <button type="button" disabled={!count || busy || !name.trim()}
        className={`rounded-xl px-4 py-2 font-semibold text-sm disabled:opacity-50 ${step === 4 ? 'bg-copper text-white' : 'border border-copper/40 text-copper'}`} onClick={() => void create()}>{createLabel}</button>}
      {(step === 3 || step === 4) && !count && <span className="text-xs text-charcoal/55">{t('Choose at least one block.', 'اختر بطاقة واحدة على الأقل.')}</span>}
    </div>}
  </section>;
}
