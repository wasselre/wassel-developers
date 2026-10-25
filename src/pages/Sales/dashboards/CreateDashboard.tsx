/**
 * «لوحة جديدة» (owner request, 25 October 2026; docs/sales/dashboard-creation.md):
 * choose the type, answer its few questions, tick the blocks. The dashboard is
 * created at once and opens in «لوحاتي».
 */
import { useMemo, useState } from 'react';
import { BadgeDollarSign, Headphones, LayoutGrid, Megaphone, TrendingUp, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { DashboardOptions, DashboardsApi } from '@/lib/dashboards/client';
import { BLOCKS, DASH_TYPES, defaultSettings, newBlocks, type BlockDef, type BlockItem, type BlockKey, type DashSettings, type DashType, type Filter } from '@/lib/dashboards/blocks';
import { BlockPicker, SettingsForm, useAdCampaigns } from './BlockLibrary';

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

export default function CreateDashboard({ api, options, available, onCreate, onCancel }: {
  api: DashboardsApi; options: DashboardOptions | null; available: (b: BlockDef) => boolean;
  onCreate: (name: string, items: BlockItem[], settings: DashSettings) => Promise<void>; onCancel: () => void;
}) {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [type, setType] = useState<DashType | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<DashSettings>({});
  const [picked, setPicked] = useState<Set<BlockKey>>(new Set());
  const [busy, setBusy] = useState(false);
  const campaigns = useAdCampaigns(api, type === 'marketing');
  const choose = (k: DashType) => {
    setType(k); setName(isAr ? NAMES[k][1] : NAMES[k][0]); setSettings(defaultSettings(k));
    setPicked(new Set(BLOCKS.filter((b) => b.starter && b.segment === k && available(b)).map((b) => b.key)));
    setStep(2);
  };
  const toggleBlock = (k: BlockKey) => setPicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const steps = useMemo(() => [t('Type', 'النوع'), t('Settings', 'الإعدادات'), t('Blocks', 'البطاقات')], [isAr]); // eslint-disable-line react-hooks/exhaustive-deps
  const create = async () => {
    if (!type || !picked.size || !name.trim()) return;
    setBusy(true);
    try { await onCreate(name.trim(), newBlocks([...picked]), settings); } finally { setBusy(false); }
  };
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
        : <p className="text-sm text-charcoal/60">{t('Nothing to set up front: each block follows the dashboard’s period, and any block can get its own filter later.', 'لا شيء تضبطه الآن: كل بطاقة تتبع فترة اللوحة، ويمكن إعطاء أي بطاقة فلتراً خاصاً لاحقاً.')}</p>}
      <p className="text-xs text-charcoal/55">{t('These filters belong to the dashboard and apply to every block; you can change them on the dashboard at any time.', 'هذه الفلاتر للوحة كلها وتنطبق على كل بطاقة، ويمكنك تغييرها من اللوحة في أي وقت.')}</p>
    </div>}

    {step === 3 && type && <div className="space-y-2">
      <p className="text-sm text-charcoal/70">{t('Tick what to show. You can add or remove blocks later the same way.', 'اختر ما تريد عرضه. يمكنك إضافة البطاقات أو إزالتها لاحقاً بالطريقة نفسها.')}</p>
      <BlockPicker type={type} selected={picked} onToggle={toggleBlock} available={available} full={picked.size >= MAX_ITEMS} />
    </div>}

    {step > 1 && <div className="flex flex-wrap items-center gap-2 border-t border-sand/50 pt-3">
      <button type="button" className="rounded-xl px-3 py-2 border border-sand text-sm" onClick={() => setStep(step === 3 ? 2 : 1)}>{t('Back', 'رجوع')}</button>
      {step === 2 && <button type="button" disabled={!name.trim()} className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm disabled:opacity-50" onClick={() => setStep(3)}>{t('Next: choose blocks', 'التالي: اختيار البطاقات')}</button>}
      {step === 3 && <button type="button" disabled={!picked.size || busy || !name.trim()} className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm disabled:opacity-50" onClick={() => void create()}>
        {busy ? t('Creating…', 'جارٍ الإنشاء…') : t(`Create (${picked.size} blocks)`, `إنشاء اللوحة (${picked.size.toLocaleString('ar-SA')} بطاقة)`)}</button>}
      {step === 3 && !picked.size && <span className="text-xs text-charcoal/55">{t('Tick at least one block.', 'اختر بطاقة واحدة على الأقل.')}</span>}
    </div>}
  </section>;
}
