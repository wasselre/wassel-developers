/**
 * «عمل الوكيل»: whether the agent works on this campaign, what it may do without asking (its limits; the ceiling is
 * always the approved budget), budget requests, and a dated log of every change with its reason and who made it.
 */
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, Switch, TextField } from '@/components/ui/standard/Field';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { Overlay } from '@/components/ui/standard/Overlay';
import type { AgentLimits, BudgetRequest, CampaignAction } from '@/lib/marketingCampaigns/api';
import { dateText, useStudio } from '../StudioWorkspace';
import type { TabProps } from './CampaignPage';
import { ACTION_STATUS_WORDS, ACTION_WORDS, MODE_WORDS, SOURCE_WORDS, WAITING_WORDS, errorText, numberOrNull, say } from './words';

export function AgentTab(props: TabProps) {
  return (
    <div className="cmp-columns cmp-columns--record">
      <ActionsLog {...props} />
      <div className="cmp-stack">
        <AgentState {...props} />
        <Limits {...props} />
        <BudgetRequests {...props} />
      </div>
    </div>
  );
}

function AgentState({ data, api, reload }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const c = data.campaign;
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const on = c.agent_state === 'on';
  const blocked = !data.can.agent_approve ? t('تشغيل الوكيل وإيقافه يحتاج صلاحية اعتماد عمل الوكيل.', 'Turning the agent on or off needs the agent approval permission.')
    : c.budget_approved == null && !on ? t('يعمل الوكيل بعد اعتماد ميزانية الحملة.', 'The agent works once the campaign budget is approved.') : undefined;
  async function change(next: boolean) {
    try { await api.setAgent(c.id, next ? 'on' : 'stopped'); await reload(); } catch (e) {
      console.error('[campaigns] agent', e);
      setFailure((x) => ({ message: errorText(e, ar), attempt: (x?.attempt ?? 0) + 1 }));
    }
  }
  return (
    <section className="cmp-box" aria-labelledby="cmp-agent-state">
      <h2 id="cmp-agent-state">{t('الوكيل', 'The agent')}</h2>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      <Switch label={on ? t('يعمل على هذه الحملة', 'Working on this campaign') : t('متوقف عن هذه الحملة', 'Stopped for this campaign')} checked={on} disabled={Boolean(blocked)}
        description={on ? t('يتصرف ضمن الحدود المعتمدة، ويطلب الاعتماد لما يتجاوزها.', 'It acts within the approved limits and asks for approval beyond them.') : t('لا يغيّر شيئاً في الحملة حتى يُشغَّل.', 'It changes nothing in the campaign until it is turned on.')}
        onChange={(next) => void change(next)} />
      {blocked && <p className="cmp-reason">{blocked}</p>}
    </section>
  );
}

function Limits({ data, api, f, reload }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const c = data.campaign;
  const l = c.agent_limits ?? {};
  const can = data.can.agent_approve;
  const str = (v: number | null | undefined) => (v == null ? '' : String(v));
  const [shift, setShift] = useState(str(l.shift_pct));
  const [pauseCost, setPauseCost] = useState(str(l.pause_cost_per_visit));
  const [pauseAfter, setPauseAfter] = useState(str(l.pause_after_visits));
  const [unitsLeft, setUnitsLeft] = useState(str(l.stop_units_left));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const shiftN = numberOrNull(shift), afterN = numberOrNull(pauseAfter), costN = numberOrNull(pauseCost), unitsN = numberOrNull(unitsLeft);
  const reason = shiftN == null || shiftN < 0 || shiftN > 50 ? t('النقل بين المنصات من 0 إلى 50%.', 'Moving between platforms is 0 to 50%.')
    : afterN == null || afterN < 1 || afterN > 100 || !Number.isInteger(afterN) ? t('الحكم على الإعلان بعد 1 إلى 100 زيارة.', 'Judge an ad after 1 to 100 visits.')
      : (pauseCost && (costN == null || costN <= 0)) || (unitsLeft && (unitsN == null || unitsN < 0 || !Number.isInteger(unitsN))) ? t('راجع الأرقام المكتوبة.', 'Check the numbers entered.') : undefined;
  async function save() {
    if (reason) return;
    setBusy(true);
    try {
      const limits: AgentLimits = { shift_pct: shiftN!, pause_after_visits: afterN!, pause_cost_per_visit: costN, stop_units_left: unitsN };
      await api.setAgent(c.id, c.agent_state === 'on' ? 'on' : 'stopped', limits);
      await reload();
      setSaved(true);
    } catch (e) {
      console.error('[campaigns] limits', e);
      setFailure((x) => ({ message: errorText(e, ar, ['لم تُحفظ الحدود. ما كتبته ما زال هنا.', 'The limits were not saved. What you entered is still here.']), attempt: (x?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  }
  const ceiling = c.budget_approved ?? l.max_total ?? null;
  return (
    <section className="cmp-box" aria-labelledby="cmp-limits">
      <div className="cmp-section-head"><h2 id="cmp-limits">{t('ما يُسمح به دون رجوع', 'Allowed without asking')}</h2>
        <HelpButton topic={t('حدود الوكيل', 'Agent limits')}>{t('يتصرف الوكيل ضمن هذه الحدود بنفسه، ويسجّل كل تغيير مع سببه. زيادة الميزانية أو إضافة منصة أو جمهور تحتاج اعتماداً دائماً.', 'The agent acts within these limits on its own and records every change with its reason. Raising the budget or adding a platform or audience always needs approval.')}</HelpButton></div>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      <p className="cmp-ceiling"><span>{t('الحد الأعلى للصرف', 'Spending ceiling')}</span> <strong><bdi>{ceiling == null ? t('لم تُعتمد ميزانية بعد', 'No budget approved yet') : f.money(ceiling)}</bdi></strong></p>
      <p className="cmp-quiet">{t('هو الميزانية المعتمدة دائماً، ولا يتغير إلا بطلب ميزانية يُعتمد.', 'It is always the approved budget, and changes only through an approved budget request.')}</p>
      <FormRow keepTogether>
        <TextField label={t('النقل بين المنصات (%)', 'Move between platforms (%)')} type="number" inputMode="decimal" min={0} max={50} value={shift} onChange={setShift} disabled={!can} />
        <TextField label={t('الحكم بعد عدد زيارات', 'Judge after visits')} type="number" inputMode="numeric" min={1} max={100} value={pauseAfter} onChange={setPauseAfter} disabled={!can} />
      </FormRow>
      <FormRow keepTogether>
        <DecimalMoneyField label={t('أوقف الإعلان إذا تجاوزت الزيارة', 'Pause an ad when a visit costs over')} optional value={pauseCost} onChange={setPauseCost} disabled={!can} />
        <TextField label={t('أوقف الحملة عند بقاء وحدات', 'Stop the campaign at units left')} type="number" inputMode="numeric" min={0} optional value={unitsLeft} onChange={setUnitsLeft} disabled={!can} />
      </FormRow>
      {can ? <Button tone="secondary" busy={busy} disabledReason={reason} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)} onClick={() => void save()}>{t('احفظ الحدود', 'Save the limits')}</Button>
        : <p className="cmp-reason">{t('تغيير الحدود يحتاج صلاحية اعتماد عمل الوكيل.', 'Changing the limits needs the agent approval permission.')}</p>}
    </section>
  );
}

function BudgetRequests({ data, api, f, reload, ask }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const c = data.campaign;
  const [asking, setAsking] = useState(false);
  const canAsk = data.can.manage || data.can.offline || data.can.budget_plan;
  const open = data.budget_requests.some((b) => b.status === 'pending');
  const STATUS: Record<BudgetRequest['status'], [string, string, 'sand' | 'success' | 'quiet']> = {
    pending: ['ينتظر القرار', 'Waiting for a decision', 'sand'], approved: ['اعتُمد', 'Approved', 'success'], refused: ['رُفض', 'Refused', 'quiet'], withdrawn: ['سُحب', 'Withdrawn', 'quiet'],
  };
  return (
    <section className="cmp-box" aria-labelledby="cmp-budget">
      <div className="cmp-section-head"><h2 id="cmp-budget">{t('طلبات الميزانية', 'Budget requests')}</h2>
        {canAsk && <Button tone="secondary" icon={<Plus />} disabledReason={open ? t('يوجد طلب ينتظر القرار.', 'A request is already waiting.') : undefined} onClick={() => setAsking(true)}>{t('طلب ميزانية', 'Ask for budget')}</Button>}</div>
      {data.budget_requests.length === 0 ? <p className="cmp-quiet">{t('لا طلبات ميزانية بعد.', 'No budget requests yet.')}</p> : (
        <ul className="cmp-log">
          {data.budget_requests.map((b) => {
            const st = STATUS[b.status];
            const reason = ar ? b.reason_ar ?? b.reason_en : b.reason_en ?? b.reason_ar;
            const amount = f.money(b.amount);
            return (
              <li key={b.id}>
                <div className="cmp-log__top"><strong><bdi>{amount}</bdi></strong><StatusChip tone={st[2]}>{ar ? st[0] : st[1]}</StatusChip></div>
                <p className="cmp-quiet">{b.kind === 'initial' ? t('ميزانية الحملة', 'Campaign budget') : t('زيادة', 'Increase')} · {say(ar, SOURCE_WORDS[b.source])} · {dateText(b.requested_at, ar, true)}</p>
                {reason && <p>{reason}</p>}
                {b.decision_note && <p className="cmp-quiet">{t('ملاحظة القرار', 'Decision note')}: {b.decision_note}</p>}
                {b.status === 'pending' && data.can.budget_plan && (
                  <div className="cmp-card__actions">
                    <Button tone="secondary" onClick={() => ask({ title: t('اعتماد الميزانية', 'Approve the budget'), actionLabel: t('اعتمد الميزانية', 'Approve the budget'),
                      consequence: t(`تُضاف ${amount} إلى ميزانية «${c.name}» المعتمدة، ويُصرف منها ضمن الحدود المعتمدة.`, `${amount} is added to the approved budget of “${c.name}” and may be spent within the approved limits.`),
                      run: () => api.decideBudget(b.id, 'approve') })}>{t('اعتمد', 'Approve')}</Button>
                    <Button tone="quiet" onClick={() => ask({ title: t('رفض طلب الميزانية', 'Refuse the budget request'), actionLabel: t('ارفض الطلب', 'Refuse the request'),
                      consequence: t('يُغلق الطلب ولا تُضاف الميزانية. يمكن طلب ميزانية أخرى بعده.', 'The request closes and no budget is added. Another request can be made after it.'),
                      run: () => api.decideBudget(b.id, 'refuse') })}>{t('ارفض', 'Refuse')}</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {asking && <AskBudget campaignId={c.id} api={api} onClose={() => setAsking(false)} onSaved={reload} />}
    </section>
  );
}

function AskBudget({ campaignId, api, onClose, onSaved }: { campaignId: string; api: TabProps['api']; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const [amount, setAmount] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const value = numberOrNull(amount);
  const reason = value == null || value <= 0 ? t('اكتب المبلغ المطلوب.', 'Enter the amount asked for.') : undefined;
  async function save() {
    if (reason || value == null) return;
    setBusy(true);
    try { await api.requestBudget(campaignId, value, why.trim() || undefined); await onSaved(); onClose(); } catch (e) {
      console.error('[campaigns] budget request', e);
      setFailure((x) => ({ message: errorText(e, ar, ['لم يُرسل الطلب. ما كتبته ما زال هنا.', 'The request was not sent. What you entered is still here.']), attempt: (x?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  }
  return (
    <Overlay open onClose={onClose} title={t('طلب ميزانية', 'Ask for budget')} closeBlocked={busy}
      primary={{ label: t('أرسل الطلب', 'Send the request'), busy, disabledReason: reason, onClick: save }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="cmp-form">
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <DecimalMoneyField label={t('المبلغ', 'Amount')} required value={amount} onChange={setAmount} />
        <TextField label={t('السبب', 'Reason')} textarea rows={3} optional value={why} onChange={setWhy} placeholder={t('مثال: الإعلان الأفضل تنتهي ميزانيته قبل نهاية الحملة', 'For example: the best ad runs out of budget before the campaign ends')} />
      </div>
    </Overlay>
  );
}

function ActionsLog({ data, api, ask }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const c = data.campaign;
  const decide = (a: CampaignAction, decision: 'approve' | 'refuse' | 'done') => {
    const reason = ar ? a.reason_ar : a.reason_en;
    const words = {
      approve: { title: t('اعتماد الإجراء', 'Approve the action'), action: t('اعتمد الإجراء', 'Approve the action'), consequence: a.kind === 'raise_budget' ? t('تصبح الزيادة طلب ميزانية ينتظر قرار من يعتمد الميزانيات.', 'The increase becomes a budget request for the people who approve budgets.') : t(`يُنفَّذ على «${c.name}»: ${reason}`, `It is carried out on “${c.name}”: ${reason}`) },
      refuse: { title: t('رفض الإجراء', 'Refuse the action'), action: t('ارفض الإجراء', 'Refuse the action'), consequence: t('لا يُنفَّذ الإجراء، ويُسجَّل رفضه هنا.', 'The action is not carried out, and the refusal is recorded here.') },
      done: { title: t('تأكيد الإطلاق', 'Confirm the launch'), action: t('تم الإطلاق', 'It is launched'), consequence: t('يُسجَّل أن الحملة أُطلقت لدى المنصة، ويبدأ الوكيل متابعتها ضمن حدوده.', 'The campaign is recorded as launched at the platform, and the agent starts following it within its limits.') },
    }[decision];
    ask({ title: words.title, actionLabel: words.action, consequence: words.consequence, run: () => api.decideAction(a.id, decision) });
  };
  return (
    <section className="cmp-box" aria-labelledby="cmp-actions">
      <div className="cmp-section-head"><h2 id="cmp-actions">{t('ما فعله الوكيل ولماذا', 'What the agent did and why')}</h2>
        <HelpButton topic={t('سجل الوكيل', 'Agent log')}>{t('كل تغيير له تاريخ وسبب ومن قام به، ولا توجد تعديلات خفية. ما يتجاوز الحدود ينتظر قرارك هنا.', 'Every change has a date, a reason and who made it; nothing is hidden. Anything beyond the limits waits for your decision here.')}</HelpButton></div>
      {data.actions.length === 0 ? <EmptyLine message={t('لا تغييرات بعد. يظهر هنا كل ما يفعله الوكيل أو القواعد أو الفريق مع سببه.', 'No changes yet. Everything the agent, the rules or the team do appears here with its reason.')} /> : (
        <ol className="cmp-log">
          {data.actions.map((a) => {
            const st = ACTION_STATUS_WORDS[a.status];
            const canLaunch = a.kind === 'launch' && (a.status === 'waiting' || a.status === 'proposed') && data.can.actions_decide;
            return (
              <li key={a.id}>
                <div className="cmp-log__top"><strong>{say(ar, ACTION_WORDS[a.kind], a.kind)}</strong><StatusChip tone={st[2]}>{ar ? st[0] : st[1]}</StatusChip></div>
                <p className="cmp-quiet">{dateText(a.created_at, ar, true)} · {say(ar, SOURCE_WORDS[a.source])}{a.rule ? ` (${a.rule})` : ''} · {say(ar, MODE_WORDS[a.mode])}</p>
                <p>{t('السبب', 'Reason')}: {ar ? a.reason_ar : a.reason_en}</p>
                {a.waiting_for && a.status !== 'done' && <p className="cmp-reason">{t('ينتظر', 'Waiting')}: {say(ar, WAITING_WORDS[a.waiting_for], a.waiting_for)}</p>}
                {(a.status === 'proposed' && data.can.actions_decide) || canLaunch ? (
                  <div className="cmp-card__actions">
                    {a.status === 'proposed' && data.can.actions_decide && a.kind !== 'launch' && <>
                      <Button tone="secondary" onClick={() => decide(a, 'approve')}>{t('اعتمد', 'Approve')}</Button>
                      <Button tone="quiet" onClick={() => decide(a, 'refuse')}>{t('ارفض', 'Refuse')}</Button>
                    </>}
                    {canLaunch && <>
                      <Button tone="secondary" onClick={() => decide(a, 'done')}>{t('تم الإطلاق', 'It is launched')}</Button>
                      {a.status === 'proposed' && <Button tone="quiet" onClick={() => decide(a, 'refuse')}>{t('ارفض', 'Refuse')}</Button>}
                    </>}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
