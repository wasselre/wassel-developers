/**
 * Projects & Inventory → «مواد المشاريع» (docs/library.md): per project, what a client could be
 * sent today and what is missing, expired or waiting for an approver; below it, the files
 * waiting for approval. Opened by project_files.view; approving needs project_files.approve.
 * Row security decides every project, unit and file counted (app_project_material).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Clock, ExternalLink, Loader2, XCircle } from 'lucide-react';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useInventoryState } from '@/lib/inventory/client';
import { useHas } from '@/lib/access/useAccess';
import { signViewUrl } from '@/lib/files/client';
import { fetchFileLinkedRecords, searchBusinessFiles } from '@/lib/files/library';
import {
  fetchProjectMaterial, materialGaps, refusalText, setFileReach, type ProjectMaterialRow,
} from '@/lib/files/reach';
import type { BusinessFileRow, FileLinkedRecord } from '@/types';

type Txt = (ar: string, en: string) => string;

function Mark({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {ok ? <CheckCircle2 size={13} aria-hidden /> : <XCircle size={13} aria-hidden />}
      {label}
    </span>
  );
}

function priceText(row: ProjectMaterialRow, txt: Txt): { ok: boolean; label: string } {
  switch (row.price_list) {
    case 'ok': return { ok: true, label: txt('معتمدة', 'Approved') };
    case 'waiting': return { ok: false, label: txt('بانتظار الاعتماد', 'Waiting') };
    case 'expired': return { ok: false, label: txt('منتهية', 'Expired') };
    default: return { ok: false, label: txt('لا توجد', 'None') };
  }
}

export default function ProjectMaterial({ isAr }: { isAr: boolean }) {
  const txt: Txt = (ar, en) => (isAr ? ar : en);
  const canApprove = useHas('inventory', 'project_files.approve');
  const [rows, setRows] = useState<ProjectMaterialRow[] | null>(null);
  // A failed read shows a plain sentence with its retry (P5.3); the database's own words are not for people.
  const [failed, setFailed] = useState(0);
  const [waitingFailed, setWaitingFailed] = useState(0);
  const [gapsOnly, setGapsOnly] = useState(true);

  const [waiting, setWaiting] = useState<BusinessFileRow[] | null>(null);
  const [waitingLinks, setWaitingLinks] = useState<Map<string, FileLinkedRecord[]>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadStarted = useRef(0);
  const readNo = useRef(0);
  const [reading, setReading] = useState(false);
  /** Reads both lists; resolves true when both arrived. An answer from a read a newer one replaced is dropped. */
  const load = useCallback(async () => {
    loadStarted.current = Date.now();
    const no = ++readNo.current;
    const current = () => no === readNo.current;
    setReading(true);
    let ok = true;
    try {
      const next = await fetchProjectMaterial();
      if (current()) { setRows(next); setFailed(0); }
    } catch {
      ok = false;
      if (current()) setFailed((n) => n + 1);
    }
    try {
      const res = await searchBusinessFiles({ filters: { waiting: true, shelf: ['project'] }, pageSize: 100 });
      const links = await fetchFileLinkedRecords(res.rows.map((r) => r.id), isAr);
      if (current()) { setWaiting(res.rows); setWaitingLinks(links); setWaitingFailed(0); }
    } catch {
      ok = false;
      if (current()) setWaitingFailed((n) => n + 1);
    }
    if (current()) setReading(false);
    return ok;
  }, [isAr]);
  const retry = async () => { if (!(await load())) throw new Error('still failing'); };
  useEffect(() => { void load(); }, [load]);

  // The page's one «تحديث» (Projects & Inventory's toolbar) refreshes this tab too: once its refresh ends, read again,
  // unless this tab already read during it (its first open starts both at once).
  const inventoryLoading = useInventoryState((s) => s.loading);
  const refreshStarted = useRef(0);
  useEffect(() => {
    if (inventoryLoading) { refreshStarted.current = Date.now(); return; }
    if (refreshStarted.current && loadStarted.current < refreshStarted.current - 250) void load();
  }, [inventoryLoading, load]);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => !gapsOnly || materialGaps(r).length > 0),
    [rows, gapsOnly],
  );
  const needing = useMemo(() => (rows ?? []).filter((r) => materialGaps(r).length > 0).length, [rows]);

  const decide = async (file: BusinessFileRow, to: 'clients' | 'staff') => {
    setBusy(file.id);
    setActionError(null);
    try {
      await setFileReach(file.id, to);
      setWaiting((list) => (list ?? []).filter((f) => f.id !== file.id));
      setRows(await fetchProjectMaterial());
    } catch (e) {
      setActionError(refusalText(e));
    } finally {
      setBusy(null);
    }
  };

  const open = async (id: string) => {
    try {
      const { url } = await signViewUrl(id);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setActionError(refusalText(e));
    }
  };

  return (
    <section className="space-y-5" aria-label={txt('مواد المشاريع', 'Project material')} aria-busy={reading}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 text-lg font-bold text-charcoal">
            {txt('مواد المشاريع', 'Project material')}
            {reading && rows && <Loader2 size={16} className="animate-spin text-charcoal/50" aria-label={txt('جارٍ التحديث', 'Refreshing')} />}
          </h2>
          <p className="text-sm text-charcoal/60">
            {txt(
              'ما يمكن إرساله للعملاء اليوم من كل مشروع، وما ينقصه: البروشور، الصور، قائمة الأسعار، ومخططات الوحدات المتاحة.',
              'What each project can send clients today, and what it is missing: the brochure, photos, the price list and plans for the units on sale.',
            )}
          </p>
        </div>
      </div>

      {failed > 0 && (rows
        ? <FailureBanner attempt={failed} onRetry={retry} onClose={() => setFailed(0)}
            message={txt('تعذّر تحديث مواد المشاريع، والمعروض آخر ما وصل.', 'Project material could not be refreshed; what you see is the last that arrived.')} />
        : <FailureBanner placement="in-place" attempt={failed} onRetry={retry}
            message={txt('تعذّر تحميل مواد المشاريع.', 'Project material could not load.')} />)}
      {!rows && failed === 0 && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" aria-hidden />{txt('جارٍ التحميل…', 'Loading…')}</p>}

      {rows && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-charcoal/70">
              {txt(`${rows.length} مشروع · ${needing} ينقصها شيء`, `${rows.length} projects · ${needing} missing something`)}
            </p>
            <label className="inline-flex items-center gap-2 text-charcoal/70">
              <input type="checkbox" checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} />
              {txt('ما ينقصها شيء فقط', 'Only projects missing something')}
            </label>
          </div>
          {shown.length === 0 ? (
            rows.length === 0
              ? <p className="text-sm text-charcoal/60">{txt('لا توجد مشاريع تراها.', 'There are no projects you can see.')}</p>
              : <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{txt('كل المشاريع مكتملة المواد.', 'Every project has its material.')}</p>
          ) : (
            <>
            <div className="space-y-3 sm:hidden">
              {shown.map((r) => {
                const price = priceText(r, txt);
                return (
                  <article key={r.id} className="rounded-xl border border-sand/40 bg-white p-4 space-y-3">
                    <h3 className="font-semibold text-charcoal" dir="auto">{r.name || txt('مشروع بلا اسم', 'Unnamed project')}</h3>
                    <dl className="grid grid-cols-2 gap-3">
                      <div><dt className="mb-1 text-[11px] font-bold text-charcoal/45">{txt('البروشور', 'Brochure')}</dt><dd><Mark ok={r.brochure} label={r.brochure ? txt('معتمد', 'Approved') : txt('لا يوجد', 'None')} /></dd></div>
                      <div><dt className="mb-1 text-[11px] font-bold text-charcoal/45">{txt('الصور والفيديو', 'Photos and video')}</dt><dd><Mark ok={r.photos > 0} label={txt(`${r.photos} صورة · ${r.videos} فيديو`, `${r.photos} photos · ${r.videos} videos`)} /></dd></div>
                      <div><dt className="mb-1 text-[11px] font-bold text-charcoal/45">{txt('قائمة الأسعار', 'Price list')}</dt><dd><Mark ok={price.ok} label={price.label} /></dd></div>
                      <div><dt className="mb-1 text-[11px] font-bold text-charcoal/45">{txt('مخططات الوحدات', 'Unit plans')}</dt><dd><Mark ok={r.units_without_plan === 0} label={r.units === 0 ? txt('لا وحدات متاحة', 'No units on sale') : r.units_without_plan === 0 ? txt(`${r.units} من ${r.units}`, `${r.units} of ${r.units}`) : txt(`${r.units_without_plan} بلا مخطط من ${r.units}`, `${r.units_without_plan} of ${r.units} without a plan`)} /></dd></div>
                      <div><dt className="mb-1 text-[11px] font-bold text-charcoal/45">{txt('بانتظار الاعتماد', 'Waiting')}</dt><dd>{r.waiting > 0 ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800"><Clock size={13} aria-hidden />{r.waiting}</span> : <span className="text-xs text-charcoal/40">0</span>}</dd></div>
                    </dl>
                    <Link className="inline-flex items-center gap-1 text-xs font-semibold text-copper standard-link" to={`/projects-inventory/projects?detail=${r.id}&tab=files`}>
                      {txt('ملفات المشروع', 'Project files')}<ExternalLink size={12} aria-hidden />
                    </Link>
                  </article>
                );
              })}
            </div>
            <div className="hidden sm:block overflow-x-auto rounded-xl border border-sand/40 bg-white">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-cream/60 text-[11px] font-bold uppercase tracking-wide text-charcoal/50">
                  <tr>
                    <th className="px-3 py-2 text-start">{txt('المشروع', 'Project')}</th>
                    <th className="px-3 py-2 text-start">{txt('البروشور', 'Brochure')}</th>
                    <th className="px-3 py-2 text-start">{txt('الصور والفيديو', 'Photos and video')}</th>
                    <th className="px-3 py-2 text-start">{txt('قائمة الأسعار', 'Price list')}</th>
                    <th className="px-3 py-2 text-start">{txt('مخططات الوحدات', 'Unit plans')}</th>
                    <th className="px-3 py-2 text-start">{txt('بانتظار الاعتماد', 'Waiting')}</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const price = priceText(r, txt);
                    return (
                      <tr key={r.id} className="border-t border-sand/30 align-top">
                        <td className="px-3 py-2 font-semibold text-charcoal" dir="auto">{r.name || txt('مشروع بلا اسم', 'Unnamed project')}</td>
                        <td className="px-3 py-2"><Mark ok={r.brochure} label={r.brochure ? txt('معتمد', 'Approved') : txt('لا يوجد', 'None')} /></td>
                        <td className="px-3 py-2"><Mark ok={r.photos > 0} label={txt(`${r.photos} صورة · ${r.videos} فيديو`, `${r.photos} photos · ${r.videos} videos`)} /></td>
                        <td className="px-3 py-2"><Mark ok={price.ok} label={price.label} /></td>
                        <td className="px-3 py-2">
                          <Mark ok={r.units_without_plan === 0}
                            label={r.units === 0 ? txt('لا وحدات متاحة', 'No units on sale')
                              : r.units_without_plan === 0 ? txt(`${r.units} من ${r.units}`, `${r.units} of ${r.units}`)
                              : txt(`${r.units_without_plan} بلا مخطط من ${r.units}`, `${r.units_without_plan} of ${r.units} without a plan`)} />
                        </td>
                        <td className="px-3 py-2">
                          {r.waiting > 0
                            ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800"><Clock size={13} aria-hidden />{r.waiting}</span>
                            : <span className="text-xs text-charcoal/40">0</span>}
                        </td>
                        <td className="px-3 py-2 text-end">
                          <Link className="inline-flex items-center gap-1 text-xs font-semibold text-copper standard-link"
                            to={`/projects-inventory/projects?detail=${r.id}&tab=files`}>
                            {txt('ملفات المشروع', 'Project files')}<ExternalLink size={12} aria-hidden />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      )}

      <section className="space-y-2" aria-label={txt('بانتظار الاعتماد', 'Waiting for approval')}>
        <h3 className="text-sm font-bold text-charcoal">{txt('بانتظار الاعتماد', 'Waiting for approval')}</h3>
        <p className="text-xs text-charcoal/60">
          {canApprove
            ? txt('ملفات أضافها من لا يعتمدها. اعتمدها للعملاء أو أبقها للموظفين.', 'Files added by someone who cannot approve them. Approve them for clients, or keep them for staff.')
            : txt('هذه الملفات تبقى للموظفين حتى يعتمدها مدير المخزون.', 'These stay staff only until the inventory manager approves them.')}
        </p>
        {waitingFailed > 0 && (waiting
          ? <FailureBanner attempt={waitingFailed} onRetry={retry} onClose={() => setWaitingFailed(0)}
              message={txt('تعذّر تحديث الملفات التي تنتظر الاعتماد، والمعروض آخر ما وصل.', 'The files waiting for approval could not be refreshed; what you see is the last that arrived.')} />
          : <FailureBanner placement="in-place" attempt={waitingFailed} onRetry={retry}
              message={txt('تعذّر تحميل الملفات التي تنتظر الاعتماد.', 'The files waiting for approval could not load.')} />)}
        {!waiting && waitingFailed === 0 && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" aria-hidden />{txt('جارٍ التحميل…', 'Loading…')}</p>}
        {actionError && <p role="alert" className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700"><AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden />{actionError}</p>}
        {waiting && waiting.length === 0 && <p className="text-sm text-charcoal/50">{txt('لا شيء ينتظر.', 'Nothing is waiting.')}</p>}
        {waiting && waiting.length > 0 && (
          <ul className="divide-y divide-sand/30 rounded-xl border border-sand/40 bg-white">
            {waiting.map((f) => {
              const where = (waitingLinks.get(f.id) ?? []).map((l) => l.label).filter(Boolean).join(isAr ? '، ' : ', ');
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <button type="button" className="min-w-0 flex-1 text-start" onClick={() => void open(f.id)}>
                    <span className="block truncate font-semibold text-charcoal" dir="auto">{f.title || f.original_name}</span>
                    <span className="block truncate text-xs text-charcoal/55" dir="auto">{where || txt('غير مرتبط بمشروع', 'Not on a project')}</span>
                  </button>
                  {canApprove && (
                    <div className="flex shrink-0 gap-2">
                      <button type="button" disabled={busy !== null}
                        className="rounded-lg bg-copper px-3 py-1.5 text-xs font-bold text-white hover:bg-chocolate disabled:opacity-50"
                        onClick={() => void decide(f, 'clients')}>
                        {busy === f.id ? <Loader2 size={12} className="animate-spin" aria-hidden /> : txt('اعتمد للعملاء', 'Approve for clients')}
                      </button>
                      <button type="button" disabled={busy !== null}
                        className="rounded-lg border border-sand/50 bg-white px-3 py-1.5 text-xs font-semibold text-charcoal/80 hover:border-copper/40 disabled:opacity-50"
                        onClick={() => void decide(f, 'staff')}>
                        {txt('أبقه للموظفين', 'Keep for staff')}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}
