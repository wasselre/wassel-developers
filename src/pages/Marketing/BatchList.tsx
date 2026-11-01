/**
 * The batches made with the planner: when, how many items, how many are still
 * in the studio. Undo archives the items nobody has started and keeps (and
 * names) the ones with work on them, so a wrong batch is one click to clear.
 */
import { useEffect, useState } from "react";
import { Undo2 } from "lucide-react";
import { loadBatches, undoBatch, type BatchSummary, type UndoResult } from "@/lib/marketingOS/planning";
import { marketingErrorText } from "@/lib/marketingOS/errors";
import { dateText, ErrorNotice, useStudio } from "./StudioWorkspace";
import { Modal } from "./StudioForms";

export function BatchList({ onClose }: { onClose: () => void }) {
  const s = useStudio();
  const [batches, setBatches] = useState<BatchSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [result, setResult] = useState<{ name: string; out: UndoResult } | null>(null);

  const refresh = () => loadBatches().then(setBatches).catch((e) => { setBatches([]); setError(marketingErrorText(e, s.ar)); });
  useEffect(() => { void refresh(); }, []);

  async function undo(b: BatchSummary) {
    setError(null); setResult(null); setWorking(b.id);
    try {
      const out = await undoBatch(b.id);
      setResult({ name: b.name, out });
      setConfirming(null);
      await Promise.all([s.reload(), refresh()]);
    } catch (e) {
      setError(marketingErrorText(e, s.ar));
    } finally {
      setWorking(null);
    }
  }

  return (
    <Modal wide title={s.text("دفعات المحتوى", "Content batches")} onClose={onClose}
      footer={<button className="app-btn" onClick={onClose}>{s.text("إغلاق", "Close")}</button>}>
      <ErrorNotice error={error} />
      {result && (
        <div className="app-notice" role="status" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>
            {s.text(`«${result.name}»: أُزيل ${result.out.removed} عنصر.`, `“${result.name}”: removed ${result.out.removed} item(s).`)}
          </p>
          {result.out.kept.length > 0 && (
            <>
              <p style={{ margin: "6px 0 4px" }}>
                {s.text(`بقي ${result.out.kept.length} عنصر في الاستوديو لأن العمل بدأ عليه:`, `Kept ${result.out.kept.length} item(s) in the studio because work has started on them:`)}
              </p>
              <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                {result.out.kept.map((k) => <li key={k.id}>{k.title}</li>)}
              </ul>
            </>
          )}
        </div>
      )}
      {batches === null ? (
        <p className="app-muted">{s.text("جارٍ التحميل…", "Loading…")}</p>
      ) : !batches.length ? (
        !error && <p className="app-muted">{s.text("لم تُنشأ دفعات بعد.", "No batches yet.")}</p>
      ) : (
        <div className="app-table-wrap">
          <table className="app-table">
            <thead>
              <tr>
                <th>{s.text("الدفعة", "Batch")}</th>
                <th>{s.text("الفترة", "Range")}</th>
                <th>{s.text("العناصر", "Items")}</th>
                <th>{s.text("أنشأها", "Created by")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td>
                    <strong>{b.name}</strong>
                    {b.project_id && <span className="block app-muted">{s.projectName(b.project_id)}</span>}
                  </td>
                  <td dir="ltr">{b.starts_on} → {b.ends_on}</td>
                  <td>
                    {s.text(`${b.live} من ${b.items} في الاستوديو`, `${b.live} of ${b.items} in the studio`)}
                    {b.undone_at && <span className="block app-muted">{s.text("تراجعت عنها", "Undone")} · {dateText(b.undone_at, s.ar)}</span>}
                  </td>
                  <td>{s.personName(b.created_by_user_id)}<span className="block app-muted">{dateText(b.created_at, s.ar)}</span></td>
                  <td>
                    {b.live > 0 && (confirming === b.id ? (
                      <span className="flex flex-wrap gap-1 justify-end">
                        <button className="app-btn danger" disabled={working !== null} onClick={() => void undo(b)}>
                          {working === b.id ? s.text("جارٍ…", "Working…") : s.text("نعم، تراجع", "Yes, undo")}
                        </button>
                        <button className="app-btn" disabled={working !== null} onClick={() => setConfirming(null)}>{s.text("لا", "No")}</button>
                      </span>
                    ) : (
                      <button className="app-btn" title={s.text("يؤرشف العناصر التي لم يبدأ عليها أحد", "Archives the items nobody has started")} onClick={() => setConfirming(b.id)}>
                        <Undo2 size={13} />{s.text("تراجع عن الدفعة", "Undo batch")}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
