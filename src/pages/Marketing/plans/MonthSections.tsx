/**
 * A monthly plan: the month's work gathered from every plan of its client, week by week (Sunday first), where it comes
 * from, the posts that are in no plan yet, the pace against what went out, the steady themes, and making the month's
 * regular posts in one go (the batch planner this section replaces in Requests).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useHas } from '@/lib/access/useAccess';
import {
  KIND, amount, campaignCount, itemCount, dayText, monthEnd, monthText, monthWeeks, planName, platformWord, plansApi, postCount,
  type PlanCampaign, type PlanItem, type PlanPost,
} from '@/lib/marketingPlans';
import { BatchList } from '../BatchList';
import { BatchPlanner } from '../BatchPlanner';
import { useStudio } from '../StudioWorkspace';
import { ItemDialog, PaceDialog } from './PlanDialogs';
import { AddButton, Card, ItemRow, type SectionProps } from './PlanSections';

const DAYS: [string, string][] = [['الأحد', 'Sun'], ['الاثنين', 'Mon'], ['الثلاثاء', 'Tue'], ['الأربعاء', 'Wed'], ['الخميس', 'Thu'], ['الجمعة', 'Fri'], ['السبت', 'Sat']];
const DAY_ROWS = 3;

type Entry =
  | { key: string; day: string; kind: 'post'; post: PlanPost }
  | { key: string; day: string; kind: 'item'; item: PlanItem }
  | { key: string; day: string; kind: 'campaign'; campaign: PlanCampaign };

export function MonthSections({ plan, editable, reload, onFail }: SectionProps) {
  const s = useStudio();
  const { ar, text } = s;
  const narrow = useNarrowScreen();
  const canContent = useHas('marketing', 'content.plan');
  const g = plan.gathered ?? { items: [], posts: [], campaigns: [], spent: null, published: {} };
  const month = plan.month ?? plan.starts_on;
  const [adding, setAdding] = useState<string | null>(null);
  const [pace, setPace] = useState(false);
  const [making, setMaking] = useState(false);
  const [editing, setEditing] = useState<PlanItem | null>(null);
  const undoable = useUndoableAction();

  // Every dated thing in the month, on its day: posts, lines of any plan, and each campaign on the day it starts (or the
  // month's first day when it started before).
  const entries = useMemo<Entry[]>(() => [
    ...g.posts.filter((p) => p.at).map((p) => ({ key: `p${p.id}`, day: p.at!.slice(0, 10), kind: 'post' as const, post: p })),
    ...g.items.filter((i) => i.starts_on).map((i) => ({ key: `i${i.id}`, day: i.starts_on! < plan.starts_on ? plan.starts_on : i.starts_on!, kind: 'item' as const, item: i })),
    ...g.campaigns.map((c) => ({ key: `c${c.id}`, day: !c.starts_on || c.starts_on < plan.starts_on ? plan.starts_on : c.starts_on, kind: 'campaign' as const, campaign: c })),
  ], [g, plan.starts_on]);
  const loose = g.posts.filter((p) => !p.plan_id);

  // Where the month's work comes from: each plan once, with how much of the month it brings.
  const sources = useMemo(() => {
    const by = new Map<string, { name: string; kind: string; posts: number; items: number; campaigns: number; money: number }>();
    const add = (id: string | null | undefined, name: string, kind: string, part: 'posts' | 'items' | 'campaigns', money = 0) => {
      const key = id ?? 'none';
      const row = by.get(key) ?? { name, kind, posts: 0, items: 0, campaigns: 0, money: 0 };
      row[part] += 1; row.money += money; by.set(key, row);
    };
    const nameOf = (x: { plan_kind?: string | null; plan_name?: string | null; plan_month?: string | null }) => planName({ kind: (x.plan_kind ?? null) as never, name: x.plan_name ?? null, month: x.plan_month ?? null }, ar);
    for (const p of g.posts) add(p.plan_id, p.plan_id ? nameOf(p) : text('خارج أي خطة', 'In no plan'), p.plan_kind ?? '', 'posts');
    for (const i of g.items) add(i.plan_id, nameOf(i), i.plan_kind ?? '', 'items', Number(i.budget ?? 0));
    for (const c of g.campaigns) add(c.plan_id, c.plan_id ? nameOf(c) : text('خارج أي خطة', 'In no plan'), c.plan_kind ?? '', 'campaigns', Number(c.month_share ?? 0));
    return [...by.entries()].map(([id, row]) => ({ id, ...row }));
  }, [g, ar, text]);
  const monthMoney = g.campaigns.reduce((t, c) => t + Number(c.month_share ?? 0), 0) + g.items.filter((i) => !i.campaign_id).reduce((t, i) => t + Number(i.budget ?? 0), 0);

  const attachLoose = () => {
    const ids = loose.map((p) => p.id);
    void undoable.run({
      message: text(`ضُمّ إلى الخطة ${postCount(ids.length)}`, `${ids.length} posts joined the plan`),
      action: async () => { await plansApi.attach({ plan_id: plan.id, content_ids: ids }); await reload(); },
      // Undo returns them to no plan: they had none.
      undo: async () => { await plansApi.attach({ plan_id: plan.id, content_ids: ids, detach: true }); await reload(); },
    }).catch((e: unknown) => onFail(e, ['لم تُضمّ المنشورات. لم يتغيّر شيء.', 'The posts did not join. Nothing changed.']));
  };

  const entryView = (e: Entry) => {
    if (e.kind === 'post') {
      const p = e.post;
      return <Link to={s.href(`/m/content/${p.id}`)} className="mp-day__entry mp-day__entry--post" data-loose={!p.plan_id || undefined}>
        <bdi>{p.title}</bdi>{!p.plan_id && <span className="standard-visually-hidden">{text('، خارج أي خطة', ', in no plan')}</span>}</Link>;
    }
    if (e.kind === 'campaign') {
      const c = e.campaign;
      return <Link to={s.href(`/m/campaigns/${c.id}`)} className="mp-day__entry mp-day__entry--campaign"><bdi>{c.name}</bdi></Link>;
    }
    return <span className="mp-day__entry mp-day__entry--item"><bdi>{e.item.title || e.item.linked_title}</bdi></span>;
  };

  return (
    <>
      <Card id="mp-weeks" title={text(`أسابيع ${monthText(month, true)}`, `Weeks of ${monthText(month, false)}`)}
        help={text('كل ما في الشهر من كل خطط العميل: المنشورات في أيامها، والأعمال، والحملات في يوم بدايتها. المنشور المحاط بخط متقطع ليس في أي خطة بعد.',
          'Everything in the month from every plan of the client: posts on their days, lines of work, and campaigns on the day they start. A post with a dashed edge is in no plan yet.')}
        action={<AddButton label={text('إضافة عمل', 'Add work')} onClick={() => setAdding(plan.starts_on)} editable={editable} />}>
        {entries.length === 0 ? <EmptyLine message={text('لا شيء في هذا الشهر بعد. جهّز منشورات الشهر أو أضف عملًا.', 'Nothing in this month yet. Make the month’s posts or add work.')} /> : narrow ? (
          <ul className="mp-agenda">
            {[...entries].sort((a, b) => a.day.localeCompare(b.day)).map((e) => (
              <li key={e.key}><span className="mp-agenda__day">{dayText(e.day, ar)}</span>{entryView(e)}</li>
            ))}
          </ul>
        ) : (
          <table className="mp-weekgrid">
            <thead><tr>{DAYS.map(([a, b]) => <th key={a} scope="col">{ar ? a : b}</th>)}</tr></thead>
            <tbody>
              {monthWeeks(month).map((week, w) => (
                <tr key={w}>
                  {week.map((day, i) => {
                    if (!day) return <td key={i} className="mp-day mp-day--out" />;
                    const here = entries.filter((e) => e.day === day);
                    return (
                      <td key={day} className="mp-day">
                        <span className="mp-day__no" aria-label={dayText(day, ar)}>{Number(day.slice(8))}</span>
                        <ul>{here.slice(0, DAY_ROWS).map((e) => <li key={e.key}>{entryView(e)}</li>)}</ul>
                        {here.length > DAY_ROWS && <span className="mp-day__more">{text(`+${here.length - DAY_ROWS} أخرى`, `+${here.length - DAY_ROWS} more`)}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="mp-pair">
        <Card id="mp-sources" title={text('من أين يأتي عمل الشهر', 'Where the month’s work comes from')}
          help={text('كل منشور أو حملة يتبع خطة واحدة، فتظهر هنا مع خطته. ميزانية الحملة تبقى على خطتها، والرقم هنا حصة الشهر منها بعدد أيامها.',
            'Each post or campaign belongs to one plan and shows here with it. A campaign’s budget stays on its plan; the figure here is the month’s part of it, by its days.')}>
          {sources.length === 0 ? <EmptyLine message={text('لا مصادر بعد.', 'No sources yet.')} /> : (
            <ul className="mp-rows">
              {sources.map((x) => (
                <li key={x.id} className="mp-rowline">
                  {x.id !== 'none' && x.id !== plan.id ? <Link className="mp-rowline__name" to={s.href(`/m/plans/${x.id}`)}><bdi>{x.name}</bdi></Link> : <span className="mp-rowline__name"><bdi>{x.id === plan.id ? text('هذه الخطة', 'This plan') : x.name}</bdi></span>}
                  <span className="mp-rowline__meta">{[x.kind && KIND[x.kind as keyof typeof KIND] ? text(...KIND[x.kind as keyof typeof KIND]) : '', x.posts ? text(postCount(x.posts), `${x.posts} posts`) : '', x.campaigns ? text(campaignCount(x.campaigns), `${x.campaigns} campaigns`) : '', x.items ? text(itemCount(x.items), `${x.items} lines`) : ''].filter(Boolean).join(' · ')}</span>
                  {x.money > 0 && <bdi className="mp-rowline__money">{amount(x.money, ar)}</bdi>}
                </li>
              ))}
              <li className="mp-rowline mp-rowline--total"><span className="mp-rowline__name">{text('تكلفة الشهر', 'The month’s cost')}</span><bdi className="mp-rowline__money">{amount(monthMoney, ar)}</bdi></li>
            </ul>
          )}
          {loose.length > 0 && (
            <div className="mp-loose">
              <p>{text(`${postCount(loose.length)} في الشهر خارج أي خطة.`, `${loose.length} posts in the month are in no plan.`)}</p>
              <Button tone="secondary" onClick={attachLoose} disabledReason={editable ? undefined : text('يحتاج صلاحية «إدارة خطط التسويق».', 'Needs the Manage marketing plans permission.')}>{text('ضمّها إلى هذه الخطة', 'Add them to this plan')}</Button>
            </div>
          )}
        </Card>

        <Card id="mp-pace" title={text('الوتيرة والمحاور', 'Pace and themes')}
          action={editable ? <Button tone="quiet" onClick={() => setPace(true)}>{text('تعديل', 'Edit')}</Button> : undefined}>
          {Object.keys(plan.cadence ?? {}).length === 0 && !plan.themes?.length
            ? <EmptyLine message={text('لا وتيرة ولا محاور بعد.', 'No pace or themes yet.')} action={editable ? { label: text('حدّد الوتيرة', 'Set the pace'), onClick: () => setPace(true) } : undefined} />
            : <>
              <ul className="mp-rows">
                {Object.entries(plan.cadence ?? {}).map(([platform, perWeek]) => {
                  const target = Math.round(Number(perWeek) * (Number(monthEnd(month).slice(8)) / 7));
                  const out = g.published?.[platform] ?? 0;
                  return (
                    <li key={platform} className="mp-rowline">
                      <span className="mp-rowline__name">{platformWord(platform, ar)}</span>
                      <span className="mp-rowline__meta">{text(`${perWeek} في الأسبوع · نحو ${target} في الشهر`, `${perWeek} a week · about ${target} this month`)}</span>
                      <StatusChip tone={out >= target ? 'success' : 'quiet'}>{text(`نُشر ${out}`, `${out} out`)}</StatusChip>
                    </li>
                  );
                })}
              </ul>
              {plan.themes?.length > 0 && <ul className="mp-themes">{plan.themes.map((t) => (
                <li key={t.theme}><strong>{t.theme}</strong>{t.how_often && <> · {t.how_often}</>}{t.about && <span className="mp-themes__about"> — {t.about}</span>}</li>
              ))}</ul>}
            </>}
        </Card>
      </div>

      <Card id="mp-made" title={text('منشورات الشهر الدورية', 'The month’s regular posts')}
        help={text('جهّز منشورات الشهر دفعة واحدة على نمط أسبوعي؛ تدخل هذه الخطة مباشرة وتظهر في الطلبات والتقويم. التراجع عن دفعة يؤرشف ما لم يبدأ العمل عليه فقط.',
          'Make the month’s posts in one go from a weekly pattern; they join this plan at once and show in Requests and on the calendar. Undoing a batch archives only what nobody has started.')}
        action={<Button tone="secondary" onClick={() => setMaking(true)} disabledReason={!editable ? text('يحتاج صلاحية «إدارة خطط التسويق».', 'Needs the Manage marketing plans permission.') : !canContent ? text('يحتاج صلاحية «إنشاء المحتوى والدفعات ومواعيد النشر والمواضع».', 'Needs the “Create content and batches, posting dates, placements” permission.') : undefined}>
          {text('جهّز منشورات الشهر', 'Make the month’s posts')}</Button>}>
        {plan.batches.length === 0 ? <EmptyLine message={text('لم تُصنع منشورات الشهر بعد.', 'The month’s posts are not made yet.')} />
          : <BatchList key={plan.batches.map((b) => b.id).join()} only={plan.batches.map((b) => b.id)} />}
      </Card>

      {plan.items.length > 0 && (
        <Card id="mp-own" title={text('أعمال هذه الخطة', 'This plan’s own work')}>
          <ul className="mp-items">{plan.items.map((i) => <ItemRow key={i.id} item={i} plan={plan} editable={editable} onEdit={() => setEditing(i)} />)}</ul>
        </Card>
      )}

      {adding && <ItemDialog plan={plan} item={null} day={adding} onClose={() => setAdding(null)} onSaved={reload} />}
      {editing && <ItemDialog plan={plan} item={editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {pace && <PaceDialog plan={plan} onClose={() => setPace(false)} onSaved={reload} />}
      {making && <BatchPlanner range={{ starts_on: plan.starts_on, ends_on: plan.ends_on, name: planName(plan, ar) }} onClose={() => setMaking(false)}
        onCreated={async (batchId) => { await plansApi.attach({ plan_id: plan.id, batch_id: batchId }); await reload(); }} />}
    </>
  );
}
