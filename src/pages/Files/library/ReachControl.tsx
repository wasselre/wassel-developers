/**
 * Who can see a file and where it may go (files.reach), in the library's detail panel.
 *
 * The four labels are drawn widest first. A person picks one; the database decides whether
 * they may (an approver lets a file go further, anyone who looks after it can tighten it,
 * loosening named papers is for system owners) and says why when it refuses. Options the
 * person cannot use are disabled here only so nobody presses a button that will be refused.
 */
import { useState } from 'react';
import { AlertCircle, Check, Clock, Loader2 } from 'lucide-react';
import type { FileReach } from '@/types/files';
import { REACH_LEVELS, loosens, reachBadgeClass, refusalText, setFileReach, type ReachChange } from '@/lib/files/reach';

interface Props {
  fileId: string;
  reach: FileReach;
  waiting: boolean;
  isAr: boolean;
  /** May let this file go further (to clients or the public). */
  canApprove: boolean;
  /** May tighten it (looks after files on its shelf, or uploaded it). */
  canTighten: boolean;
  /** A system owner or the upkeep permission: may loosen named papers. */
  upkeep: boolean;
  onChanged: (change: ReachChange) => void;
}

export default function ReachControl({ fileId, reach, waiting, isAr, canApprove, canTighten, upkeep, onChanged }: Props) {
  const [busy, setBusy] = useState<FileReach | null>(null);
  const [error, setError] = useState<string | null>(null);
  const txt = (ar: string, en: string) => (isAr ? ar : en);

  const allowed = (to: FileReach): boolean => {
    if (to === reach) return waiting && canApprove && to === 'staff';
    if (loosens(reach, to)) return reach === 'named' ? upkeep : canApprove;
    return canTighten || canApprove || upkeep;
  };

  const pick = async (to: FileReach) => {
    setBusy(to);
    setError(null);
    try {
      onChanged(await setFileReach(fileId, to));
    } catch (e) {
      setError(refusalText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-2" aria-label={txt('من يرى الملف', 'Who can see this file')}>
      <h3 className="text-[11px] font-bold uppercase tracking-widest text-charcoal/45">{txt('من يرى الملف', 'Who can see this file')}</h3>
      {waiting && (
        <p className="flex items-start gap-1.5 rounded-lg border border-(--standard-earth) bg-(--standard-cream) p-2 text-xs text-(--standard-earth)">
          <Clock size={13} className="mt-0.5 shrink-0" aria-hidden />
          <span>{canApprove
            ? txt('أضافه شخص لا يعتمد هذا النوع: اعتمده للعملاء أو أبقه للموظفين.', 'Added by someone who cannot approve this kind of file: approve it for clients, or keep it for staff.')
            : txt('بانتظار من يعتمده، ويبقى للموظفين حتى ذلك.', 'Waiting for an approver; staff only until then.')}</span>
        </p>
      )}
      <div className="grid gap-1.5" role="radiogroup" aria-label={txt('من يرى الملف', 'Who can see this file')}>
        {REACH_LEVELS.map((level) => {
          const current = level.reach === reach;
          const can = allowed(level.reach);
          const label = isAr ? level.label_ar : level.label_en;
          const action = current && waiting && level.reach === 'staff' ? txt('أبقه للموظفين', 'Keep for staff') : label;
          return (
            <button
              key={level.reach}
              type="button"
              role="radio"
              aria-checked={current}
              disabled={busy !== null || !can}
              onClick={() => void pick(level.reach)}
              className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-start text-xs transition-colors ${
                current ? reachBadgeClass(level.reach) : 'border-sand/40 bg-white hover:border-copper/40'
              } ${!can && !current ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <span className="mt-0.5 w-3.5 shrink-0" aria-hidden>
                {busy === level.reach ? <Loader2 size={13} className="animate-spin" /> : current ? <Check size={13} /> : null}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold">{action}</span>
                <span className="block text-[11px] opacity-80">{isAr ? level.hint_ar : level.hint_en}</span>
              </span>
            </button>
          );
        })}
      </div>
      {error && (
        <p className="flex items-start gap-1.5 text-xs text-(--standard-danger)" role="alert">
          <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}
    </section>
  );
}
