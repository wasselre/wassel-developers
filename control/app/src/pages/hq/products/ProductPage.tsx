// One product (or one part of it): what we want, where it stands, its plan, what a client can be told, its goals.
import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { PageTop } from '@/components/ui/standard/PageTop';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { FilterChip } from '@/components/ui/standard/Chips';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { pr, MANAGE, PLAN, BUILD, type Goal, type Product } from '../../../data/products';
import type { HqRoute } from '../routes';
import { routeHref } from '../routes';
import { Card, Fold, GoalRow, LiveLinks, PageState, Pairs, Row, Rows, useArea, useBusy, useFail, useMay, useOne, useWords } from './parts';
import { GoalForm, ProductForm, type Subject } from './forms';
import { PlanCard } from './PlanView';
import { NowCard, SharedTabs } from './Shared';
import { Rich } from './Rich';
import { fullName, goalsWords, nameOf, personName } from './words';

export default function ProductPage({ route }: { route: Extract<HqRoute, { name: 'product' }> }) {
  const { source, navigate } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [state, reload, , refresh] = useOne<Product>('product', { id: route.id });
  const [open, setOpen] = useState<'edit' | 'goal' | 'part' | 'away' | null>(null);
  if (state.kind !== 'ready') return <><PageTop title={t('المنتج', 'Product')} phone={phone} /><PageState state={state} onRetry={reload} back={() => navigate({ name: 'products' })} /></>;
  const product = state.data;
  const subject: Subject = { productId: product.id, label: fullName(product, language) };
  const plans = may(PLAN);
  const up: HqRoute = product.parentId ? { name: 'product', id: product.parentId } : { name: 'products' };
  const none = t('لمدير المنتج أو المسؤول التقني', 'For the product manager or the technical lead');
  const main = (
    <>
      <NowCard now={product.now} subject={subject} mine={product.answersNow} waits={product.waits} onChanged={refresh} />
      <Card title={t('الخطة العامة', 'General plan')}><PlanCard plan={product.plan} subject={subject} canPlan={plans || may(BUILD)} onChanged={refresh} /></Card>
      <section className="rounded-2xl border border-brand-earth/15 bg-white px-4 pb-2 pt-1">
        <SharedTabs subject={subject} counts={product.counts} canLead={product.canLead} onChanged={refresh} tab={route.tab ?? 'goals'} onTab={(tab) => navigate({ name: 'product', id: product.id, tab: tab === 'goals' ? undefined : tab })}
          first={[{ key: 'goals', label: t('الأهداف', 'Goals'), count: product.goals.filter((g) => g.step !== 'live').length, content: <GoalList goals={product.goals} canLead={product.canLead} onAdd={plans ? () => setOpen('goal') : undefined} onChanged={refresh} /> }]} />
      </section>
    </>
  );
  const edit = product.canLead ? <Button tone="secondary" onClick={() => setOpen('edit')}>{t('تعديل', 'Edit')}</Button> : undefined;
  // On a phone the purpose comes first; beside the work on a computer.
  const want = <Card title={t('ماذا نريد', 'What we want')} actions={edit}>{product.want ? <Fold><Rich text={product.want} /></Fold> : <EmptyLine message={t('لم يُكتب بعد', 'Not written yet')} />}</Card>;
  const side = (
    <>
      {!phone && want}
      <Card title={t('ماذا نقول للعميل اليوم', 'What we can tell a client today')}>{product.clientCan ? <Fold><Rich text={product.clientCan} /></Fold> : <EmptyLine message={t('لم يُكتب بعد', 'Not written yet')} />}</Card>
      <Card title={t('المسؤولون', 'Who leads it')}>
        <Pairs items={[
          { label: t('مدير المنتج: ما نبنيه ولماذا', 'Product manager: what and why'), value: personName(product.manager, t) }, { label: t('المسؤول التقني: كيف نبنيه', 'Technical lead: how'), value: personName(product.lead, t) },
          ...(product.outside ? [{ label: t('الجهة الخارجية', 'Outside party'), value: <bdi>{product.outside}</bdi> }, { label: t('من يتابع معها', 'Who talks to them'), value: personName(product.contact, t) }] : []),
        ]} />
      </Card>
      {!product.parentId && (
        <Card title={t('أجزاؤه', 'Its parts')} actions={may(MANAGE) ? <Button tone="secondary" onClick={() => setOpen('part')}>{t('جزء جديد', 'New part')}</Button> : undefined}>
          {product.parts.length === 0 ? <EmptyLine message={t('لا أجزاء له', 'It has no parts')} /> : <Rows label={t('أجزاؤه', 'Its parts')}>{product.parts.map((part) => <li key={part.id}><Row to={{ name: 'product', id: part.id }} title={<bdi>{nameOf(part, language)}</bdi>} note={goalsWords(part.goals, language)} /></li>)}</Rows>}
        </Card>
      )}
    </>
  );
  return (
    <LiveLinks texts={[product.want, product.clientCan, product.now?.body ?? '']}>
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <PageTop title={nameOf(product, language)} kind={product.parentId ? t('جزء من منتج', 'Part of a product') : t('منتج', 'Product')} phone={phone}
          breadcrumb={[{ label: product.parentId ? (language === 'ar' ? product.parentAr : product.parentEn) ?? '' : t('المنتجات', 'Products'), href: routeHref(up), onClick: () => navigate(up) }]}
          tags={product.archivedAt ? [{ key: 'away', label: t('مؤرشف', 'Put away'), tone: 'quiet' }] : undefined}
          primary={{ label: t('هدف جديد', 'New goal'), onClick: () => setOpen('goal'), disabledReason: product.archivedAt ? t('المنتج مؤرشف', 'The product is put away') : plans ? undefined : t('تحتاج صلاحية التخطيط', 'You need permission to plan') }}
          menu={[
            { key: 'edit', label: t('تعديل المنتج', 'Edit the product'), onClick: () => setOpen('edit'), disabledReason: product.canLead ? undefined : none },
            ...(may(MANAGE) ? [{ key: 'away', label: product.archivedAt ? t('إعادته للقائمة', 'Bring back') : t('أرشفته', 'Put away'), onClick: () => setOpen('away'), disabledReason: product.goals.some((g) => g.step !== 'live' && g.health !== 'dropped') ? t('انقل أهدافه المفتوحة أولاً', 'Move its open goals first') : undefined }] : []),
          ]} />
        <RecordLayout above={phone ? want : undefined} main={main} side={side} />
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

/** The product's goals in the order its leads set; live and dropped ones are a switch away. */
export function GoalList({ goals, canLead, onAdd, onChanged }: { goals: Goal[]; canLead: boolean; onAdd?: () => void; onChanged: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const { report, banner } = useFail();
  const { busy, run } = useBusy(report);
  const [all, setAll] = useState(false);
  const [sorting, setSorting] = useState(false);
  const open = goals.filter((g) => g.step !== 'live' && g.health !== 'dropped');
  const rest = goals.filter((g) => g.step === 'live' || g.health === 'dropped');
  const move = (index: number, by: number) => run('order', async () => {
    const ids = open.map((g) => g.id); [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!];
    await pr(source, 'goals.order', { ids }); onChanged();
  });
  return (
    <div className="flex flex-col gap-2 py-3">
      {banner}
      {open.length === 0 ? <EmptyLine message={t('لا توجد أهداف مفتوحة', 'No open goals')} action={onAdd ? { label: t('هدف جديد', 'New goal'), onClick: onAdd } : undefined} /> : (
        <Rows label={t('الأهداف المفتوحة', 'Open goals')}>{open.map((goal, i) => (
          <li key={goal.id} className="flex items-center">
            <div className="min-w-0 flex-1"><GoalRow goal={goal} /></div>
            {sorting && <><IconButton label={`${t('نقل لأعلى', 'Move up')}: ${goal.title}`} icon={<ArrowUp aria-hidden="true" size={18} />} disabled={i === 0 || busy !== null} onClick={() => { void move(i, -1); }} /><IconButton label={`${t('نقل لأسفل', 'Move down')}: ${goal.title}`} icon={<ArrowDown aria-hidden="true" size={18} />} disabled={i === open.length - 1 || busy !== null} onClick={() => { void move(i, 1); }} /></>}
          </li>
        ))}</Rows>
      )}
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {canLead && open.length > 1 && <Button tone="quiet" aria-pressed={sorting} onClick={() => setSorting(!sorting)}>{sorting ? t('تم الترتيب', 'Done reordering') : t('ترتيب الأهداف', 'Reorder goals')}</Button>}
        {rest.length > 0 && <FilterChip pressed={all} onChange={setAll}>{t(`إظهار المنتهية (${rest.length})`, `Show finished (${rest.length})`)}</FilterChip>}
      </div>
      {all && <Rows label={t('الأهداف المنتهية', 'Finished goals')}>{rest.map((goal) => <li key={goal.id}><GoalRow goal={goal} /></li>)}</Rows>}
    </div>
  );
}
