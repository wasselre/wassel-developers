/**
 * Home's «أُعيد إليك»: work sent back to the signed-in person with a note, to fix and send again. A turned-down content,
 * publishing or report request (20261226300000), or a report issue returned with changes on the client's path (Results).
 * Each names the work, says why it came back and opens it; «تم» clears it, as does sending the work again. Shown only while something is
 * there; read with Home's own key, and a person only ever sees their own.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { useHas } from '@/lib/access/useAccess';
import { plansRefusal, returnedApi, type ReturnedItem } from '@/lib/marketingPlans';
import { useStudio } from '../StudioWorkspace';
import '../plans/plans.css';
import { whenText } from '../plans/PlansPage';

export function ReturnedCard() {
  const s = useStudio();
  const { ar, text } = s;
  const canView = useHas('marketing', 'overview.view');
  const [rows, setRows] = useState<ReturnedItem[] | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [doneError, setDoneError] = useState<{ id: string; message: string } | null>(null);
  const ticket = useRef(0);
  const read = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const list = await returnedApi.mine();
      if (mine === ticket.current) { setRows(list); setFailure(null); }
      return true;
    } catch (e) {
      console.error('[marketing] home returned', e);
      if (mine === ticket.current) setFailure((was) => ({ message: plansRefusal(e, ar, ['تعذّر التحقق مما أُعيد إليك.', 'What was sent back to you could not be checked.']), attempt: (was?.attempt ?? 0) + 1 }));
      return false;
    }
  }, [ar]);
  useEffect(() => { if (!canView) return undefined; void read(); return () => { ticket.current += 1; }; }, [read, canView]);
  if (!canView || (!failure && !rows?.length)) return null;

  const done = async (id: string) => {
    setBusy(id); setDoneError(null);
    try { await returnedApi.done(id); setRows((was) => was?.filter((r) => r.id !== id) ?? was); }
    catch (e) { setDoneError({ id, message: plansRefusal(e, ar, ['لم يُحفظ. حاول مرة أخرى.', 'It was not saved. Try again.']) }); }
    finally { setBusy(null); }
  };
  return (
    <section className="mw-home-card" aria-labelledby="mw-returned">
      <div className="mw-home-card__head">
        <div className="mw-home-card__title"><h2 id="mw-returned">{rows?.length ? text(`أُعيد إليك (${rows.length})`, `Sent back to you (${rows.length})`) : text('أُعيد إليك', 'Sent back to you')}</h2>
          <HelpButton topic={text('أُعيد إليك', 'Sent back to you')}><p>{text('عمل أرسلته للاعتماد ورُدّ إليك مع ملاحظة. افتحه وعدّله ثم أرسله من جديد، واضغط «تم» ليختفي من هنا.',
            'Work you sent for approval that came back to you with a note. Open it, change it and send it again, then press Done to clear it from here.')}</p></HelpButton></div>
      </div>
      {failure ? <FailureBanner placement="in-place" attempt={failure.attempt} message={failure.message} onRetry={async () => { if (!await read()) throw new Error('marketing_home_returned_read_refused'); }} /> : (
          <ul className="mp-agent">
            {rows!.map((r) => {
              const title = ar ? r.title_ar : r.title_en ?? r.title_ar;
              return (
                <li key={r.id} className="mp-agent__entry">
                  <span className="mp-agent__head">
                    <span className="mp-agent__what" dir="auto">{r.url ? <Link to={s.href(r.url)}>{title}</Link> : title}</span>
                    <Button tone="secondary" busy={busy === r.id} onClick={() => void done(r.id)}>{text('تم', 'Done')}</Button>
                  </span>
                  {r.note && <span className="mp-agent__why" dir="auto">{r.note}</span>}
                  <span className="mp-agent__meta">{whenText(r.at, ar)}</span>
                  {doneError?.id === r.id && <span className="mp-form__error" role="alert">{doneError.message}</span>}
                </li>
              );
            })}
          </ul>
      )}
    </section>
  );
}
