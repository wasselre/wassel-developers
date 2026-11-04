import { useState } from 'react';
import { CheckCircle2, FileWarning } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { explain } from './api';
import { useOptionalWorkspace } from './context';
import { FRESHNESS, changeLines } from './facts';

/** "Still holds": a person with content.recheck confirms approved work against the project's new facts. */
export function FreshnessNote({ contentId, changes, onDone }: { contentId: string; changes: string[]; onDone?: () => void | Promise<void> }) {
  const ar = useAppStore((s) => s.language) === 'ar';
  const w = useOptionalWorkspace();
  const canConfirm = useHas('marketing', 'content.recheck');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = (a: string, e: string) => (ar ? a : e);
  async function confirm() {
    if (!w) return;
    setBusy(true); setError(null);
    try {
      await w.api.act('confirm_content', { content_id: contentId, note });
      await w.refreshFreshness();
      await onDone?.();
    } catch (e) { console.error('[marketing] confirm content', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  return (
    <div className="mw-fresh-note">
      <ul>{changes.map((c) => <li key={c}>{c}</li>)}</ul>
      {canConfirm && w ? (
        <div className="mw-fresh-actions">
          <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} aria-label={text('سبب التأكيد', 'Why it still holds')}
            placeholder={text('لماذا ما زال صحيحًا؟ مثال: السعر غير مذكور في التصميم', 'Why does it still hold? Example: the price is not on the design')} />
          <button className="app-btn" disabled={busy} onClick={() => void confirm()}>{text('ما زال صحيحًا', 'Still holds')}</button>
        </div>
      ) : (
        <p className="app-muted">{text('يحتاج تأكيدًا من شخص يملك صلاحية مراجعة الأعمال بعد تغيّر الحقائق، أو مراجعة جديدة.', 'It needs a confirmation from someone allowed to recheck work after facts change, or a revision.')}</p>
      )}
      {error && <p className="app-notice danger" role="alert">{error}</p>}
    </div>
  );
}

/** On the content page: whether approved work still matches its project, read by the database, never guessed. */
export function FreshnessBanner({ contentId }: { contentId: string }) {
  const ar = useAppStore((s) => s.language) === 'ar';
  const w = useOptionalWorkspace();
  const f = w?.freshness[contentId];
  if (!w || !f || f.state === 'not_approved' || f.state === 'no_project') return null;
  const label = FRESHNESS[f.state];
  const text = (a: string, e: string) => (ar ? a : e);
  if (f.state === 'stale' || f.state === 'project_missing') {
    return (
      <div className="app-notice danger mw-fresh" role="alert">
        <FileWarning size={18} aria-hidden />
        <div>
          <strong>{text('تغيّرت حقائق المشروع بعد اعتماد هذا العمل.', 'The project’s facts changed after this was approved.')}</strong>
          <p>{text('لن يُجدول أو يُنشر أو يدخل إعلانًا حتى يتأكد شخص أنه ما زال صحيحًا، أو تُفتح له مراجعة.', 'It will not be scheduled, posted or put into an ad until someone confirms it still holds, or it is revised.')}</p>
          {f.state === 'stale' && <FreshnessNote contentId={contentId} changes={changeLines(f.changes, ar)} />}
        </div>
      </div>
    );
  }
  return (
    <p className={`mw-fresh-line ${label.tone}`}>
      {label.tone === 'good' && <CheckCircle2 size={15} aria-hidden />} {text(label.ar, label.en)}
    </p>
  );
}
