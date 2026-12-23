// How development is going: what is live of what we want, every goal by product and step, what holds the most back.
// Counts are of goals only; nothing here ranks people.
import { useMemo, useState } from 'react';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { EmptyState } from '@/components/ui/standard/States';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ViewSwitch } from '@/components/ui/standard/ViewSwitch';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { STEPS, type Dashboard, type Goal, type Step } from '../../../data/products';
import { Card, GoalRow, PageState, Row, Rows, useArea, useOne, useWords } from './parts';
import { daysWords, fullName, goalsWords, nameOf, stepWords } from './words';

export default function DashboardPage() {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const phone = useNarrowScreen();
  const [everything, setEverything] = useState(false);
  const [state, reload, , refresh] = useOne<Dashboard>('dashboard', { everything });
  const [shown, setShown] = useState<{ title: string; goals: Goal[] } | null>(null);
  const byId = useMemo(() => new Map(state.kind === 'ready' ? state.data.goals.map((g) => [g.id, g]) : []), [state]);
  const top = <PageTop title={t('لوحة التطوير', 'Development dashboard')} phone={phone} refresh={{ onClick: refresh }}
    help={{ topic: t('لوحة التطوير', 'Development dashboard'), content: t('اضغط أي رقم لترى أهدافه. الأرقام للأهداف، لا للأشخاص.', 'Press any number to see its goals. The numbers count goals, never people.') }} />;
  if (state.kind !== 'ready') return <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">{top}<PageState state={state} onRetry={reload} /></div>;
  const d = state.data;
  const open = (title: string, goals: Goal[]) => setShown({ title, goals });
  const late = d.goals.filter((g) => g.late); const waiting = d.goals.filter((g) => g.step !== 'live' && g.waits.length > 0);
  const inside = (id: string, step?: Step) => d.goals.filter((g) => g.product && (g.product.id === id || g.product.parentId === id) && (!step || g.step === step));
  const pick = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const unplaced = d.goals.filter((g) => !g.product);
  const cell = (label: string, goals: Goal[]) => (goals.length === 0 ? <span className="text-brand-earth/60" aria-label="0">–</span>
    : <button type="button" className="min-h-11 min-w-11 rounded-lg font-bold hover:bg-brand-sand/50 focus-visible:outline-2 focus-visible:outline-brand-copper" aria-label={`${label}: ${goalsWords(goals.length, language)}`} onClick={() => open(label, goals)}>{goals.length}</button>);
  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {top}
      <ViewSwitch id="dash" panelId="dash-panel" label={t('ما يُحسب', 'What is counted')} value={everything ? 'all' : 'v1'} onChange={(key) => setEverything(key === 'all')} items={[{ key: 'v1', label: t('النسخة الأولى', 'Version 1') }, { key: 'all', label: t('كل الأهداف', 'Everything') }]} />
      <div id="dash-panel" role="tabpanel" className="flex flex-col gap-4">
        <KeyFigures label={t('الأرقام الرئيسية', 'Key figures')} items={[
          { key: 'live', label: t('يعمل من الأهداف', 'Goals live'), value: `${d.live} / ${d.total}`, onOpen: () => open(t('أهداف تعمل', 'Live goals'), d.goals.filter((g) => g.step === 'live')) },
          { key: 'test', label: t('على الاختبار', 'On TEST'), value: String(d.goals.filter((g) => g.step === 'on_test').length), onOpen: () => open(t('على الاختبار', 'On TEST'), d.goals.filter((g) => g.step === 'on_test')) },
          { key: 'late', label: t('متأخرة', 'Late'), value: String(d.late), tone: d.late ? 'danger' : undefined, onOpen: () => open(t('أهداف متأخرة', 'Late goals'), late) },
          { key: 'waiting', label: t('تنتظر غيرها', 'Waiting on something'), value: String(d.waiting), onOpen: () => open(t('أهداف تنتظر غيرها', 'Goals waiting on something'), waiting) },
        ]} />
        {d.total === 0 ? <EmptyState message={t('لا توجد أهداف بعد', 'No goals yet')} action={{ label: t('فتح المنتجات', 'Open products'), onClick: () => navigate({ name: 'products' }) }} /> : (
          <div className="grid items-start gap-4 min-[1200px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-4">
              <Card title={t('كل هدف حسب المنتج والخطوة', 'Every goal by product and step')}>
                <div className="overflow-x-auto">
                  <table role="table" className="pr-steps">
                    <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">{t('المنتج', 'Product')}</th>{STEPS.map((step) => <th role="columnheader" key={step} scope="col">{t(...stepWords[step])}</th>)}</tr></thead>
                    <tbody role="rowgroup">
                      {d.products.map((p) => <tr role="row" key={p.id}><th role="rowheader" scope="row"><button type="button" className="min-h-11 rounded-lg px-1 text-start font-bold hover:bg-brand-sand/50 focus-visible:outline-2 focus-visible:outline-brand-copper" onClick={() => navigate({ name: 'product', id: p.id })}>{nameOf(p, language)}</button></th>{STEPS.map((step) => <td role="cell" key={step}>{cell(`${nameOf(p, language)} · ${t(...stepWords[step])}`, inside(p.id, step))}</td>)}</tr>)}
                      {unplaced.length > 0 && <tr role="row"><th role="rowheader" scope="row">{t('بلا منتج', 'No product')}</th>{STEPS.map((step) => <td role="cell" key={step}>{cell(`${t('بلا منتج', 'No product')} · ${t(...stepWords[step])}`, unplaced.filter((g) => g.step === step))}</td>)}</tr>}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card title={t('أكثر ما يعطّل العمل', 'What holds the most back')}>
                {d.blockers.length === 0 ? <EmptyLine message={t('لا شيء يعطّل هدفاً الآن', 'Nothing holds a goal back now')} /> : <Rows label={t('أكثر ما يعطّل العمل', 'What holds the most back')}>{d.blockers.slice(0, 6).map((b, i) => {
                  const name = b.title ?? (b.product ? fullName(b.product, language) : b.outside);
                  return <li key={i}><Row onClick={() => open(`${t('ينتظر', 'Waiting on')}: ${name}`, pick(b.goals.map((g) => g.id)))} title={<bdi>{name}</bdi>}
                    note={[`${t('يعطّل', 'holds up')} ${goalsWords(b.holds, language)}`, `${t('منذ', 'for')} ${daysWords(b.days, language)}`, b.owner && `${t('عند', 'with')} ${b.owner.name}`].filter(Boolean).join(' · ')} /></li>;
                })}</Rows>}
              </Card>
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <Card title={t('الأقرب إلى الإطلاق', 'Next to go live')}>{d.next.length === 0 ? <EmptyLine message={t('لا شيء قيد البناء', 'Nothing is being built')} /> : <Rows label={t('الأقرب إلى الإطلاق', 'Next to go live')}>{pick(d.next).map((g) => <li key={g.id}><GoalRow goal={g} showProduct /></li>)}</Rows>}</Card>
              <Card title={t('صار يعمل هذا الأسبوع', 'Went live this week')}>{d.liveWeek.length === 0 ? <EmptyLine message={t('لا شيء هذا الأسبوع بعد', 'Nothing this week yet')} /> : <Rows label={t('صار يعمل هذا الأسبوع', 'Went live this week')}>{pick(d.liveWeek).map((g) => <li key={g.id}><GoalRow goal={g} showProduct /></li>)}</Rows>}</Card>
            </div>
          </div>
        )}
      </div>
      {shown && <Overlay open title={shown.title} onClose={() => setShown(null)}>{shown.goals.length === 0 ? <EmptyLine message={t('لا توجد أهداف هنا', 'No goals here')} /> : <Rows label={shown.title}>{shown.goals.map((g) => <li key={g.id}><GoalRow goal={g} showProduct /></li>)}</Rows>}</Overlay>}
    </div>
  );
}
