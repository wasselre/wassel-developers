/** The original four-step dashboard creation model, in the owning Home page's task slot. */
import { Fragment, type ReactNode, useState } from 'react';
import { ArrowDown, ArrowUp, BadgeDollarSign, Headphones, LayoutGrid, Pencil, Trash2, TrendingUp } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { userFacingMessage } from '@/components/ui/standard/UserFacingError';
import { useAppStore } from '@/stores/appStore';
import type { DashboardOptions, DashboardsApi } from '@/lib/dashboards/client';
import { BLOCKS, DASH_TYPES, defaultSettings, blockDef, filtersOf, syncBlocks, type BlockDef, type BlockItem, type BlockKey, type DashSettings, type DashType, type Filter } from '@/lib/dashboards/blocks';
import { BlockEditor, BlockPicker, SettingsForm, useAdCampaigns } from './BlockLibrary';
import { DashboardOutcome, useDashboardSession } from './DashboardSession';
import { useDashboardPrivate } from './dashboardPrivate';
import { useDashboardReturn } from './dashboardReturn';

const ICONS = { sales: TrendingUp, marketing: BadgeDollarSign, service: Headphones, mixed: LayoutGrid } as const;
export const TYPE_FILTERS: Record<DashType, Filter[]> = { sales: ['period', 'audience', 'owners'], marketing: ['period', 'campaign'], service: ['period'], mixed: [] };
const NAMES: Record<DashType, [string, string]> = { sales: ['Sales dashboard', 'لوحة المبيعات'], marketing: ['Marketing dashboard', 'لوحة التسويق'], service: ['Customer service dashboard', 'لوحة خدمة العملاء'], mixed: ['My dashboard', 'لوحتي'] };
const MAX_ITEMS = 24;
interface Draft { id: string; type: DashType | null; step: 1 | 2 | 3 | 4; name: string; settings: DashSettings; picked: Set<BlockKey>; items: BlockItem[] }
export default function CreateDashboard({ api, options, available, renderBlock, onCreate, onCancel }: {
  api: DashboardsApi; options: DashboardOptions | null; available: (block: BlockDef) => boolean;
  renderBlock: (item: BlockItem, settings: DashSettings, actions: ReactNode) => ReactNode;
  onCreate: (name: string, items: BlockItem[], settings: DashSettings, id?: string) => Promise<boolean | void>;
  onCancel: () => void;
}) {
  const isAr = useAppStore((state) => state.language) === 'ar', t = (en: string, ar: string) => isAr ? ar : en;
  const [draft, setDraft] = useDashboardPrivate<Draft>('new-dashboard-draft', () => ({ id: crypto.randomUUID(), type: null, step: 1, name: '', settings: {}, picked: new Set(), items: [] }));
  const { type, step, name, settings, picked, items } = draft;
  const [editing, setEditing] = useState<string | null>(null), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), [error, setError] = useState('');
  const session = useDashboardSession();
  const returning = useDashboardReturn(), campaigns = useAdCampaigns(api, type === 'marketing' || step === 4);
  const set = (patch: Partial<Draft>) => setDraft((old) => ({ ...old, ...patch }));
  const choose = (next: DashType) => set({ type: next, name: isAr ? NAMES[next][1] : NAMES[next][0], settings: defaultSettings(next), items: [],
    picked: new Set(BLOCKS.filter((block) => block.starter && block.segment === next && available(block)).map((block) => block.key)), step: 2 });
  const toggleBlock = (key: BlockKey) => setDraft((old) => { const next = new Set(old.picked); if (next.has(key)) next.delete(key); else next.add(key); return { ...old, picked: next }; });
  const review = () => { setDraft((old) => ({ ...old, items: syncBlocks(old.items, [...old.picked]), step: 4 })); setEditing(null); };
  const move = (index: number, by: -1 | 1) => setDraft((old) => { const next = [...old.items], target = index + by; if (target < 0 || target >= next.length) return old; [next[index], next[target]] = [next[target]!, next[index]!]; return { ...old, items: next }; });
  const drop = (id: string) => setDraft((old) => { const next = old.items.filter((item) => item.id !== id); return { ...old, items: next, picked: new Set(next.map((item) => item.block)) }; });
  const create = async () => {
    if (busy || saved || session?.blocked) return;
    const chosen = step === 4 ? items : syncBlocks(items, [...picked]);
    if (!type || !chosen.length || !name.trim()) return;
    setBusy(true); setError('');
    try {
      if (await onCreate(name.trim(), chosen, settings, draft.id) === false) return;
      setSaved(true);
    } catch (reason) { setError(userFacingMessage(reason, t('The dashboard could not be created. Your choices are still here.', 'تعذّر إنشاء اللوحة. اختياراتك ما زالت هنا.'))); }
    finally { setBusy(false); }
  };
  const count = step === 4 ? items.length : picked.size;
  const createLabel = t(`Create (${count} blocks)`, `إنشاء اللوحة (${count} بطاقة)`);
  const finish = () => { setDraft({ id: crypto.randomUUID(), type: null, step: 1, name: '', settings: {}, picked: new Set(), items: [] }); onCancel(); };
  const editingItem = editing ? items.find((item) => item.id === editing) : null;
  if (editingItem) return <BlockEditor item={editingItem} settings={settings} options={options} campaigns={campaigns}
    onApply={(next) => setDraft((old) => ({ ...old, items: old.items.map((item) => item.id === next.id ? next : item) }))}
    onClose={() => { setEditing(null); returning.restore(); }} />;
  const primary = saved || busy ? { label: createLabel, onClick: create, busy, result: saved ? 'saved' as const : undefined, onResultEnd: finish }
    : step === 2 ? { label: t('Next: choose blocks', 'التالي: اختيار البطاقات'), onClick: () => set({ step: 3 }), disabledReason: name.trim() ? undefined : t('Enter the dashboard name.', 'اكتب اسم اللوحة.') }
      : step === 3 ? { label: t('Next: review and edit the cards', 'التالي: مراجعة البطاقات وتعديلها'), onClick: review, disabledReason: picked.size ? undefined : t('Choose at least one block.', 'اختر بطاقة واحدة على الأقل.') }
        : step === 4 ? { label: createLabel, onClick: create, disabledReason: session?.blocked ? t('Check the previous change first.', 'تحقّق من التغيير السابق أولاً.') : count && name.trim() ? undefined : t('Enter a name and choose at least one block.', 'اكتب اسماً واختر بطاقة واحدة على الأقل.') } : undefined;
  const steps = [t('Type', 'النوع'), t('Settings', 'الإعدادات'), t('Blocks', 'البطاقات'), t('Review and edit', 'المراجعة والتعديل')];
  return <TaskPage title={t('New dashboard', 'لوحة جديدة')} onClose={onCancel} closeBlocked={busy} primary={primary}>
    <div className="dashboard-stack"><DashboardOutcome />
      <ol className="dashboard-steps" aria-label={t('Creation steps', 'خطوات الإنشاء')}>{steps.map((label, index) => <li key={label} aria-current={step === index + 1 ? 'step' : undefined}><bdi>{index + 1}</bdi> · {label}</li>)}</ol>
      {error && <p role="alert" className="dashboard-error">{error}</p>}
      <fieldset className="dashboard-stack" disabled={busy || saved || session?.blocked}>{step === 1 && <><h2 className="dashboard-section-label">{t('What is this dashboard about?', 'عن ماذا هذه اللوحة؟')}</h2>
        <div className="dashboard-block-grid" role="radiogroup" aria-label={t('Dashboard type', 'نوع اللوحة')}>{DASH_TYPES.map((kind) => { const Icon = ICONS[kind.key]; return <Button key={kind.key} role="radio" aria-checked={type === kind.key} tone="secondary" className="dashboard-block-pick" onClick={() => choose(kind.key)}>
          <Icon /><span className="dashboard-block-pick__text"><strong>{isAr ? kind.ar : kind.en}</strong><span>{isAr ? kind.aboutAr : kind.aboutEn}</span></span>
        </Button>; })}</div></>}
      {step === 2 && type && <>
        <TextField label={t('Name', 'الاسم')} maxLength={80} required value={name} onChange={(next) => set({ name: next })} validate={(next) => next.trim() ? undefined : t('Enter the dashboard name.', 'اكتب اسم اللوحة.')} />
        {TYPE_FILTERS[type].length ? <SettingsForm layout="form" settings={settings} onChange={(next) => set({ settings: next })} filters={TYPE_FILTERS[type]} options={options} campaigns={campaigns} />
          : <p>{t('Each block follows the dashboard’s period; a card can have its own filter when edited.', 'كل بطاقة تتبع فترة اللوحة، ويمكن إعطاؤها فلتراً خاصاً عند تعديلها.')}</p>}
        <p className="dashboard-note">{t('These filters apply to every block and can be changed on the dashboard.', 'تنطبق هذه الفلاتر على كل بطاقة، ويمكن تغييرها من اللوحة.')}</p>
      </>}
      {step === 3 && type && <><p>{t('Tick what to show. Next you can review the dashboard and edit each card.', 'اختر ما تريد عرضه. بعدها يمكنك مراجعة اللوحة وتعديل كل بطاقة.')}</p>
        <BlockPicker type={type} selected={picked} onToggle={toggleBlock} available={available} full={picked.size >= MAX_ITEMS} />
        <Button tone="secondary" disabledReason={count && name.trim() ? undefined : t('Choose at least one block.', 'اختر بطاقة واحدة على الأقل.')} onClick={create}>{createLabel}</Button>
      </>}
      {step === 4 && type && <><p>{t('Review the dashboard with its current numbers. Edit, reorder or remove cards before creating it.', 'راجع اللوحة بأرقامها الحالية. يمكنك تعديل البطاقات وترتيبها وإزالتها قبل الإنشاء.')}</p>
        {!!filtersOf(items).length && <SettingsForm settings={settings} onChange={(next) => set({ settings: next })} filters={filtersOf(items)} options={options} campaigns={campaigns} />}
        <div className="dashboard-card-grid">{items.map((item, index) => {
          const actions = <>
            <IconButton label={t('Edit', 'تعديل')} icon={<Pencil />} onClick={() => { returning.capture(); setEditing(item.id); }} />
            <IconButton label={t('Move up', 'إلى الأعلى')} icon={<ArrowUp />} disabled={index === 0} onClick={() => move(index, -1)} />
            <IconButton label={t('Move down', 'إلى الأسفل')} icon={<ArrowDown />} disabled={index === items.length - 1} onClick={() => move(index, 1)} />
            <IconButton label={t('Remove', 'حذف')} icon={<Trash2 />} onClick={() => drop(item.id)} />
          </>;
          return <Fragment key={item.id}><div data-standard-row={item.id} className={blockDef(item.block)?.component || (item.measure ?? blockDef(item.block)?.card?.measure) === 'report' ? 'dashboard-card-grid__wide' : undefined}>{renderBlock(item, settings, actions)}</div></Fragment>;
        })}</div>{!items.length && <p>{t('No cards left. Go back to choose some.', 'لم تبقَ بطاقات. ارجع لاختيار بعضها.')}</p>}
      </>}
      {step > 1 && <Button tone="secondary" disabled={busy || saved} onClick={() => set({ step: step === 4 ? 3 : step === 3 ? 2 : 1 })}>{t('Back', 'رجوع')}</Button>}</fieldset>
    </div>
  </TaskPage>;
}
