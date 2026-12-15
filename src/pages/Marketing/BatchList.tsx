/** The Batches view of Requests. Batches retain the last read during a network failure. Undo only archives unstarted items. */
import { useContext, useRef, useState } from 'react';
import { CheckCircle2, Undo2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import type { BatchSummary, UndoResult } from '@/lib/marketingOS/planning';
import { dateText, useStudio } from './StudioWorkspace';
import { MarketingFormApiContext } from './StudioForms';
import { MarketingButton } from './StandardControls';
import { StudioCard, StudioFacts, StudioGrid } from './studio/pieces';
import './studio/requests/requests.css';
import { MarketingReadFeedback, marketingFailure, useMarketingApi, useMarketingFence, useMarketingRead } from './MarketingFeedback';

/** `only`: the batches of one plan (a monthly plan's page), each still undone here while its posts are unstarted. */
export function BatchList({ only }: { only?: string[] } = {}) {
  const s = useStudio(), api = useMarketingApi(useContext(MarketingFormApiContext)), fence = useMarketingFence();
  const canPlan = useHas('marketing', 'content.plan');
  const all = useMarketingRead(() => api.batches());
  const q = only ? { ...all, data: all.data?.filter((row) => only.includes(row.id)) ?? null } : all;
  const [confirming, setConfirming] = useState<string | null>(null), [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ name: string; out: UndoResult } | null>(null);
  const operation = useRef(false), current = useRef({ canPlan, batches: q.data }); current.current = { canPlan, batches: q.data };
  const selected = q.data?.find((row) => row.id === confirming);
  async function undo() {
    const row = current.current.batches?.find((item) => item.id === confirming);
    if (!fence.current() || operation.current || !current.current.canPlan || !row || row.live <= 0) throw new Error(marketingFailure(s.ar, true));
    operation.current = true; setWorking(true);
    try {
      const out = await api.undoBatch(row.id); fence.assert(); setResult({ name: row.name, out });
      // A refused follow-up read remains a read failure; it never repeats the acknowledged archive.
      await Promise.all([q.reload(), s.reload().catch(() => {})]); fence.assert();
    } catch { throw new Error(marketingFailure(s.ar, true)); }
    finally { operation.current = false; if (fence.current()) setWorking(false); }
  }
  return <>
    <MarketingReadFeedback reads={[q]} />
    {result && <div className="rq-note" role="status">
      <CheckCircle2 aria-hidden="true" />
      <div>
        <p>{s.text(`«${result.name}»: أُزيل ${result.out.removed} عنصر.`, `“${result.name}”: removed ${result.out.removed} item(s).`)}</p>
        {result.out.kept.length > 0 && <><p>{s.text(`بقي ${result.out.kept.length} عنصر في الاستوديو لأن العمل بدأ عليه:`, `Kept ${result.out.kept.length} item(s) in the studio because work has started on them:`)}</p><ul>{result.out.kept.map((item) => <li key={item.id}>{item.title}</li>)}</ul></>}
      </div>
    </div>}
    {q.data && !q.data.length && <EmptyLine message={s.text('لم تُنشأ دفعات بعد.', 'No batches yet.')} />}
    <StudioGrid min="large" label={s.text('دفعات المحتوى', 'Content batches')}>{(q.data ?? []).map((row: BatchSummary) => <StudioCard key={row.id} title={<bdi>{row.name}</bdi>}
      foot={canPlan && row.live > 0 && <MarketingButton disabled={working} onClick={() => setConfirming(row.id)}><Undo2 size={20} />{s.text('تراجع عن الدفعة', 'Undo batch')}</MarketingButton>}>
      <StudioFacts items={[
        ...(row.project_id ? [{ label: s.text('المشروع', 'Project'), value: <bdi>{s.projectName(row.project_id)}</bdi> }] : []),
        { label: s.text('من', 'From'), value: dateText(row.starts_on, s.ar) },
        { label: s.text('إلى', 'To'), value: dateText(row.ends_on, s.ar) },
        { label: s.text('العناصر', 'Items'), value: s.text(`${row.live} من ${row.items} في الاستوديو`, `${row.live} of ${row.items} in the studio`) },
        { label: s.text('أنشأها', 'Created by'), value: <>{s.personName(row.created_by_user_id)} · {dateText(row.created_at, s.ar)}</> },
        ...(row.undone_at ? [{ label: s.text('تراجعت عنها', 'Undone'), value: dateText(row.undone_at, s.ar) }] : []),
      ]} />
    </StudioCard>)}</StudioGrid>
    <ConfirmAction open={confirming !== null} onClose={() => setConfirming(null)} title={s.text('التراجع عن الدفعة', 'Undo this batch')}
      consequence={s.text(`ستُؤرشف العناصر التي لم يبدأ العمل عليها من «${selected?.name ?? ''}». تبقى العناصر التي بدأ العمل عليها وتظهر أسماؤها بعد التنفيذ. لا يمكن إعادة الدفعة تلقائياً.`, `Unstarted items in “${selected?.name ?? ''}” will be archived. Items with work already started stay and are listed afterward. This batch cannot be restored automatically.`)}
      actionLabel={s.text('أرشفة العناصر التي لم تبدأ', 'Archive unstarted items')} onConfirm={undo} />
  </>;
}
