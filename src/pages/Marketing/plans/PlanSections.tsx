/**
 * The work of a plan by its kind: the year's allocation, a season's or a launch's idea, the stages, each project's share,
 * the lines of work and the posts and campaigns that belong to the plan. Each card says what is not there in one line
 * with its first action (P13.S4.5).
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { amountOnly } from '@/components/ui/standard/format';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import {
  ITEM_KIND, ITEM_STATUS, KIND, STATUS, amount, itemCount, currentStage, planName, platformWord, plansApi, postCount, rangeText, todayRiyadh,
  type PlanFile, type PlanItem, type PlanShare, type PlanStage,
} from '@/lib/marketingPlans';
import { useStudio } from '../StudioWorkspace';
import { ItemDialog, ShareDialog, StageDialog } from './PlanDialogs';

export interface SectionProps {
  plan: PlanFile;
  editable: boolean;
  reload: () => Promise<void>;
  onFail: (e: unknown, words: [string, string]) => void;
}

export function Card({ id, title, help, action, children, className = '' }: { id: string; title: string; help?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`mp-card ${className}`.trim()} aria-labelledby={id}>
      <div className="mp-card__head">
        <div className="mp-card__title"><h2 id={id}>{title}</h2>{help && <HelpButton topic={title}>{help}</HelpButton>}</div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A card's one add button, greyed with its reason when it cannot be used (P1.5). */
export function AddButton({ label, onClick, editable }: { label: string; onClick: () => void; editable: boolean }) {
  const { text } = useStudio();
  return <Button tone="secondary" icon={<Plus aria-hidden />} onClick={onClick} disabledReason={editable ? undefined : text('يحتاج صلاحية «إدارة خطط التسويق».', 'Needs the Manage marketing plans permission.')}>{label}</Button>;
}

/** The year's budget as the plans under it took it, with what is left. */
export function AllocationCard({ plan }: { plan: PlanFile }) {
  const s = useStudio();
  const { ar, text } = s;
  const total = plan.budget != null ? Number(plan.budget) : null;
  const given = Number(plan.allocated ?? 0);
  const scale = Math.max(total ?? 0, given) || 1;
  return (
    <Card id="mp-allocation" title={text('توزيع ميزانية السنة', 'The year’s budget')}
      help={text('كل خطة تأخذ ميزانيتها من هذه السنة تظهر هنا بمبلغها. الخطة تُحسب مرة واحدة: ميزانيتها جزء من ميزانية السنة، لا تُضاف إليها.',
        'Each plan taking its budget from this year shows here with its amount. A plan counts once: its budget is part of the year’s, not on top of it.')}>
      {plan.children.length === 0 ? (
        <EmptyLine message={text('لا خطط تأخذ ميزانيتها من هذه السنة بعد. اربط خطة إطلاق أو خطة موسمية بها من «تعديل الخطة» في تلك الخطة.',
          'No plan takes its budget from this year yet. Link a launch or a season to it from Edit plan in that plan.')} />
      ) : (
        <>
          <div className="mp-meter" role="img" aria-label={text(`وُزّع ${amount(given, true)} من ${amount(total, true) || 'ميزانية غير محددة'}`, `${amount(given, false)} given of ${amount(total, false) || 'an unset budget'}`)}>
            {plan.children.filter((c) => c.budget != null).map((c) => <span key={c.id} className={`mp-meter__part mp-meter__part--${c.kind}`} style={{ inlineSize: `${(Number(c.budget) / scale) * 100}%` }} />)}
          </div>
          <ul className="mp-rows">
            {plan.children.map((c) => (
              <li key={c.id} className="mp-rowline">
                <Link to={s.href(`/m/plans/${c.id}`)} className="mp-rowline__name"><bdi>{planName(c, ar)}</bdi></Link>
                <span className="mp-rowline__meta">{text(...KIND[c.kind])} · {rangeText(c.starts_on, c.ends_on, ar)}</span>
                <StatusChip tone={STATUS[c.status][2]}>{ar ? STATUS[c.status][0] : STATUS[c.status][1]}</StatusChip>
                <bdi className="mp-rowline__money">{c.budget != null ? amount(c.budget, ar) : text('بلا ميزانية', 'No budget')}</bdi>
              </li>
            ))}
            {total != null && <li className="mp-rowline mp-rowline--total"><span className="mp-rowline__name">{given > total ? text('تجاوز السنة', 'Over the year') : text('لم يُوزَّع بعد', 'Not given yet')}</span>
              <bdi className="mp-rowline__money">{amount(Math.abs(total - given), ar)}</bdi></li>}
          </ul>
        </>
      )}
    </Card>
  );
}

export function IdeaCard({ plan }: { plan: PlanFile }) {
  const { text } = useStudio();
  return (
    <Card id="mp-idea" title={plan.kind === 'seasonal' ? text('فكرة الموسم', 'The season’s idea') : text('فكرة الإطلاق', 'The launch idea')}>
      <p className="mp-idea" dir="auto">{plan.idea}</p>
    </Card>
  );
}

/** A launch's stages (or the year's quarters): the one running now marked, each with its dates, purpose and budget. */
export function StagesCard({ plan, editable, reload, onFail }: SectionProps) {
  const s = useStudio();
  const { ar, text } = s;
  const [editing, setEditing] = useState<PlanStage | 'new' | null>(null);
  const [removing, setRemoving] = useState<PlanStage | null>(null);
  const today = todayRiyadh();
  const now = currentStage(plan.stages, today);
  const annual = plan.kind === 'annual';
  const title = annual ? text('الأرباع', 'Quarters') : text('المراحل', 'Stages');
  const lines = (stage: PlanStage) => plan.items.filter((i) => i.stage_id === stage.id && i.status !== 'cancelled').length;
  return (
    <Card id="mp-stages" title={title}
      help={annual ? undefined : text('مراحل الإطلاق المعتادة: التشويق لجمع قائمة اهتمام، والافتتاح، والبيع المستمر حسب الفئات الأعلى طلبًا، ثم الدفعة الأخيرة.',
        'The usual launch stages: a teaser to gather interest, the opening, steady sales by the most wanted types, then the last units.')}
      action={<AddButton label={annual ? text('إضافة ربع', 'Add a quarter') : text('إضافة مرحلة', 'Add a stage')} onClick={() => setEditing('new')} editable={editable} />}>
      {plan.stages.length === 0 ? (
        <EmptyLine message={annual ? text('لا أرباع بعد.', 'No quarters yet.') : text('لا مراحل بعد. أضف التشويق والافتتاح والبيع المستمر، أو اطلب مسودة من الوكيل عند إنشاء خطة.', 'No stages yet. Add the teaser, the opening and steady sales, or ask the agent for a draft when you make a plan.')} />
      ) : (
        <ol className="mp-stages">
          {plan.stages.map((st) => (
            <li key={st.id} className="mp-stage" data-now={st.id === now?.id && st.starts_on <= today && today <= st.ends_on ? true : undefined}>
              <span className="mp-stage__no" aria-hidden="true">{st.ord}</span>
              <span className="mp-stage__text">
                <span className="mp-stage__name">{st.name}{st.id === now?.id && st.starts_on <= today && today <= st.ends_on && <StatusChip tone="sand" className="mp-stage__now">{text('الآن', 'Now')}</StatusChip>}</span>
                <span className="mp-stage__meta">{rangeText(st.starts_on, st.ends_on, ar)}{st.purpose && <> · <span dir="auto">{st.purpose}</span></>}{lines(st) > 0 && <> · {text(itemCount(lines(st)), `${lines(st)} lines`)}</>}</span>
              </span>
              {st.budget != null && <bdi className="mp-stage__money">{amount(st.budget, ar)}</bdi>}
              {editable && <ActionsMenu compact ariaLabel={text(`إجراءات المرحلة ${st.name}`, `Actions for stage ${st.name}`)} items={[
                { key: 'edit', label: text('تعديل', 'Edit'), onClick: () => setEditing(st) },
                { key: 'remove', label: text('حذف', 'Remove'), onClick: () => setRemoving(st) },
              ]} />}
            </li>
          ))}
        </ol>
      )}
      {editing && <StageDialog plan={plan} stage={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={reload} />}
      <ConfirmAction open={removing !== null} onClose={() => setRemoving(null)} title={text('حذف المرحلة', 'Remove the stage')}
        consequence={text(`تُحذف «${removing?.name ?? ''}» بتواريخها وميزانيتها، وتبقى أعمالها في الخطة بلا مرحلة.`, `“${removing?.name ?? ''}” is removed with its dates and budget; its lines stay in the plan with no stage.`)}
        actionLabel={text('احذف المرحلة', 'Remove stage')}
        onConfirm={async () => { try { await plansApi.saveStage({ id: removing!.id, delete: true }); setRemoving(null); await reload(); } catch (e) { onFail(e, ['لم تُحذف المرحلة.', 'The stage was not removed.']); throw e; } }} />
    </Card>
  );
}

/** Each project's part in a season or a year, and the company's own. */
export function SharesCard({ plan, editable, reload, onFail }: SectionProps) {
  const s = useStudio();
  const { text } = s;
  const [editing, setEditing] = useState<PlanShare | 'new' | null>(null);
  const [removing, setRemoving] = useState<PlanShare | null>(null);
  const total = plan.shares.reduce((t, x) => t + Number(x.budget ?? 0), 0);
  return (
    <Card id="mp-shares" title={text('حصص المشاريع', 'Project shares')}
      help={text('ما يخص كل مشروع من الخطة: دوره ومخصصه. وللشركة حصة لمحتواها الذي يُنشر باسمها. مجموع الحصص لا يزيد على ميزانية الخطة.',
        'Each project’s part in the plan: its role and its budget. The company’s own share is for content in its name. The shares add up to no more than the plan’s budget.')}
      action={<AddButton label={text('إضافة حصة', 'Add a share')} onClick={() => setEditing('new')} editable={editable} />}>
      {plan.shares.length === 0 ? (
        <EmptyLine message={text('لا حصص بعد. وزّع الخطة على المشاريع المشمولة.', 'No shares yet. Share the plan between the projects in it.')} />
      ) : (
        <div className="mp-table-box">
          <table className="mp-table mp-table--compact">
            <thead><tr><th scope="col">{text('المشروع', 'Project')}</th><th scope="col">{text('دوره', 'Its part')}</th><th scope="col" className="mp-num">{text('المخصص (ر.س)', 'Budget (SAR)')}</th>{editable && <th scope="col"><span className="standard-visually-hidden">{text('إجراءات', 'Actions')}</span></th>}</tr></thead>
            <tbody>
              {plan.shares.map((x) => (
                <tr key={x.id}>
                  <th scope="row"><bdi>{x.project_name ?? text('الشركة', 'The company itself')}</bdi></th>
                  <td dir="auto">{x.role ?? '—'}</td>
                  <td className="mp-num"><bdi>{x.budget != null ? amountOnly(Number(x.budget)) : '—'}</bdi></td>
                  {editable && <td className="mp-go-cell"><ActionsMenu compact ariaLabel={text(`إجراءات حصة ${x.project_name ?? 'الشركة'}`, `Actions for ${x.project_name ?? 'the company'}’s share`)} items={[
                    { key: 'edit', label: text('تعديل', 'Edit'), onClick: () => setEditing(x) },
                    { key: 'remove', label: text('حذف', 'Remove'), onClick: () => setRemoving(x) },
                  ]} /></td>}
                </tr>
              ))}
              <tr className="mp-table__total"><th scope="row">{text('المجموع', 'Total')}</th><td>{plan.budget != null && total > Number(plan.budget) ? <StatusChip tone="danger">{text('أكثر من ميزانية الخطة', 'Over the plan’s budget')}</StatusChip> : ''}</td>
                <td className="mp-num"><bdi>{amountOnly(total)}</bdi></td>{editable && <td />}</tr>
            </tbody>
          </table>
        </div>
      )}
      {editing && <ShareDialog plan={plan} share={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={reload} />}
      <ConfirmAction open={removing !== null} onClose={() => setRemoving(null)} title={text('حذف الحصة', 'Remove the share')}
        consequence={text('تُحذف حصة هذا المشروع ودوره من الخطة. أعماله وحملاته تبقى.', 'This project’s share and role leave the plan. Its work and campaigns stay.')}
        actionLabel={text('احذف الحصة', 'Remove share')}
        onConfirm={async () => { try { await plansApi.saveShare({ plan_id: plan.id, project_id: removing!.project_id, delete: true }); setRemoving(null); await reload(); } catch (e) { onFail(e, ['لم تُحذف الحصة.', 'The share was not removed.']); throw e; } }} />
    </Card>
  );
}

/** One line of work: what, when, its stage, its money and where it stands; a linked post or campaign opens. */
export function ItemRow({ item, plan, onEdit, onRemove, editable, from }: { item: PlanItem; plan?: PlanFile; onEdit?: () => void; onRemove?: () => void; editable: boolean; from?: string | null }) {
  const s = useStudio();
  const { ar, text } = s;
  const stage = plan?.stages.find((x) => x.id === item.stage_id);
  const open = item.campaign_id ? `/m/campaigns/${item.campaign_id}` : item.content_id ? `/m/content/${item.content_id}` : null;
  const [la, le, tone] = ITEM_STATUS[item.status];
  return (
    <li className="mp-item" data-status={item.status}>
      <span className="mp-item__text">
        <span className="mp-item__title">{open ? <Link to={s.href(open)}><bdi>{item.title || item.linked_title}</bdi></Link> : <bdi>{item.title}</bdi>}</span>
        <span className="mp-item__meta">
          {text(...ITEM_KIND[item.kind])}
          {(item.starts_on || item.ends_on) && <> · {rangeText(item.starts_on, item.ends_on, ar)}</>}
          {stage && <> · {stage.name}</>}
          {item.channels.length > 0 && <> · {item.channels.map((c) => platformWord(c, ar)).join('، ')}</>}
          {from && <> · {from}</>}
        </span>
      </span>
      {item.budget != null && <bdi className="mp-item__money">{amount(item.budget, ar)}{item.spent != null && <span className="mp-item__spent"> · {text('صُرف', 'spent')} {amount(item.spent, ar)}</span>}</bdi>}
      <StatusChip tone={tone}>{ar ? la : le}</StatusChip>
      {editable && onEdit && <ActionsMenu compact ariaLabel={text(`إجراءات ${item.title}`, `Actions for ${item.title}`)} items={[
        { key: 'edit', label: text('تعديل', 'Edit'), onClick: onEdit },
        ...(onRemove ? [{ key: 'remove', label: text('حذف من الخطة', 'Remove from the plan'), onClick: onRemove }] : []),
      ]} />}
    </li>
  );
}

/** The plan's lines of work; in a launch, the stage running now comes first. */
export function ItemsCard({ plan, editable, reload, onFail }: SectionProps) {
  const s = useStudio();
  const { text } = s;
  const [editing, setEditing] = useState<PlanItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<PlanItem | null>(null);
  const today = todayRiyadh();
  const now = plan.kind === 'launch' ? currentStage(plan.stages, today) : undefined;
  const items = [...plan.items].sort((a, b) => Number(b.stage_id === now?.id) - Number(a.stage_id === now?.id) || (a.starts_on ?? '9').localeCompare(b.starts_on ?? '9'));
  return (
    <Card id="mp-items" title={now ? text(`الأعمال · ${now.name} أولًا`, `Work · ${now.name} first`) : text('الأعمال', 'Work')}
      help={text('كل عمل في الخطة: منشور أو حملة أو فعالية أو تصوير. تُؤخذ تواريخ الحملة وميزانيتها منها مباشرة، فتُحسب مرة واحدة، ولا تكون في خطتين.',
        'Each piece of work in the plan: a post, a campaign, an event or a shoot. A campaign brings its own dates and budget, so it counts once, and it is never in two plans.')}
      action={<AddButton label={text('إضافة عمل', 'Add work')} onClick={() => setEditing('new')} editable={editable} />}>
      {items.length === 0 ? <EmptyLine message={text('لا أعمال بعد. أضف أول منشور أو حملة أو فعالية.', 'No work yet. Add the first post, campaign or event.')} /> : (
        <ul className="mp-items">
          {items.map((i) => <ItemRow key={i.id} item={i} plan={plan} editable={editable} onEdit={() => setEditing(i)} onRemove={() => setRemoving(i)} />)}
        </ul>
      )}
      {editing && <ItemDialog plan={plan} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={reload} />}
      <ConfirmAction open={removing !== null} onClose={() => setRemoving(null)} title={text('حذف العمل من الخطة', 'Remove the work from the plan')}
        consequence={removing?.campaign_id || removing?.content_id
          ? text('يخرج من الخطة فقط: الحملة أو المنشور نفسه يبقى كما هو، دون خطة.', 'It only leaves the plan: the campaign or post itself stays as it is, in no plan.')
          : text(`يُحذف «${removing?.title ?? ''}» من الخطة بتاريخه وتكلفته.`, `“${removing?.title ?? ''}” is removed from the plan with its date and cost.`)}
        actionLabel={text('احذفه من الخطة', 'Remove from plan')}
        onConfirm={async () => { try { await plansApi.saveItem({ id: removing!.id, delete: true }); setRemoving(null); await reload(); } catch (e) { onFail(e, ['لم يُحذف العمل.', 'The work was not removed.']); throw e; } }} />
    </Card>
  );
}

/** The posts and campaigns that belong to the plan, each counted here and nowhere else. */
export function LinkedCard({ plan }: { plan: PlanFile }) {
  const s = useStudio();
  const { ar, text } = s;
  if (!plan.campaigns.length && !plan.posts.length) return null;
  return (
    <Card id="mp-linked" title={text('حملات الخطة ومنشوراتها', 'The plan’s campaigns and posts')}>
      <ul className="mp-rows">
        {plan.campaigns.map((c) => (
          <li key={c.id} className="mp-rowline">
            <Link to={s.href(`/m/campaigns/${c.id}`)} className="mp-rowline__name"><bdi>{c.name}</bdi></Link>
            <span className="mp-rowline__meta">{text('حملة', 'Campaign')}{(c.starts_on || c.ends_on) && <> · {rangeText(c.starts_on, c.ends_on, ar)}</>}</span>
            <bdi className="mp-rowline__money">{c.budget != null ? amount(c.budget, ar) : '—'}{c.spent != null && <span className="mp-item__spent"> · {text('صُرف', 'spent')} {amount(c.spent, ar)}</span>}</bdi>
          </li>
        ))}
        {plan.posts.slice(0, 10).map((p) => (
          <li key={p.id} className="mp-rowline">
            <Link to={s.href(`/m/content/${p.id}`)} className="mp-rowline__name"><bdi>{p.title}</bdi></Link>
            <span className="mp-rowline__meta">{text('منشور', 'Post')}{p.at && <> · {rangeText(p.at.slice(0, 10), null, ar)}</>}</span>
          </li>
        ))}
      </ul>
      {plan.posts.length > 10 && <p className="mp-line">{text(`وفي التقويم غيرها: ${postCount(plan.posts.length - 10)}.`, `And ${plan.posts.length - 10} more posts on the calendar.`)}</p>}
    </Card>
  );
}
