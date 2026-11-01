/**
 * «تسجيل نتيجة المكالمة» — who called (docs/call-result.md). Step 1: a client,
 * a supplier, a contractor or someone else (skipped when the number is already
 * a client). Step 2 for a client: maintenance (project + unit; the client is
 * closed as an owner) or interested in buying (the profile is created and the
 * page continues as a first booking call: result + next action). A missed call
 * is called back first; "no answer" tries again later or closes it.
 */
import { useMemo, useState } from 'react';
import { PhoneIncoming, PhoneMissed, Wrench, ShoppingBag, CheckCircle2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import PhoneCallButton from '@/components/PhoneCallButton';
import { getOutcome } from '@/lib/salesProcess';
import { modelByName } from '@/lib/projects/projectView';
import { useProjectUnitsPicker, ProjectUnitsSummaryButton } from '@/pages/Records/components/ProjectUnitsPicker';
import {
  CALLER_KINDS, callResultMessage, refreshRecords, saveCallResult,
  type CallResultAction, type CallResultPayload, type CallResultSaved, type CallerKind, type ClientNeed,
} from '@/lib/callResult';
import { fromRiyadhInput } from '@/lib/time/riyadhInput';

interface Props {
  record: AppRecord;
  readOnly: boolean;
  /** After a save: the task closed or was rescheduled (leave), or now has its client (stay). */
  onSaved: (saved: CallResultSaved) => void;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const firstId = (v: unknown) => str(Array.isArray(v) ? v[0] : v);

function fmt(iso: string | null, isAr: boolean) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(isAr ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
}

/** Retry times for an unanswered callback, from now. */
function retryAt(choice: string, custom: string): string | null {
  const now = Date.now();
  if (choice === '1h') return new Date(now + 3600e3).toISOString();
  if (choice === '3h') return new Date(now + 3 * 3600e3).toISOString();
  if (choice === 'tomorrow') {
    const day = new Date(now + 24 * 3600e3).toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
    return new Date(`${day}T10:00:00+03:00`).toISOString();
  }
  // The picked time is Riyadh time, whatever the browser's timezone.
  if (choice === 'custom' && custom) return fromRiyadhInput(custom) || null;
  return null;
}

const choiceClass = (on: boolean) =>
  `flex min-h-12 items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper ${on ? 'border-copper bg-copper text-white' : 'border-sand bg-white text-chocolate hover:border-copper hover:bg-copper/5'}`;

export default function CallResultPanel({ record, readOnly, onSaved }: Props) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const addToast = useAppStore((s) => s.addToast);
  const d = record.data as Record<string, unknown>;
  const clientId = firstId(d.client_id);
  const phone = str(d.caller_phone) ?? str(d.client_phone);
  const missed = d.call_missed === true;
  const known = str(d.caller_kind) as CallerKind | null;

  const [kind, setKind] = useState<CallerKind | null>(clientId ? 'client' : known);
  const [need, setNeed] = useState<ClientNeed | null>(null);
  const [name, setName] = useState(str(d.caller_known_name) ?? '');
  const [note, setNote] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [unitIds, setUnitIds] = useState<string[]>([]);
  const [noAnswer, setNoAnswer] = useState(false);
  const [retry, setRetry] = useState('1h');
  const [customRetry, setCustomRetry] = useState('');
  const [saving, setSaving] = useState(false);

  const allProjects = useMemo(() => modelByName(models, 'all_projects'), [models]);
  const picker = useProjectUnitsPicker({
    projectLookupModelId: allProjects?.id,
    projectValue: projectId,
    unitIds,
    withUnits: need === 'maintenance',
    onChange: ({ projectValue, unitIds: picked }) => { setProjectId(projectValue || null); setUnitIds(picked); },
  });

  const save = async (action: CallResultAction, payload: CallResultPayload) => {
    if (saving) return;
    setSaving(true);
    try {
      const saved = await saveCallResult(record.id, action, payload);
      await refreshRecords([record.id, saved.client_id]);
      onSaved(saved);
    } catch (e) {
      addToast(callResultMessage(e instanceof Error ? e.message : String(e), isAr), 'error');
    } finally {
      setSaving(false);
    }
  };

  const named = () => ({ ...(name.trim() ? { caller_name: name.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });

  const submit = () => {
    if (!kind) return;
    if (kind !== 'client') return void save('not_client', { caller_kind: kind, ...named() });
    if (need === 'maintenance') {
      if (!projectId || unitIds.length !== 1) {
        addToast(isAr ? 'اختر المشروع ووحدة واحدة.' : 'Choose the project and one unit.', 'error');
        return;
      }
      return void save('maintenance', { project_id: projectId, unit_id: unitIds[0], ...named() });
    }
    if (need === 'interested') return void save('interested', { ...(projectId ? { project_id: projectId } : {}), ...named() });
  };

  const submitNoAnswer = (close: boolean) => {
    if (close) return void save('unreached', note.trim() ? { note: note.trim() } : {});
    const at = retryAt(retry, customRetry);
    if (!at) { addToast(isAr ? 'اختر وقت المحاولة التالية.' : 'Choose when to try again.', 'error'); return; }
    void save('unreached', { retry_at: at });
  };

  const done = ['completed', 'cancelled', 'skipped'].includes(String(d.followup_status));
  const outcome = str(d.call_result) ? getOutcome(String(d.call_result)) : undefined;
  const calls = Number(d.call_count ?? 1) || 1;
  const canSave = !!kind && (kind !== 'client' || need === 'interested' || (need === 'maintenance' && !!projectId && unitIds.length === 1));

  return (
    <section className="card space-y-5 p-5" aria-label={isAr ? 'تسجيل نتيجة المكالمة' : 'Register the call result'}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-chocolate">
            {missed ? <PhoneMissed size={18} className="text-[#DC2626]" /> : <PhoneIncoming size={18} className="text-copper" />}
            {missed ? (isAr ? 'مكالمة فائتة' : 'Missed call') : (isAr ? 'مكالمة واردة' : 'Incoming call')}
          </h2>
          <p className="mt-1 text-sm text-charcoal/70">
            <span dir="ltr" className="font-semibold text-terracotta">{phone ?? '—'}</span>
            {' · '}{fmt(str(d.last_call_at) ?? str(d.call_at), isAr)}
            {calls > 1 && <> · {isAr ? `اتصل ${calls} مرات` : `${calls} calls`}</>}
          </p>
        </div>
        {!done && <PhoneCallButton phone={phone} isAr={isAr} taskId={record.id}
          className="inline-flex items-center gap-2 rounded-lg bg-copper px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-terracotta disabled:opacity-40" />}
      </header>

      {done ? (
        <p className="flex items-center gap-2 rounded-xl bg-[#10B981]/10 p-3 text-sm font-semibold text-[#0f7a52]">
          <CheckCircle2 size={16} />
          {isAr ? 'سُجّلت النتيجة: ' : 'Recorded: '}{outcome ? (isAr ? outcome.label_ar : outcome.label_en) : String(d.call_result ?? d.followup_status)}
          {str(d.caller_name) && <> — {String(d.caller_name)}</>}
        </p>
      ) : readOnly ? (
        <p className="text-sm text-charcoal/60">{isAr ? 'هذه المهمة لشخص آخر.' : 'This task belongs to someone else.'}</p>
      ) : (
        <>
          {missed && (
            <p className="app-notice">{isAr ? 'اتصل بالرقم أولاً، ثم سجّل من المتصل. إن لم يرد، اختر «لم يرد».' : 'Call the number back first, then record who called. If nobody answers, choose “No answer”.'}</p>
          )}

          {!clientId && (
            <fieldset>
              <legend className="mb-2 text-sm font-bold text-chocolate">{isAr ? 'من المتصل؟' : 'Who called?'}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {CALLER_KINDS.map((k) => (
                  <button key={k.value} type="button" aria-pressed={kind === k.value} className={choiceClass(kind === k.value)}
                    onClick={() => { setKind(k.value); setNoAnswer(false); }}>
                    {isAr ? k.ar : k.en}
                  </button>
                ))}
              </div>
              {known && known !== 'client' && (
                <p className="mt-2 text-xs text-charcoal/60">{isAr ? 'هذا الرقم محفوظ من قبل بهذا التصنيف.' : 'This number was classified before.'}</p>
              )}
            </fieldset>
          )}

          {kind === 'client' && (
            <fieldset>
              <legend className="mb-2 text-sm font-bold text-chocolate">{isAr ? 'ماذا يريد العميل؟' : 'What does the client want?'}</legend>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" aria-pressed={need === 'maintenance'} className={choiceClass(need === 'maintenance')} onClick={() => { setNeed('maintenance'); setUnitIds([]); }}>
                  <Wrench size={16} /> {isAr ? 'صيانة' : 'Maintenance'}
                </button>
                <button type="button" aria-pressed={need === 'interested'} className={choiceClass(need === 'interested')} onClick={() => { setNeed('interested'); setUnitIds([]); }}>
                  <ShoppingBag size={16} /> {isAr ? 'مهتم بالشراء' : 'Interested in buying'}
                </button>
              </div>
              {need === 'maintenance' && (
                <p className="mt-2 text-xs text-charcoal/60">{isAr ? 'العميل مالك: يُنشأ ملفه إن لم يوجد ويُغلق «مغلق ناجح» دون متابعات. اختر مشروعه ووحدته.' : 'An owner: the profile is created if needed and closed as «مغلق ناجح», with no follow-ups. Choose the project and unit.'}</p>
              )}
              {need === 'interested' && (
                <p className="mt-2 text-xs text-charcoal/60">{isAr ? 'يُنشأ ملف العميل، ثم تسجل نتيجة المكالمة والإجراء التالي.' : 'The client profile is created; then record the call result and the next action.'}</p>
              )}
            </fieldset>
          )}

          {kind === 'client' && need && (
            <div>
              <p className="mb-1.5 text-sm font-semibold text-chocolate">
                {need === 'maintenance' ? (isAr ? 'المشروع والوحدة' : 'Project and unit') : (isAr ? 'المشروع المهتم به (اختياري)' : 'Project of interest (optional)')}
              </p>
              <ProjectUnitsSummaryButton picker={picker} />
            </div>
          )}

          {kind && (kind !== 'client' || !clientId) && (
            <label className="block text-sm">
              <span className="mb-1 block font-semibold text-chocolate">{isAr ? 'الاسم (اختياري)' : 'Name (optional)'}</span>
              <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-sand bg-white px-3 py-2.5 text-sm focus:border-copper focus:outline-none" />
            </label>
          )}
          {kind && (
            <label className="block text-sm">
              <span className="mb-1 block font-semibold text-chocolate">{isAr ? 'ملاحظة (اختياري)' : 'Note (optional)'}</span>
              <textarea value={note} maxLength={1000} rows={2} onChange={(e) => setNote(e.target.value)}
                className="w-full rounded-lg border border-sand bg-white px-3 py-2.5 text-sm focus:border-copper focus:outline-none" />
            </label>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={!canSave || saving} onClick={submit}
              className="rounded-xl bg-copper px-5 py-3 text-sm font-bold text-white transition hover:bg-terracotta disabled:opacity-40">
              {saving ? (isAr ? 'جارٍ الحفظ…' : 'Saving…')
                : kind === 'client' && need === 'interested' ? (isAr ? 'متابعة: نتيجة المكالمة' : 'Continue: the call result')
                : kind === 'client' && need === 'maintenance' ? (isAr ? 'حفظ وإغلاق العميل' : 'Save and close the client')
                : (isAr ? 'حفظ' : 'Save')}
            </button>
            {missed && (
              <button type="button" disabled={saving} onClick={() => setNoAnswer((v) => !v)}
                className="rounded-xl border border-sand px-4 py-3 text-sm font-semibold text-terracotta transition hover:bg-cream">
                {isAr ? 'لم يرد' : 'No answer'}
              </button>
            )}
          </div>

          {missed && noAnswer && (
            <div className="space-y-3 rounded-xl border border-sand/70 bg-cream/40 p-4">
              <label className="block text-sm">
                <span className="mb-1 block font-semibold text-chocolate">{isAr ? 'المحاولة التالية' : 'Try again'}</span>
                <select value={retry} onChange={(e) => setRetry(e.target.value)}
                  className="w-full rounded-lg border border-sand bg-white px-3 py-2.5 text-sm focus:border-copper focus:outline-none">
                  <option value="1h">{isAr ? 'بعد ساعة' : 'In an hour'}</option>
                  <option value="3h">{isAr ? 'بعد 3 ساعات' : 'In 3 hours'}</option>
                  <option value="tomorrow">{isAr ? 'غداً 10:00 صباحاً' : 'Tomorrow at 10:00'}</option>
                  <option value="custom">{isAr ? 'وقت آخر…' : 'Another time…'}</option>
                </select>
              </label>
              {retry === 'custom' && (
                <input type="datetime-local" value={customRetry} onChange={(e) => setCustomRetry(e.target.value)} aria-label={isAr ? 'وقت المحاولة' : 'Retry time'}
                  className="w-full rounded-lg border border-sand bg-white px-3 py-2.5 text-sm focus:border-copper focus:outline-none" />
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={saving} onClick={() => submitNoAnswer(false)}
                  className="rounded-xl bg-copper px-4 py-2.5 text-sm font-bold text-white transition hover:bg-terracotta disabled:opacity-40">
                  {isAr ? 'جدولة المحاولة' : 'Schedule the retry'}
                </button>
                <button type="button" disabled={saving} onClick={() => submitNoAnswer(true)}
                  className="rounded-xl border border-[#6B4226] px-4 py-2.5 text-sm font-semibold text-[#6B4226] transition hover:bg-[#6B4226]/5 disabled:opacity-40">
                  {isAr ? 'إغلاق — تعذّر الوصول' : 'Close — not reached'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {picker.browser}
    </section>
  );
}
