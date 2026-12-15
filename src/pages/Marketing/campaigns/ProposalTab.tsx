/**
 * «المقترح»: the campaign the agent prepared from a project, a goal and a budget. Expected numbers come only from the
 * company's own past results; with none, none are shown. The person who asked may change the budget, dates, platform
 * amounts and limits; the person who approves spending approves it or sets it aside. Nothing is spent before that.
 */
import { useState } from 'react';
import { Bot } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import type { ProposalPlan, ProposalPlatform } from '@/lib/marketingCampaigns/api';
import { dateText, useStudio } from '../StudioWorkspace';
import type { TabProps } from './CampaignPage';
import { factValue } from '../workspace/facts';
import { useFactNames } from '../workspace/useFactNames';
import { proposalLine } from './proposalLines';
import { GOAL_WORDS, arabicCount, clientApprovalWait, errorText, numberOrNull, platformWord, say } from './words';

type F = TabProps['f'];
/** A price or area the inventory gives as a number or a range; anything else is not shown. */
function rangeText(v: unknown, show: (n: number) => string): string | null {
  if (typeof v === 'number') return show(v);
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (v && typeof v === 'object') {
    const r = v as { min?: unknown; max?: unknown };
    const lo = typeof r.min === 'number' ? r.min : null, hi = typeof r.max === 'number' ? r.max : null;
    if (lo != null && hi != null) return lo === hi ? show(lo) : `${show(lo)} – ${show(hi)}`;
    if (lo != null) return show(lo);
    if (hi != null) return show(hi);
  }
  return null;
}
const span = (lo: number | null, hi: number | null, f: F) => (lo == null || hi == null ? '—' : lo === hi ? f.n(lo) : `${f.n(lo)} – ${f.n(hi)}`);

export function ProposalTab({ data, api, f, reload, ask }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const proposal = data.proposal;
  const [editing, setEditing] = useState(false);
  const names = useFactNames();
  if (!proposal) return null;
  const plan = proposal.plan;
  const c = data.campaign;
  const waiting = proposal.status === 'proposed';
  const noHistory = plan.history.cost_per_visit == null;
  const chosen = plan.tiers.find((x) => x.chosen) ?? null;
  const goal = `${say(ar, GOAL_WORDS[plan.goal_kind], plan.goal_kind)}${plan.goal_count ? ` · ${f.n(plan.goal_count)}` : ''}`;
  const unitTypes = Array.isArray(plan.inventory.unit_types) && plan.inventory.unit_types.length > 0 ? factValue('unit_types', plan.inventory.unit_types, ar, names) : null;
  const price = rangeText(plan.inventory.price, (n) => f.money(n));
  const area = rangeText(plan.inventory.area, (n) => f.n(n));
  const approveBlocked = !data.can.agent_approve ? t('اعتماد المقترح يحتاج صلاحية اعتماد عمل الوكيل.', 'Approving the proposal needs the agent approval permission.') : clientApprovalWait(ar, proposal, 'proposal');
  // Counted nouns as Arabic says them (7 أسابيع، 12 أسبوعاً); English keeps its plural.
  const weeks = (n: number) => (ar ? arabicCount(n, { one: 'أسبوع واحد', two: 'أسبوعان', few: 'أسابيع', many: 'أسبوعاً', bare: 'أسبوع' }, f.n) : `${f.n(n)} ${n === 1 ? 'week' : 'weeks'}`);
  const afterVisits = (n: number) => (ar ? arabicCount(n, { one: 'زيارة واحدة', two: 'زيارتين', few: 'زيارات', many: 'زيارة', bare: 'زيارة' }, f.n) : `${f.n(n)} ${n === 1 ? 'visit' : 'visits'}`);
  const visits = (n: number) => (ar ? arabicCount(n, { one: 'زيارة واحدة', two: 'زيارتان', few: 'زيارات', many: 'زيارة', bare: 'زيارة' }, f.n) : `${f.n(n)} ${n === 1 ? 'visit' : 'visits'}`);
  const unitsLeft = (n: number) => (ar ? arabicCount(n, { one: 'وحدة واحدة', two: 'وحدتين', few: 'وحدات', many: 'وحدة', bare: 'وحدة' }, f.n) : `${f.n(n)} ${n === 1 ? 'unit is' : 'units are'}`);

  return (
    <div className="cmp-stack">
      <div className="cmp-section-head">
        <h2><Bot size={20} aria-hidden="true" /> {t('مقترح الوكيل', 'The agent’s proposal')}</h2>
        <StatusChip tone={waiting ? 'sand' : 'success'}>{waiting ? t('بانتظار الاعتماد', 'Waiting for approval') : t(`اعتُمد ${dateText(proposal.approved_at, ar)}`, `Approved ${dateText(proposal.approved_at, ar)}`)}</StatusChip>
        {plan.edited_by_person && <StatusChip tone="quiet">{t('عدّله الفريق', 'Edited by the team')}</StatusChip>}
        <HelpButton topic={t('مقترح الوكيل', 'The agent’s proposal')}>{t('يقرأ الوكيل المخزون ونتائج حملاتكم السابقة والمنصات المتصلة قبل اقتراح أي رقم. الأرقام المتوقعة تقدير من نتائجكم، وتتحدث مع النتائج الفعلية. ولا يُصرف شيء قبل الاعتماد.', 'The agent reads the inventory, your past campaign results and the connected platforms before proposing any number. Expected numbers are estimates from your own results and update with actual results. Nothing is spent before approval.')}</HelpButton>
        {waiting && (
          <div className="cmp-section-head__actions">
            {data.can.agent_request && !editing && <Button tone="secondary" onClick={() => setEditing(true)}>{t('عدّل المقترح', 'Edit the proposal')}</Button>}
            {data.can.agent_request && <Button tone="quiet" onClick={() => ask({ title: t('وضع المقترح جانباً', 'Set the proposal aside'), actionLabel: t('ضعه جانباً', 'Set it aside'),
              consequence: t('لا تُطلق هذه الحملة ولا يُصرف لها شيء. يمكن طلب مقترح جديد لاحقاً.', 'This campaign is not launched and nothing is spent on it. A new proposal can be asked for later.'),
              run: () => api.decideProposal(c.id, 'discard') })}>{t('ضعه جانباً', 'Set it aside')}</Button>}
            <Button tone="secondary" disabledReason={approveBlocked} onClick={() => ask({ title: t('اعتماد المقترح', 'Approve the proposal'), actionLabel: t('اعتمد المقترح', 'Approve the proposal'),
              consequence: t(`تُعتمد ميزانية ${f.money(plan.budget)} لهذه الحملة من ${dateText(plan.starts_on, ar)} إلى ${dateText(plan.ends_on, ar)}، ويعمل الوكيل ضمن الحدود المكتوبة هنا.`, `A budget of ${f.money(plan.budget)} is approved for this campaign from ${dateText(plan.starts_on, ar)} to ${dateText(plan.ends_on, ar)}, and the agent works within the limits written here.`),
              run: () => api.decideProposal(c.id, 'approve') })}>{t('اعتمد المقترح', 'Approve the proposal')}</Button>
          </div>
        )}
      </div>
      <KeyFigures className="app-kpis cmp-figures" label={t('المقترح باختصار', 'The proposal in short')} items={[
        { key: 'goal', label: t('الهدف', 'Goal'), value: goal, kind: 'text', hint: plan.goal_text ?? undefined },
        { key: 'budget', label: t('الميزانية', 'Budget'), value: f.money(plan.budget), kind: 'text', hint: `${weeks(plan.weeks)} · ${dateText(plan.starts_on, ar)} ${t('إلى', 'to')} ${dateText(plan.ends_on, ar)}` },
        { key: 'visits', label: t('زيارات متوقعة', 'Expected visits'), value: noHistory || !chosen ? '—' : span(chosen.visits_low, chosen.visits_high, f), kind: 'text', hint: noHistory ? t('لا نتائج سابقة للتقدير', 'No past results to estimate from') : t('تقدير', 'Estimate') },
        { key: 'sales', label: t('مبيعات متوقعة', 'Expected sales'), value: noHistory || !chosen ? '—' : span(chosen.sales_low, chosen.sales_high, f), kind: 'text', hint: noHistory ? t('لا نتائج سابقة للتقدير', 'No past results to estimate from') : t('قد يكتمل بعضها لاحقاً', 'Some may close later') },
      ]} />
      {noHistory && <p className="cmp-line" role="note">{t('لا توجد نتائج حملات سابقة لهذا العميل يُقدَّر منها، لذلك لا تظهر أرقام متوقعة. تظهر بعد أن تجمع الحملات أولى نتائجها.', 'There are no past campaign results for this client to estimate from, so no expected numbers are shown. They appear once campaigns gather their first results.')}</p>}
      {plan.question && (
        <section className="cmp-box cmp-question" aria-labelledby="cmp-question">
          <h3 id="cmp-question">{t('معلومة يحتاجها الوكيل من الفريق', 'Something the agent needs from the team')}</h3>
          <p>{ar ? plan.question.ar : plan.question.en}</p>
          <p className="cmp-quiet">{t(`المتوقع ${visits(plan.question.expected_weekly_visits)} في الأسبوع، والمعدل الحالي ${visits(plan.question.current_weekly_visits)}.`, `Expected ${f.n(plan.question.expected_weekly_visits)} visits a week; the current rate is ${f.n(plan.question.current_weekly_visits)}.`)}</p>
        </section>
      )}
      {editing && waiting ? <EditProposal plan={plan} campaignId={c.id} api={api} f={f} onClose={() => setEditing(false)} onSaved={reload} /> : (
        <div className="cmp-columns cmp-columns--record">
          <div className="cmp-stack">
            <section className="cmp-box" aria-labelledby="cmp-split">
              <h3 id="cmp-split">{t('المنصات وتوزيع الميزانية', 'Platforms and budget split')}</h3>
              <ul className="cmp-log">
                {plan.platforms.map((p) => (
                  <li key={p.platform}>
                    <div className="cmp-log__top"><strong>{platformWord(ar, p.platform)}</strong><span><bdi>{f.money(p.amount)}</bdi> · <bdi>{f.n(p.share)}%</bdi></span></div>
                    <p className="cmp-quiet">{ar ? p.reason_ar : p.reason_en}</p>
                  </li>
                ))}
              </ul>
            </section>
            <section className="cmp-box" aria-labelledby="cmp-tiers">
              <h3 id="cmp-tiers">{t('كم نحتاج من الميزانية؟', 'How much budget do we need?')}</h3>
              <table className="cmp-table">
                <thead><tr><th scope="col">{t('الميزانية', 'Budget')}</th><th scope="col">{t('الزيارات المتوقعة', 'Expected visits')}</th><th scope="col">{t('المبيعات المتوقعة', 'Expected sales')}</th></tr></thead>
                <tbody>{plan.tiers.map((x) => (
                  <tr key={x.budget} className={x.chosen ? 'cmp-table__chosen' : undefined}>
                    <th scope="row"><bdi>{f.money(x.budget)}</bdi>{x.chosen && <> <StatusChip tone="sand">{t('المقترحة', 'Proposed')}</StatusChip></>}</th>
                    <td><bdi>{noHistory ? '—' : span(x.visits_low, x.visits_high, f)}</bdi></td><td><bdi>{noHistory ? '—' : span(x.sales_low, x.sales_high, f)}</bdi></td>
                  </tr>))}</tbody>
              </table>
            </section>
            <section className="cmp-box" aria-labelledby="cmp-messages">
              <h3 id="cmp-messages">{t('الرسائل والإعلانات', 'Messages and ads')}</h3>
              {plan.messages.length === 0 ? <p className="cmp-quiet">{t('لا رسائل مقترحة.', 'No messages proposed.')}</p> : (
                <ul className="cmp-log">{plan.messages.map((m) => (
                  <li key={m.angle}><strong>{ar ? m.title_ar : m.title_en}</strong><p>{proposalLine(m, plan.inventory, ar, names)}</p>
                    <p className="cmp-quiet">{m.platforms.map((p) => platformWord(ar, p)).join('، ')}</p></li>))}</ul>
              )}
            </section>
          </div>
          <div className="cmp-stack">
            <section className="cmp-box" aria-labelledby="cmp-inventory">
              <h3 id="cmp-inventory">{t('ما قرأه الوكيل', 'What the agent read')}</h3>
              <dl className="cmp-facts cmp-facts--two">
                <div><dt>{t('المشروع', 'Project')}</dt><dd><bdi>{plan.project_name ?? '—'}</bdi></dd></div>
                <div><dt>{t('الوحدات المتاحة', 'Available units')}</dt><dd>{plan.inventory.sold_out ? t('نفدت', 'Sold out') : <bdi>{f.n(plan.inventory.available_units)}</bdi>}</dd></div>
                {price && <div><dt>{t('السعر', 'Price')}</dt><dd><bdi>{price}</bdi></dd></div>}
                {area && <div><dt>{t('المساحة (م²)', 'Area (m²)')}</dt><dd><bdi>{area}</bdi></dd></div>}
                {unitTypes && unitTypes !== '—' && <div><dt>{t('أنواع الوحدات', 'Unit types')}</dt><dd>{unitTypes}</dd></div>}
                <div><dt>{t('حملات سابقة', 'Past campaigns')}</dt><dd><bdi>{f.n(plan.history.campaigns)}</bdi></dd></div>
                {!noHistory && <div><dt>{t('تكلفة الزيارة سابقاً', 'Past cost per visit')}</dt><dd><bdi>{f.money(plan.history.cost_per_visit)}</bdi></dd></div>}
                {!noHistory && plan.history.visit_to_sale != null && <div><dt>{t('من الزيارة إلى البيع', 'Visit to sale')}</dt><dd><bdi>{f.n(Math.round(plan.history.visit_to_sale * 100))}%</bdi></dd></div>}
              </dl>
              {plan.steps.length > 0 && <ol className="cmp-steps-list">{plan.steps.map((x, i) => <li key={i}>{ar ? x.ar : x.en}</li>)}</ol>}
            </section>
            <section className="cmp-box" aria-labelledby="cmp-audiences">
              <h3 id="cmp-audiences">{t('الجمهور', 'Audiences')}</h3>
              {plan.audiences.length === 0 ? <p className="cmp-quiet">{t('لا جمهور مقترح.', 'No audience proposed.')}</p>
                : <ul className="cmp-plain">{plan.audiences.map((a, i) => <li key={i}>{ar ? a.ar : a.en}</li>)}</ul>}
            </section>
            <section className="cmp-box" aria-labelledby="cmp-landing">
              <h3 id="cmp-landing">{t('وجهة الإعلان', 'Where the ads lead')}</h3>
              <p>{ar ? plan.landing.ar : plan.landing.en}</p>
            </section>
            <section className="cmp-box" aria-labelledby="cmp-plan-limits">
              <h3 id="cmp-plan-limits">{t('حدود تصرف الوكيل', 'What the agent may do')}</h3>
              <ul className="cmp-plain">
                {plan.limits.pause_cost_per_visit != null && <li>{t(`يوقف الإعلان الذي تتجاوز زيارته ${f.money(plan.limits.pause_cost_per_visit)}`, `Pauses an ad whose visit costs over ${f.money(plan.limits.pause_cost_per_visit)}`)}</li>}
                {plan.limits.shift_pct != null && <li>{t(`ينقل حتى ${f.n(plan.limits.shift_pct)}% بين المنصات`, `Moves up to ${f.n(plan.limits.shift_pct)}% between platforms`)}</li>}
                {plan.limits.pause_after_visits != null && <li>{t(`يحكم على الإعلان بعد ${afterVisits(plan.limits.pause_after_visits)}`, `Judges an ad after ${afterVisits(plan.limits.pause_after_visits)}`)}</li>}
                {plan.limits.stop_units_left != null && <li>{t(`يوقف الحملة عند بقاء ${unitsLeft(plan.limits.stop_units_left)}`, `Stops the campaign when ${unitsLeft(plan.limits.stop_units_left)} left`)}</li>}
                <li><strong>{t(`لا يتجاوز ${f.money(plan.limits.max_total ?? plan.budget)} أبداً`, `Never goes over ${f.money(plan.limits.max_total ?? plan.budget)}`)}</strong></li>
              </ul>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function EditProposal({ plan, campaignId, api, f, onClose, onSaved }: { plan: ProposalPlan; campaignId: string; api: TabProps['api']; f: F; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const [budget, setBudget] = useState(String(plan.budget));
  const [starts, setStarts] = useState(plan.starts_on);
  const [ends, setEnds] = useState(plan.ends_on);
  const [amounts, setAmounts] = useState<Record<string, string>>(Object.fromEntries(plan.platforms.map((p) => [p.platform, String(p.amount)])));
  const [shift, setShift] = useState(plan.limits.shift_pct == null ? '' : String(plan.limits.shift_pct));
  const [pauseCost, setPauseCost] = useState(plan.limits.pause_cost_per_visit == null ? '' : String(plan.limits.pause_cost_per_visit));
  const [pauseAfter, setPauseAfter] = useState(plan.limits.pause_after_visits == null ? '' : String(plan.limits.pause_after_visits));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const total = numberOrNull(budget);
  const parts = plan.platforms.map((p) => ({ p, n: numberOrNull(amounts[p.platform] ?? '') }));
  const sum = parts.reduce((x, y) => x + (y.n ?? 0), 0);
  const shiftN = numberOrNull(shift), afterN = numberOrNull(pauseAfter), costN = numberOrNull(pauseCost);
  const reason = total == null || total <= 0 ? t('اكتب الميزانية.', 'Enter the budget.')
    : !starts || !ends || starts > ends ? t('اختر تاريخ بداية قبل النهاية.', 'Choose a start date before the end date.')
      : parts.some((x) => x.n == null || x.n < 0) ? t('اكتب مبلغ كل منصة، ولو كان صفراً.', 'Enter an amount for each platform, even zero.')
        : sum > total ? t(`مبالغ المنصات معاً ${f.money(sum)}، وهي أكبر من الميزانية.`, `The platform amounts add up to ${f.money(sum)}, more than the budget.`)
          : shift && (shiftN == null || shiftN < 0 || shiftN > 50) ? t('النقل بين المنصات من 0 إلى 50%.', 'Moving between platforms is 0 to 50%.')
            : pauseAfter && (afterN == null || afterN < 1 || afterN > 100) ? t('الحكم على الإعلان بعد 1 إلى 100 زيارة.', 'Judge an ad after 1 to 100 visits.') : undefined;
  async function save() {
    if (reason || total == null) return;
    setBusy(true);
    try {
      const platforms: ProposalPlatform[] = parts.map(({ p, n }) => ({ ...p, amount: n ?? 0, share: total ? Math.round(((n ?? 0) / total) * 100) : 0 }));
      await api.editProposal(campaignId, { budget: total, starts_on: starts, ends_on: ends, platforms,
        limits: { ...plan.limits, shift_pct: shiftN ?? plan.limits.shift_pct, pause_after_visits: afterN ?? plan.limits.pause_after_visits, pause_cost_per_visit: pauseCost ? costN : null, max_total: total } });
      await onSaved();
      onClose();
    } catch (e) {
      console.error('[campaigns] proposal edit', e);
      setFailure((x) => ({ message: errorText(e, ar, ['لم تُحفظ التعديلات. ما كتبته ما زال هنا.', 'The changes were not saved. What you entered is still here.']), attempt: (x?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  }
  return (
    <section className="cmp-box cmp-form" aria-labelledby="cmp-edit-proposal">
      <h3 id="cmp-edit-proposal">{t('تعديل المقترح', 'Edit the proposal')}</h3>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      <FormRow>
        <DecimalMoneyField label={t('الميزانية', 'Budget')} required value={budget} onChange={setBudget} />
        <DatePicker label={t('تبدأ في', 'Starts on')} value={starts} onChange={setStarts} />
        <DatePicker label={t('تنتهي في', 'Ends on')} value={ends} min={starts || undefined} onChange={setEnds} />
      </FormRow>
      <FormRow>
        {plan.platforms.map((p) => <DecimalMoneyField key={p.platform} label={platformWord(ar, p.platform)} value={amounts[p.platform] ?? ''} onChange={(v) => setAmounts((old) => ({ ...old, [p.platform]: v }))} />)}
      </FormRow>
      <p className={sum > (total ?? 0) ? 'cmp-reason' : 'cmp-quiet'}>{t(`مجموع المنصات ${f.money(sum)} من ${f.money(total)}`, `Platforms total ${f.money(sum)} of ${f.money(total)}`)}</p>
      <FormRow>
        <TextField label={t('النقل بين المنصات (%)', 'Move between platforms (%)')} type="number" inputMode="decimal" min={0} max={50} value={shift} onChange={setShift} />
        <TextField label={t('الحكم بعد عدد زيارات', 'Judge after visits')} type="number" inputMode="numeric" min={1} max={100} value={pauseAfter} onChange={setPauseAfter} />
        <DecimalMoneyField label={t('أوقف الإعلان إذا تجاوزت الزيارة', 'Pause an ad when a visit costs over')} optional value={pauseCost} onChange={setPauseCost} />
      </FormRow>
      <p className="cmp-quiet">{t('الحد الأعلى للصرف هو الميزانية دائماً.', 'The spending ceiling is always the budget.')}</p>
      <div className="cmp-card__actions">
        <Button tone="secondary" busy={busy} disabledReason={reason} onClick={() => void save()}>{t('احفظ التعديلات', 'Save the changes')}</Button>
        <Button tone="quiet" disabled={busy} onClick={onClose}>{t('إلغاء', 'Cancel')}</Button>
      </div>
    </section>
  );
}
