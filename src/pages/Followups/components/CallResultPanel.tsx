/**
 * «تسجيل نتيجة المكالمة» — who called (docs/call-result.md). Step 1: a client,
 * a supplier, a contractor or someone else (skipped when the number is already
 * a client). Step 2 for a client: maintenance (project + unit; the client is
 * closed as an owner) or interested in buying (the profile is created and the
 * page continues as a first booking call: result + next action). A missed call
 * is called back first; "no answer" tries again later or closes it.
 */
import { useMemo, useState } from 'react';
import { Building2, PhoneIncoming, PhoneMissed, CheckCircle2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import PhoneCallButton from '@/components/PhoneCallButton';
import { getOutcome } from '@/lib/salesProcess';
import { modelByName } from '@/lib/projects/projectView';
import { useProjectUnitsPicker } from '@/pages/Records/components/ProjectUnitsPicker';
import {
  CALLER_KINDS, callResultMessage, refreshRecords, saveCallResult,
  type CallResultAction, type CallResultPayload, type CallResultSaved, type CallerKind, type ClientNeed,
} from '@/lib/callResult';
import { fromRiyadhInput } from '@/lib/time/riyadhInput';
import { Button } from '@/components/ui/standard/Button';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { TextField } from '@/components/ui/standard/Field';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import { PickerTrigger } from '@/components/ui/standard/PickerPanel';
import { linkedClientLabel, relationshipLabel, useLinkedTo } from '@/lib/appSales/linkedPeople';
import { LinkedPersonNote } from '@/pages/Sales/components/LinkedPersonNote';
import { FuCard, FuChoice, FuFailure, FuNotice, fuWhen } from '../standard';

interface Props {
  record: AppRecord;
  readOnly: boolean;
  /** After a save: the task closed or was rescheduled (leave), or now has its client (stay). */
  onSaved: (saved: CallResultSaved) => void;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const firstId = (v: unknown) => str(Array.isArray(v) ? v[0] : v);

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

export default function CallResultPanel({ record, readOnly, onSaved }: Props) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const d = record.data as Record<string, unknown>;
  const clientId = firstId(d.client_id);
  const phone = str(d.caller_phone) ?? str(d.client_phone);
  const missed = d.call_missed === true;
  const known = str(d.caller_kind) as CallerKind | null;

  const [kind, setKind] = useState<CallerKind | 'linked' | null>(clientId ? 'client' : known);
  // A person linked to a client, without a profile of their own: their call is recorded for the client the employee names.
  const linkedTo = useLinkedTo(phone, !clientId).filter((person) => !person.has_profile);
  const [chosenClient, setChosenClient] = useState('');
  const linkedClient = linkedTo.length === 1 ? linkedTo[0]!.client_id : linkedTo.some((person) => person.client_id === chosenClient) ? chosenClient : '';
  const [need, setNeed] = useState<ClientNeed | null>(null);
  const [name, setName] = useState(str(d.caller_known_name) ?? '');
  const [note, setNote] = useState('');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [unitIds, setUnitIds] = useState<string[]>([]);
  const [noAnswer, setNoAnswer] = useState(false);
  const [retry, setRetry] = useState('1h');
  const [customRetry, setCustomRetry] = useState('');
  const [saving, setSaving] = useState(false);
  // P5.3 / C3: a refused or failed save stays in a banner above the buttons, in view, until it is fixed or closed.
  const [failure, setFailure] = useState<{ message: string; attempt: number; retry: () => void } | null>(null);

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
      setFailure(null);
      onSaved(saved);
    } catch (e) {
      const message = callResultMessage(e instanceof Error ? e.message : String(e), isAr);
      setFailure((current) => ({ message, attempt: (current?.attempt ?? 0) + 1, retry: () => void save(action, payload) }));
    } finally {
      setSaving(false);
    }
  };

  const named = () => ({ ...(name.trim() ? { caller_name: name.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });

  const submit = () => {
    if (!kind) return;
    if (kind === 'linked') return linkedClient ? void save('linked_person', { client_id: linkedClient, ...named() }) : undefined;
    if (kind !== 'client') return void save('not_client', { caller_kind: kind, ...named() });
    if (need === 'maintenance') {
      if (!projectId || unitIds.length !== 1) return;
      return void save('maintenance', { project_id: projectId, unit_id: unitIds[0], ...named() });
    }
    if (need === 'interested') return void save('interested', { ...(projectId ? { project_id: projectId } : {}), ...named() });
  };

  const submitNoAnswer = (close: boolean) => {
    if (close) return void save('unreached', note.trim() ? { note: note.trim() } : {});
    const at = retryAt(retry, customRetry);
    if (!at) return;
    void save('unreached', { retry_at: at });
  };

  const done = ['completed', 'cancelled', 'skipped'].includes(String(d.followup_status));
  const outcome = str(d.call_result) ? getOutcome(String(d.call_result)) : undefined;
  const calls = Number(d.call_count ?? 1) || 1;
  const canSave = !!kind && (kind !== 'linked' || !!linkedClient) && (kind !== 'client' || need === 'interested' || (need === 'maintenance' && !!projectId && unitIds.length === 1));

  const lang = isAr ? 'ar' : 'en';
  const saveReason = !kind ? (isAr ? 'اختر من المتصل أولاً.' : 'Choose who called first.')
    : kind === 'linked' && !linkedClient ? (isAr ? 'اختر العميل الذي اتصل بشأنه.' : 'Choose the client they called about.')
    : kind === 'client' && !need ? (isAr ? 'اختر ماذا يريد العميل.' : 'Choose what the client wants.')
      : kind === 'client' && need === 'maintenance' && (!projectId || unitIds.length !== 1) ? (isAr ? 'اختر المشروع ووحدة واحدة.' : 'Choose the project and one unit.')
        : undefined;
  const retryReason = retry === 'custom' && !retryAt(retry, customRetry) ? (isAr ? 'اختر وقت المحاولة التالية.' : 'Choose when to try again.') : undefined;
  const projectValue = picker.projectName
    ? `${picker.projectName}${picker.withUnits ? ` · ${picker.unitLabels.length > 0 ? picker.unitLabels.join(isAr ? '، ' : ', ') : (isAr ? 'لم تُحدَّد وحدات' : 'No units chosen')}` : ''}`
    : '';
  const title = missed ? (isAr ? 'مكالمة فائتة' : 'Missed call') : (isAr ? 'مكالمة واردة' : 'Incoming call');

  return (
    <FuCard label={isAr ? 'تسجيل نتيجة المكالمة' : 'Register the call result'} className="fu-call-result">
      <header className="fu-card__head">
        <div className="fu-stack">
          <h2 className="fu-card__title">
            <span className={`fu-icon${missed ? ' fu-icon--danger' : ''}`} aria-hidden="true">{missed ? <PhoneMissed /> : <PhoneIncoming />}</span>
            {title}
          </h2>
          <p className="fu-text">
            <span className="fu-strong"><Num>{phone ? formatPhone(phone) : '—'}</Num></span>
            {' · '}<Num>{fuWhen(str(d.last_call_at) ?? str(d.call_at), lang)}</Num>
            {calls > 1 && <> · {isAr ? (calls === 2 ? 'اتصل مرتين' : <>اتصل <Num>{calls}</Num> مرات</>) : <><Num>{calls}</Num> calls</>}</>}
          </p>
        </div>
        {!done && <PhoneCallButton phone={phone} isAr={isAr} taskId={record.id} className="standard-button standard-button--secondary fu-call-link" />}
      </header>

      {done ? (
        <FuNotice tone="success">
          <CheckCircle2 aria-hidden="true" />
          <span>{isAr ? 'سُجّلت النتيجة: ' : 'Recorded: '}{outcome ? (isAr ? outcome.label_ar : outcome.label_en) : String(d.call_result ?? d.followup_status)}
            {str(d.caller_name) && <> — {String(d.caller_name)}</>}</span>
        </FuNotice>
      ) : readOnly ? (
        <p className="fu-text">{isAr ? 'هذه المهمة لشخص آخر.' : 'This task belongs to someone else.'}</p>
      ) : (
        <>
          {missed && (
            <FuNotice tone="sand">{isAr ? 'اتصل بالرقم أولاً، ثم سجّل من المتصل. إن لم يرد، اختر «لم يرد».' : 'Call the number back first, then record who called. If nobody answers, choose “No answer”.'}</FuNotice>
          )}

          <LinkedPersonNote people={linkedTo} />
          {!clientId && (
            <FuChoice
              label={isAr ? 'من المتصل؟' : 'Who called?'}
              options={[...(linkedTo.length > 0 ? [{ value: 'linked', label: isAr ? 'شخص مرتبط بعميل' : 'Linked to a client' }] : []),
                ...CALLER_KINDS.map((k) => ({ value: k.value, label: isAr ? k.ar : k.en }))]}
              value={kind ?? ''}
              onChange={(value) => { setKind(value as CallerKind | 'linked'); setNoAnswer(false); }}
              hint={known && known !== 'client' ? (isAr ? 'هذا الرقم محفوظ من قبل بهذا التصنيف.' : 'This number was classified before.') : undefined}
            />
          )}

          {kind === 'linked' && linkedTo.length > 1 && (
            <FuChoice
              label={isAr ? 'بشأن أي عميل؟' : 'About which client?'}
              options={linkedTo.map((person) => ({ value: person.client_id, label: `${linkedClientLabel(person, isAr)} · ${relationshipLabel(person.relationship, isAr)}` }))}
              value={chosenClient}
              onChange={setChosenClient}
            />
          )}

          {kind === 'client' && (
            <div className="fu-stack">
              <FuChoice
                label={isAr ? 'ماذا يريد العميل؟' : 'What does the client want?'}
                options={[{ value: 'maintenance', label: isAr ? 'صيانة' : 'Maintenance' }, { value: 'interested', label: isAr ? 'مهتم بالشراء' : 'Interested in buying' }]}
                value={need ?? ''}
                onChange={(value) => { setNeed(value as ClientNeed); setUnitIds([]); }}
              />
              {need === 'maintenance' && (
                <p className="fu-hint">{isAr ? 'العميل مالك: يُنشأ ملفه إن لم يوجد ويُغلق «مغلق ناجح» دون متابعات. اختر مشروعه ووحدته.' : 'An owner: the profile is created if needed and closed as «مغلق ناجح», with no follow-ups. Choose the project and unit.'}</p>
              )}
              {need === 'interested' && (
                <p className="fu-hint">{isAr ? 'يُنشأ ملف العميل، ثم تسجل نتيجة المكالمة والإجراء التالي.' : 'The client profile is created; then record the call result and the next action.'}</p>
              )}
            </div>
          )}

          {kind === 'client' && need && (
            <PickerTrigger
              label={need === 'maintenance' ? (isAr ? 'المشروع والوحدة' : 'Project and unit') : (isAr ? 'المشروع المهتم به (اختياري)' : 'Project of interest (optional)')}
              value={projectValue}
              placeholder={need === 'maintenance' ? (isAr ? 'اختيار المشروع والوحدات' : 'Choose project & units') : (isAr ? 'اختيار المشروع' : 'Choose project')}
              open={picker.open}
              onClick={picker.openBrowser}
              icon={<Building2 />}
            />
          )}

          {kind && kind !== 'linked' && (kind !== 'client' || !clientId) && (
            <TextField label={isAr ? 'الاسم (اختياري)' : 'Name (optional)'} value={name} maxLength={120} onChange={setName} />
          )}
          {kind && (
            <TextField label={isAr ? 'ملاحظة (اختياري)' : 'Note (optional)'} value={note} maxLength={1000} textarea rows={2} onChange={setNote} />
          )}

          {failure && <FuFailure failure={failure} onRetry={async () => { failure.retry(); }} onClose={() => setFailure(null)} />}

          <div className="fu-row">
            {/* While «لم يرد» is open its own buttons are the way forward; the who-called save steps aside. */}
            {!(missed && noAnswer) && <Button busy={saving} disabledReason={canSave ? undefined : saveReason} onClick={submit}>
              {kind === 'client' && need === 'interested' ? (isAr ? 'متابعة: نتيجة المكالمة' : 'Continue: the call result')
                : kind === 'client' && need === 'maintenance' ? (isAr ? 'حفظ وإغلاق العميل' : 'Save and close the client')
                : (isAr ? 'حفظ' : 'Save')}
            </Button>}
            {missed && (
              <Button tone="secondary" disabled={saving} aria-expanded={noAnswer} onClick={() => setNoAnswer((v) => !v)}>
                {isAr ? 'لم يرد' : 'No answer'}
              </Button>
            )}
          </div>

          {missed && noAnswer && (
            <div className="fu-quote fu-stack">
              <FuChoice
                label={isAr ? 'المحاولة التالية' : 'Try again'}
                options={[
                  { value: '1h', label: isAr ? 'بعد ساعة' : 'In an hour' },
                  { value: '3h', label: isAr ? 'بعد 3 ساعات' : 'In 3 hours' },
                  { value: 'tomorrow', label: isAr ? 'غداً 10:00 صباحاً' : 'Tomorrow at 10:00' },
                  { value: 'custom', label: isAr ? 'وقت آخر…' : 'Another time…' },
                ]}
                value={retry}
                onChange={setRetry}
              />
              {retry === 'custom' && (
                <DateTimePicker label={isAr ? 'وقت المحاولة' : 'Retry time'} value={customRetry} onChange={setCustomRetry} from="07:00" to="23:30" step={15} />
              )}
              <div className="fu-row">
                <Button tone="secondary" disabled={saving} disabledReason={retryReason} onClick={() => submitNoAnswer(false)}>
                  {isAr ? 'جدولة المحاولة' : 'Schedule the retry'}
                </Button>
                <Button tone="secondary" disabled={saving} onClick={() => submitNoAnswer(true)}>
                  {isAr ? 'إغلاق — تعذّر الوصول' : 'Close — not reached'}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
      {picker.browser}
    </FuCard>
  );
}
