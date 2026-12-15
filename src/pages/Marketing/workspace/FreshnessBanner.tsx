import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { CalendarX, CheckCircle2, FileWarning, Megaphone } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { marketingErrorText } from '@/lib/marketingOS/errors';
import { Studio, dateText } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { bookedOf, explain, needsReload, type Freshness, type Person } from './api';
import { useCanOpen, useOptionalWorkspace } from './context';
import { FRESHNESS, changeLines } from './facts';
import { useFactNames } from './useFactNames';

const nameOf = (p: Person, ar: boolean) => (ar ? p.name_ar || p.name_en : p.name_en || p.name_ar) || p.email || '';

/** Who confirmed, when and why: the record a confirmation leaves. */
export function ConfirmedLine({ f, focusRef }: { f: Freshness; focusRef?: RefObject<HTMLParagraphElement> }) {
  const ar = useAppStore((s) => s.language) === 'ar';
  const studio = useContext(Studio);
  if (f.state !== 'confirmed') return null;
  const who = f.confirmed_by ? studio?.personName(f.confirmed_by) : null;
  return (
    <p ref={focusRef} tabIndex={focusRef ? -1 : undefined} className="mw-fresh-line good"><CheckCircle2 size={15} aria-hidden />
      {ar ? 'أُكّد أنه ما زال صحيحًا' : 'Confirmed still true'}{who ? ` · ${who}` : ''} · {dateText(f.confirmed_at, ar, true)}{f.note ? (ar ? ` · «${f.note}»` : ` · “${f.note}”`) : ''}
    </p>
  );
}

/**
 * "Still holds": a person with content.recheck confirms approved work against the project's facts
 * as they are now, with a reason. Works for stale work, and for work approved before facts were
 * kept. The facts the person saw go with it, so a change in between is refused, not confirmed.
 */
export function FreshnessNote({ contentId, freshness, onDone, projectId, title }: { contentId: string; freshness: Freshness; onDone?: () => void | Promise<void>; projectId?: string; title?: string }) {
  const ar = useAppStore((s) => s.language) === 'ar';
  const w = useOptionalWorkspace();
  const canOpen = useCanOpen();
  const canConfirm = useHas('marketing', 'content.recheck');
  const names = useFactNames();
  const doneRef = useRef<HTMLParagraphElement>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Freshness | null>(null);
  const [askers, setAskers] = useState<Person[] | null>(null);
  const text = (a: string, e: string) => (ar ? a : e);
  useEffect(() => {
    if (canConfirm || !w) return;
    let active = true;
    w.api.view<Person[]>('recheckers').then((p) => { if (active) setAskers(p); })
      .catch((e) => { console.error('[marketing] recheckers', e); if (active) setAskers([]); });
    return () => { active = false; };
  }, [canConfirm, w]);
  useEffect(() => { if (done?.state === 'confirmed') doneRef.current?.focus(); }, [done]);
  const fingerprint = 'fingerprint' in freshness ? freshness.fingerprint : undefined;
  const reasonOk = note.trim().length >= 3;
  async function confirm() {
    if (!w || !reasonOk) return;
    setBusy(true); setError(null);
    try {
      const after = await w.api.act<Freshness>('confirm_content', { content_id: contentId, note: note.trim(), fingerprint });
      setDone(after); setNote('');
      await w.refreshFreshness();
      await onDone?.();
    } catch (e) {
      console.error('[marketing] confirm content', e);
      setError(explain(e, ar));
      // The facts moved while the person looked: show the new changes rather than the old.
      if (needsReload(e)) { await w.refreshFreshness(); await onDone?.(); }
    } finally { setBusy(false); }
  }
  if (done?.state === 'confirmed') return <div className="mw-fresh-note" role="status"><ConfirmedLine f={done} focusRef={doneRef} /></div>;
  const lines = freshness.state === 'stale' ? changeLines(freshness.changes, ar, names) : [];
  const id = `mw-why-${contentId}`;
  return (
    <div className="mw-fresh-note">
      {freshness.state === 'stale' && (
        <>
          <p className="mw-fresh-since">{freshness.since === 'confirmed'
            ? text('تغيّر منذ آخر تأكيد:', 'Changed since it was last confirmed:') : text('تغيّر منذ اعتماده:', 'Changed since it was approved:')}</p>
          <ul>{lines.map((c) => <li key={c}>{c}</li>)}</ul>
        </>
      )}
      {freshness.state === 'unchecked' && (
        <>
          <p>{text('اعتُمد قبل أن يحفظ التطبيق حقائق المشاريع، فلا يُعرف هل يطابق حقائق اليوم. طابقه مرة واحدة، وبعدها يُنبَّه إليه كلما تغيّرت.',
            'It was approved before the app kept project facts, so nobody knows whether it matches today’s. Check it once; after that it is flagged whenever they change.')}</p>
          {projectId && canOpen(`/m/projects/${projectId}`) && <Link to={`/m/projects/${projectId}`}>{text('حقائق المشروع اليوم', 'Today’s project facts')}</Link>}
        </>
      )}
      {canConfirm && w ? (
        <div className="mw-fresh-actions">
          <label className="mw-sr" htmlFor={id}>{title ? text(`لماذا ما زال «${title}» صحيحًا؟`, `Why “${title}” still holds`) : text('لماذا ما زال صحيحًا؟', 'Why does it still hold?')}</label>
          <input id={id} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} aria-describedby={`${id}-hint`}
            placeholder={freshness.state === 'unchecked' ? text('ماذا طابقت؟ مثال: السعر والمساحة كما في التصميم', 'What did you check? For example: the price and area match the design') : text('لماذا ما زال صحيحًا؟ مثال: السعر غير مذكور في التصميم', 'Why does it still hold? For example: the price is not on the design')} />
          <button className="app-btn" disabled={busy || !reasonOk || !fingerprint} onClick={() => void confirm()} aria-label={title ? text(`ما زال صحيحًا: ${title}`, `Still holds: ${title}`) : undefined}>
            {freshness.state === 'unchecked' ? text('يطابق حقائق اليوم', 'Matches today’s facts') : text('ما زال صحيحًا', 'Still holds')}
          </button>
          <span id={`${id}-hint`} className="app-muted mw-fresh-hint">{text('السبب مطلوب، ثلاثة أحرف على الأقل، ويُحفظ مع اسمك والوقت.', 'A reason of at least three characters is required; it is kept with your name and the time.')}</span>
        </div>
      ) : (
        <p className="app-muted">{text('يقرر ذلك من يملك صلاحية التحقق من الأعمال', 'Someone allowed to recheck work decides this')}
          {askers && askers.length > 0 ? `: ${askers.map((p) => nameOf(p, ar)).join(text('، ', ', '))}.` : text('، مثل مدير التسويق.', ', such as a marketing manager.')}
          {' '}{text('أو يُفتح له تعديل ليُحدَّث.', 'Or it gets a revision to update it.')}</p>
      )}
      {error && <p className="app-notice danger" role="alert">{error}</p>}
    </div>
  );
}

/** On the content page: whether approved work still matches its project, read by the database, never guessed. */
export function FreshnessBanner({ contentId }: { contentId: string }) {
  const ar = useAppStore((s) => s.language) === 'ar';
  const w = useOptionalWorkspace();
  const studio = useContext(Studio);
  const canOpen = useCanOpen();
  const canSchedule = useHas('marketing', 'publishing.schedule');
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const cancelledRef = useRef<HTMLParagraphElement>(null);
  const content = studio?.data.content.find((c) => c.id === contentId);
  useEffect(() => { if (confirmCancel) yesRef.current?.focus(); }, [confirmCancel]);
  useEffect(() => { if (cancelled) cancelledRef.current?.focus(); }, [cancelled]);
  const f = w?.freshness[contentId];
  if (!w || !f || f.state === 'not_approved' || f.state === 'no_project') return null;
  const label = FRESHNESS[f.state];
  const text = (a: string, e: string) => (ar ? a : e);
  async function cancel(executionId: string) {
    if (!studio) return;
    setError(null);
    try { await studio.act('instagram_cancel', { id: executionId }); setConfirmCancel(null); setCancelled(executionId); await w?.refreshFreshness(); }
    catch (e) { console.error('[marketing] cancel stale post', e); setError(marketingErrorText(e, ar)); }
  }
  if (f.state === 'stale' || f.state === 'project_missing') {
    const booked = bookedOf(f);
    const posts = booked?.posts ?? [];
    const ads = booked?.ads ?? [];
    return (
      <div className="app-notice danger mw-fresh" role="region" aria-labelledby={`mw-fresh-${contentId}`}>
        <FileWarning size={18} aria-hidden />
        <div>
          <strong id={`mw-fresh-${contentId}`}>{f.state === 'project_missing' ? text('لم يعد مشروع هذا العمل متاحًا في المخزون.', 'This work’s project is no longer in inventory.') : text('تغيّرت حقائق المشروع بعد اعتماد هذا العمل.', 'The project’s facts changed after this was approved.')}</strong>
          {posts.map((p) => (
            <div key={p.execution_id} className="mw-booked">
              <CalendarX size={15} aria-hidden />
              <span>{text(`مجدول لدى ${platformName(p.platform, true)}${p.scheduled_at ? ` في ${dateText(p.scheduled_at, true, true)}` : ''}: ${canSchedule ? 'سيُنشر كما هو ما لم تلغِ جدولته.' : 'سيُنشر كما هو ما لم يلغِ جدولته من يملك صلاحية الجدولة، مثل مدير التسويق.'}`,
                `Scheduled at ${platformName(p.platform, false)}${p.scheduled_at ? ` for ${dateText(p.scheduled_at, false, true)}` : ''}: ${canSchedule ? 'it goes out as it is unless you cancel it.' : 'it goes out as it is unless someone who can schedule posts, such as a marketing manager, cancels it.'}`)}</span>
              {canSchedule && studio && (confirmCancel === p.execution_id ? (
                <span className="mw-confirm">
                  <button ref={yesRef} className="app-btn danger" disabled={studio.busy} onClick={() => void cancel(p.execution_id)}>{text('نعم، ألغِ الجدولة', 'Yes, cancel it')}</button>
                  <button className="app-btn" onClick={() => setConfirmCancel(null)}>{text('تراجع', 'Keep it')}</button>
                </span>
              ) : <button className="app-btn" onClick={() => setConfirmCancel(p.execution_id)}>{text('ألغِ المنشور المجدول', 'Cancel the scheduled post')}</button>)}
            </div>
          ))}
          {ads.length > 0 && (
            <div className="mw-booked">
              <Megaphone size={15} aria-hidden />
              <span>{text(`في إعلان يعمل الآن: ${ads.map((a) => a.name ?? a.meta_id).join('، ')}. يُوقف من صفحة الحملات.`, `In an ad running now: ${ads.map((a) => a.name ?? a.meta_id).join(', ')}. Pause it on Campaigns.`)}</span>
              {canOpen('/m/campaigns') && <Link className="app-btn" to="/m/campaigns">{text('الحملات', 'Campaigns')}</Link>}
            </div>
          )}
          {cancelled && <p ref={cancelledRef} tabIndex={-1} role="status">{text('أُلغيت جدولة المنشور.', 'The scheduled post was cancelled.')}</p>}
          <p>{text('لا يُجدول ولا يُسلَّم لمنصة ولا يدخل إعلانًا جديدًا حتى يتأكد شخص أنه ما زال صحيحًا، أو يُفتح له تعديل.', 'It cannot be scheduled, handed to a platform or put into a new ad until someone confirms it still holds, or it is revised.')}</p>
          {error && <p className="app-notice danger" role="alert">{error}</p>}
          {f.state === 'stale' && <FreshnessNote contentId={contentId} freshness={f} projectId={content?.project_id ?? undefined} title={content?.title} />}
        </div>
      </div>
    );
  }
  if (f.state === 'confirmed') return <ConfirmedLine f={f} />;
  if (f.state === 'unchecked') {
    return (
      <div className="app-notice mw-fresh" role="note">
        <div><strong>{text(label.ar, label.en)}</strong><FreshnessNote contentId={contentId} freshness={f} projectId={content?.project_id ?? undefined} title={content?.title} /></div>
      </div>
    );
  }
  return <p className={`mw-fresh-line ${label.tone}`}>{label.tone === 'good' && <CheckCircle2 size={15} aria-hidden />} {text(label.ar, label.en)}</p>;
}
