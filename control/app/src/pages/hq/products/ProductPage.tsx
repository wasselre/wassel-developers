// One product (or one part of it), one thing at a time: its goals, each under the part it belongs to, with «الآن» above
// them; then its discussions and decisions, its plans and documents, and what it is about.
import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { PageTop } from '@/components/ui/standard/PageTop';
import { Tabs } from '@/components/ui/standard/Tabs';
import { FilterChip } from '@/components/ui/standard/Chips';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { plansOf, pr, MANAGE, PLAN, BUILD, type Goal, type Label, type Product } from '../../../data/products';
import type { HqRoute } from '../routes';
import { HqLink, routeHref } from '../routes';
import { Card, Fold, GoalRow, LiveLinks, PageState, Pairs, Rows, useArea, useBusy, useFail, useMay, useOne, useWords } from './parts';
import { GoalForm, ProductForm, type Subject } from './forms';
import { PlanCards } from './PlanView';
import { DecisionList, DocList, NowCard, PlainSection, RelationsList, TalkList } from './Shared';
import { Rich } from './Rich';
import { fullName, nameOf, personName } from './words';

/** Where the page's earlier tabs went, for links already sent. */
const MOVED: Record<string, string> = { decisions: 'discussions', documents: 'plans', relations: 'about' };
const surface = 'rounded-2xl border border-brand-earth/15 bg-white px-4';

export default function ProductPage({ route }: { route: Extract<HqRoute, { name: 'product' }> }) {
  const { source, navigate, reloadTurn } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [state, reload, , refresh] = useOne<Product>('product', { id: route.id });
  const [open, setOpen] = useState<'edit' | 'goal' | 'part' | 'away' | null>(null);
  const [sorting, setSorting] = useState(false);
  if (state.kind !== 'ready') return <><PageTop title={t('المنتج', 'Product')} phone={phone} /><PageState state={state} onRetry={reload} back={() => navigate({ name: 'products' })} /></>;
  const product = state.data;
  const subject: Subject = { productId: product.id, label: fullName(product, language) };
  const plans = may(PLAN);
  const up: HqRoute = product.parentId ? { name: 'product', id: product.parentId } : { name: 'products' };
  const none = t('لمدير المنتج أو المسؤول التقني', 'For the product manager or the technical lead');
  const openGoals = product.goals.filter(isOpen);
  const both = plansOf(product);
  const waiting = (['business', 'technical'] as const).filter((type) => both[type]?.proposed);
  const asked = route.tab ? MOVED[route.tab] ?? route.tab : 'goals';
  const show = (tab: string) => navigate({ name: 'product', id: product.id, tab: tab === 'goals' ? undefined : tab });
  const tabs = [
    { key: 'goals', label: t('الأهداف', 'Goals'), count: openGoals.length, content: (
      <div className={`${surface} pb-3`}>
        <NowCard plain now={product.now} subject={subject} mine={product.answersNow} waits={product.waits} onChanged={refresh} />
        {waiting.map((type) => (
          <div key={type} className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-sand/50 px-3 py-2 text-base">
            <strong className="min-w-0">{type === 'business' ? t('خطة العمل تنتظر الموافقة', 'The business plan is waiting to be agreed') : t('الخطة التقنية تنتظر الموافقة', 'The technical plan is waiting to be agreed')}</strong>
            <Button tone="secondary" onClick={() => navigate({ name: 'doc', id: both[type]!.id, version: both[type]!.proposed!.id })}>{t('فتحها', 'Open it')}</Button>
          </div>
        ))}
        <GoalList product={product} sorting={sorting} onSorted={() => setSorting(false)} onAdd={plans ? () => setOpen('goal') : undefined} onChanged={refresh} />
      </div>
    ) },
    { key: 'discussions', label: t('النقاشات', 'Discussions'), count: product.counts.discussions, content: (
      <div className={surface}>
        <TalkList subject={subject} />
        <PlainSection title={t('القرارات', 'Decisions')}><DecisionList subject={subject} canLead={product.canLead} onChanged={refresh} /></PlainSection>
      </div>
    ) },
    { key: 'plans', label: t('الخطط والمستندات', 'Plans and documents'), content: (
      <div className="flex flex-col gap-4">
        <div className={`grid gap-4 ${both.business || both.technical ? '' : 'lg:grid-cols-2'}`}><PlanCards plans={both} subject={subject} canPlan={plans || may(BUILD)} onChanged={() => { refresh(); reloadTurn(); }} /></div>
        <Card title={t('المستندات', 'Documents')}><DocList subject={subject} onChanged={refresh} /></Card>
      </div>
    ) },
    { key: 'about', label: t('عن المنتج', 'About'), content: (
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Card title={t('ماذا نريد', 'What we want')} actions={product.canLead ? <Button tone="secondary" onClick={() => setOpen('edit')}>{t('تعديل', 'Edit')}</Button> : undefined}>{product.want ? <Fold><Rich text={product.want} /></Fold> : <EmptyLine message={t('لم يُكتب بعد', 'Not written yet')} />}</Card>
        <Card title={t('ماذا نقول للعميل اليوم', 'What we can tell a client today')}>{product.clientCan ? <Fold><Rich text={product.clientCan} /></Fold> : <EmptyLine message={t('لم يُكتب بعد', 'Not written yet')} />}</Card>
        <Card title={t('المسؤولون', 'Who leads it')}>
          <Pairs items={[
            { label: t('مدير المنتج: ما نبنيه ولماذا', 'Product manager: what and why'), value: personName(product.manager, t) }, { label: t('المسؤول التقني: كيف نبنيه', 'Technical lead: how'), value: personName(product.lead, t) },
            ...(product.outside ? [{ label: t('الجهة الخارجية', 'Outside party'), value: <bdi>{product.outside}</bdi> }, { label: t('من يتابع معها', 'Who talks to them'), value: personName(product.contact, t) }] : []),
          ]} />
        </Card>
        <div className="lg:col-span-2"><Card title={t('الارتباطات', 'Relationships')}><RelationsList about={subject} onChanged={refresh} canAdd /></Card></div>
      </div>
    ) },
  ];
  return (
    <LiveLinks texts={[product.want, product.clientCan, product.now?.body ?? '']}>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4">
        <PageTop title={nameOf(product, language)} kind={product.parentId ? t('منتج فرعي', 'Subproduct') : t('منتج', 'Product')} phone={phone}
          breadcrumb={[{ label: product.parentId ? (language === 'ar' ? product.parentAr : product.parentEn) ?? '' : t('المنتجات', 'Products'), href: routeHref(up), onClick: () => navigate(up) }]}
          tags={product.archivedAt ? [{ key: 'away', label: t('مؤرشف', 'Put away'), tone: 'quiet' }] : undefined}
          primary={{ label: t('هدف جديد', 'New goal'), onClick: () => setOpen('goal'), disabledReason: product.archivedAt ? t('المنتج مؤرشف', 'The product is put away') : plans ? undefined : t('تحتاج صلاحية التخطيط', 'You need permission to plan') }}
          menu={[
            { key: 'edit', label: t('تعديل المنتج', 'Edit the product'), onClick: () => setOpen('edit'), disabledReason: product.canLead ? undefined : none },
            ...(may(MANAGE) && !product.parentId ? [{ key: 'part', label: t('منتج فرعي جديد', 'New subproduct'), onClick: () => setOpen('part') }] : []),
            { key: 'order', label: t('ترتيب الأهداف', 'Reorder goals'), onClick: () => { setSorting(true); show('goals'); }, disabledReason: !product.canLead ? none : openGoals.length < 2 ? t('يحتاج هدفين على الأقل', 'It needs at least two goals') : undefined },
            ...(may(MANAGE) ? [{ key: 'away', label: product.archivedAt ? t('إعادته للقائمة', 'Bring back') : t('أرشفته', 'Put away'), onClick: () => setOpen('away'), disabledReason: product.goals.some((g) => g.step !== 'live' && g.health !== 'dropped') ? t('انقل أهدافه المفتوحة أولاً', 'Move its open goals first') : undefined }] : []),
          ]} />
        <Tabs label={t('أقسام الصفحة', 'Page sections')} selectedKey={asked} onChange={show} items={tabs} />
        {open === 'edit' && <ProductForm product={product} onClose={() => setOpen(null)} onSaved={refresh} />}
        {open === 'part' && <ProductForm parent={product} onClose={() => setOpen(null)} onSaved={refresh} />}
        {open === 'goal' && <GoalForm place={subject} onClose={() => setOpen(null)} onSaved={(goal) => navigate({ name: 'goal', id: goal.id })} />}
        <ConfirmAction open={open === 'away'} onClose={() => setOpen(null)} title={product.archivedAt ? t('إعادة المنتج للقائمة؟', 'Bring the product back?') : t('أرشفة المنتج؟', 'Put the product away?')} actionLabel={product.archivedAt ? t('إعادته', 'Bring back') : t('أرشفته', 'Put away')}
          consequence={product.archivedAt ? t('سيظهر من جديد بين المنتجات.', 'It will show among the products again.') : t('يختفي من القائمة ويبقى محفوظاً بكل ما فيه.', 'It leaves the list and is kept with everything in it.')}
          onConfirm={async () => { await pr(source, 'product.save', { id: product.id, version: product.version, archived: !product.archivedAt }); setOpen(null); refresh(); }} />
      </div>
    </LiveLinks>
  );
}

const isOpen = (goal: Goal) => goal.step !== 'live' && goal.health !== 'dropped';

/** The open goals in the order the leads set, each under the part it belongs to; live and dropped ones are a switch away. */
function GoalList({ product, sorting, onSorted, onAdd, onChanged }: { product: Product; sorting: boolean; onSorted: () => void; onAdd?: () => void; onChanged: () => void }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const { report, banner } = useFail();
  const { busy, run } = useBusy(report);
  const [all, setAll] = useState(false);
  const open = product.goals.filter(isOpen);
  const rest = product.goals.filter((goal) => !isOpen(goal));
  const inPart = (id: string) => open.filter((goal) => goal.product?.id === id);
  const whole = open.filter((goal) => !product.parts.some((part) => part.id === goal.product?.id));
  // Two goals of one group trade places; the goals of the other groups keep theirs.
  const swap = (a: Goal, b: Goal) => run('order', async () => {
    await pr(source, 'goals.order', { ids: open.map((goal) => (goal.id === a.id ? b.id : goal.id === b.id ? a.id : goal.id)) }); onChanged();
  });
  const rows = (goals: Goal[], label: string) => (
    <Rows label={label}>{goals.map((goal, i) => (
      <li key={goal.id} className="flex items-center">
        <div className="min-w-0 flex-1"><GoalRow line goal={goal} /></div>
        {sorting && <><IconButton label={`${t('نقل لأعلى', 'Move up')}: ${goal.title}`} icon={<ArrowUp aria-hidden="true" size={18} />} disabled={i === 0 || busy !== null} onClick={() => { void swap(goal, goals[i - 1]!); }} /><IconButton label={`${t('نقل لأسفل', 'Move down')}: ${goal.title}`} icon={<ArrowDown aria-hidden="true" size={18} />} disabled={i === goals.length - 1 || busy !== null} onClick={() => { void swap(goal, goals[i + 1]!); }} /></>}
      </li>
    ))}</Rows>
  );
  const add = onAdd ? { label: t('هدف جديد', 'New goal'), onClick: onAdd } : undefined;
  const wholeName = t('المنتج بأكمله', 'The whole product');
  return (
    <div className="flex flex-col gap-2">
      {banner}
      {sorting && <div><Button tone="secondary" onClick={onSorted}>{t('تم الترتيب', 'Done reordering')}</Button></div>}
      {product.parts.length === 0
        ? open.length === 0 ? <EmptyLine message={t('لا توجد أهداف مفتوحة', 'No open goals')} action={add} /> : rows(open, t('الأهداف المفتوحة', 'Open goals'))
        : (
          <>
            {whole.length > 0 && <section className="pr-group-goals"><h2 className="pr-group pr-group--whole">{wholeName}</h2>{rows(whole, wholeName)}</section>}
            {product.parts.map((part) => <PartGroup key={part.id} part={part}>{inPart(part.id).length > 0 && rows(inPart(part.id), nameOf(part, language))}</PartGroup>)}
          </>
        )}
      {rest.length > 0 && <div><FilterChip pressed={all} onChange={setAll}>{t(`إظهار المنتهية (${rest.length})`, `Show finished (${rest.length})`)}</FilterChip></div>}
      {all && <Rows label={t('الأهداف المنتهية', 'Finished goals')}>{rest.map((goal) => <li key={goal.id}><GoalRow line showProduct={product.parts.length > 0} goal={goal} /></li>)}</Rows>}
    </div>
  );
}

/** A part's name opens the part; its open goals stand under it. */
function PartGroup({ part, children }: { part: Label; children: React.ReactNode }) {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const Arrow = language === 'ar' ? ChevronLeft : ChevronRight;
  return (
    <section className="pr-group-goals">
      <h2 className="m-0"><HqLink to={{ name: 'product', id: part.id }} navigate={navigate} className="pr-group pr-group--open"><bdi className="min-w-0 flex-1">{nameOf(part, language)}</bdi>{!children && <span className="pr-group__none">{t('لا توجد أهداف مفتوحة', 'No open goals')}</span>}<Arrow aria-hidden="true" size={18} className="flex-none" /></HqLink></h2>
      {children}
    </section>
  );
}
