/** Batches retain the last read during a network failure. Undo only archives unstarted items. */
import { useContext, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import type { BatchSummary, UndoResult } from '@/lib/marketingOS/planning';
import { dateText, useStudio } from './StudioWorkspace';
import { MarketingFormApiContext, Modal } from './StudioForms';
import { MarketingButton } from './StandardControls';
import { MarketingReadFeedback, marketingFailure, useMarketingApi, useMarketingFence, useMarketingRead } from './MarketingFeedback';

export function BatchList({ onClose }: { onClose: () => void }) {
  const s = useStudio(), api = useMarketingApi(useContext(MarketingFormApiContext)), fence = useMarketingFence();
  const canPlan = useHas('marketing', 'content.plan');
  const q = useMarketingRead(() => api.batches());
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
    <Modal wide title={s.text('دفعات المحتوى', 'Content batches')} onClose={onClose} busy={working}
      footer={<button className="app-btn" onClick={onClose}>{s.text('إغلاق', 'Close')}</button>}>
      <MarketingReadFeedback reads={[q]} />
      {result && <div className="app-notice" role="status">
        <p>{s.text(`«${result.name}»: أُزيل ${result.out.removed} عنصر.`, `“${result.name}”: removed ${result.out.removed} item(s).`)}</p>
        {result.out.kept.length > 0 && <><p>{s.text(`بقي ${result.out.kept.length} عنصر في الاستوديو لأن العمل بدأ عليه:`, `Kept ${result.out.kept.length} item(s) in the studio because work has started on them:`)}</p><ul>{result.out.kept.map((item) => <li key={item.id}>{item.title}</li>)}</ul></>}
      </div>}
      {q.data && !q.data.length && <p className="app-muted">{s.text('لم تُنشأ دفعات بعد.', 'No batches yet.')}</p>}
      <div className="app-stack">{(q.data ?? []).map((row: BatchSummary) => <article className="app-card" key={row.id}>
        <h3 className="app-panel-title">{row.name}</h3>
        <p>{row.project_id && s.projectName(row.project_id)} <span>{dateText(row.starts_on, s.ar)} → {dateText(row.ends_on, s.ar)}</span></p>
        <p>{s.text(`${row.live} من ${row.items} في الاستوديو`, `${row.live} of ${row.items} in the studio`)}</p>
        <p className="app-muted">{s.personName(row.created_by_user_id)} · {dateText(row.created_at, s.ar)}{row.undone_at && <> · {s.text('تراجعت عنها', 'Undone')} · {dateText(row.undone_at, s.ar)}</>}</p>
        {canPlan && row.live > 0 && <MarketingButton disabled={working} onClick={() => setConfirming(row.id)}><Undo2 size={20} />{s.text('تراجع عن الدفعة', 'Undo batch')}</MarketingButton>}
      </article>)}</div>
    <ConfirmAction open={confirming !== null} onClose={() => setConfirming(null)} title={s.text('التراجع عن الدفعة', 'Undo this batch')}
      consequence={s.text(`ستُؤرشف العناصر التي لم يبدأ العمل عليها من «${selected?.name ?? ''}». تبقى العناصر التي بدأ العمل عليها وتظهر أسماؤها بعد التنفيذ. لا يمكن إعادة الدفعة تلقائياً.`, `Unstarted items in “${selected?.name ?? ''}” will be archived. Items with work already started stay and are listed afterward. This batch cannot be restored automatically.`)}
      actionLabel={s.text('أرشفة العناصر التي لم تبدأ', 'Archive unstarted items')} onConfirm={undo} />
    </Modal>
  </>;
}
