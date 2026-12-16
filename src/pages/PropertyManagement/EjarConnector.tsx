/**
 * Property management → «إيجار», the connector's two screens (docs/ejar-connector.md):
 *
 * - The office's Ejar link (pm.ejar.office): the CR or unified number and FAL licence Ejar
 *   checks, where the activation request stands, and Ejar's refusal in plain words. Sending
 *   the activation request and checking the manager's approval go through /api/ejar, which
 *   is off until Ejar's sandbox opens (rule 10); until then the screen says so instead of a button.
 * - Readiness (pm.ejar.send): every open lease not yet on Ejar, worst first, and for each one
 *   what is still missing, area by area, with blocking items before warnings, and «إرسال العقد إلى إيجار»
 *   (send_lease, plan A5) once /api/ejar is on, with the required notices on its confirmation.
 * - The notices the Ejar agreement requires (articles 4.11 and 4.12) under the office link. Draft wording.
 *
 * Settings layout (L7) for the office, list (L1) for readiness; standard pieces only.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn } from './PmDataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, PhoneField, StandardForm, Switch, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { Overlay } from '@/components/ui/standard/Overlay';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { ACTIVATION_ERRORS } from '@/lib/ejar/errors';
import { serviceOn } from '@/lib/services';
import { EJAR_ROUTE_WORDS, EJAR_SEND_NEXT, EJAR_SEND_STATUS, EJAR_SERVICE, ejarRoute } from '@/lib/ejar/routeClient';
import { dayText } from '@/lib/commerce/format';
import {
  EJAR_LEGAL_NOTICES, EjarApiContext, officeBlockers, READINESS_AREAS, readinessLine,
  type EjarActivationStatus, type EjarOffice, type EjarSendRead, type LeaseReadiness, type ReadinessArea, type ReadinessItem,
} from '@/lib/propertyManagement/ejar';
import { pmError } from '@/lib/propertyManagement/labels';
import { useIsAr, useT } from './parts';
import { PmCard } from './standardPm';
import { EjarReadyTask } from './lease/EjarReadyTask';

/** The service that sends the activation request. Off until switched on, so its buttons stay hidden (rule 10). */
export const EJAR_ACTIVATION_SERVICE = EJAR_SERVICE;

const STATUS_WORDS: Record<EjarActivationStatus, { ar: string; en: string; tone: StatusTone }> = {
  not_requested: { ar: 'غير مرتبط', en: 'Not linked', tone: 'quiet' },
  pending: { ar: 'بانتظار موافقة المدير', en: 'Waiting for the manager', tone: 'sand' },
  approved: { ar: 'مرتبط', en: 'Linked', tone: 'success' },
  rejected: { ar: 'رفض المدير الطلب', en: 'Manager declined', tone: 'danger' },
  expired: { ar: 'انتهت مهلة الموافقة', en: 'Approval time ran out', tone: 'danger' },
  refused: { ar: 'رفض إيجار الطلب', en: 'Ejar refused', tone: 'danger' },
};

/** Loads one Ejar call with the screen's five states. `deps` are what the call reads (a lease id): a change loads again. */
function useEjarLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const isAr = useIsAr();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(async () => {
    try { setData(await fn()); setError(''); } catch (e) { setError(pmError(e, isAr)); setAttempt((n) => n + 1); throw e; }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAr, ...deps]);
  useEffect(() => { void reload().catch(() => undefined); }, [reload]);
  const status: ScreenStatus = error && !data ? 'failed' : data ? 'ready' : 'loading';
  return { data, setData, error, attempt, status, reload };
}

// ---------------------------------------------------------------- the office's Ejar link

/** Stored digits (country code included, no +) to the phone box's E.164. */
export function phoneForField(stored: string | null | undefined): string {
  const digits = (stored ?? '').replace(/\D/g, '');
  return digits ? `+${digits}` : '';
}

/** The phone box's value back to stored digits; null when empty. */
export function phoneForDatabase(value: string): string | null {
  return value.replace(/\D/g, '') || null;
}

export function EjarOfficeSection() {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(EjarApiContext);
  const { data, setData, error, attempt, status, reload } = useEjarLoad(() => api.office());
  return <PmCard title={t('ربط المكتب بإيجار', 'Office link to Ejar')}>
    <ScreenState status={status}
      loading={{ variant: 'form', label: t('جارٍ تحميل ربط المكتب', 'Loading the office link') }}
      failed={{ message: error || t('تعذّر تحميل ربط المكتب. لم يتغير شيء. حاول مرة أخرى.', 'Could not load the office link. Nothing changed. Try again.'), onRetry: reload, attempt }}>
      {data && <OfficeLink office={data} isAr={isAr} onSaved={setData} />}
    </ScreenState>
  </PmCard>;
}

export function OfficeLink({ office, isAr, onSaved }: { office: EjarOffice; isAr: boolean; onSaved: (o: EjarOffice) => void }) {
  const t = useT();
  const api = useContext(EjarApiContext);
  const form = useStandardForm();
  const locked = office.activation_status === 'pending' || office.activation_status === 'approved';
  const [cr, setCr] = useState(office.cr_number ?? '');
  const [unified, setUnified] = useState(office.unified_number ?? '');
  const [fal, setFal] = useState(office.fal_number ?? '');
  const [falExpiry, setFalExpiry] = useState(office.fal_expires_on ?? '');
  const [registered, setRegistered] = useState(office.ejar_registered);
  const [managerName, setManagerName] = useState(office.manager_name ?? '');
  // The database keeps digits only (966500001234); the phone box reads and writes E.164 (+966500001234).
  const [managerPhone, setManagerPhone] = useState(phoneForField(office.manager_phone));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState('');
  const [failures, setFailures] = useState(0);
  const words = STATUS_WORDS[office.activation_status];
  const blockers = officeBlockers({ ...office, cr_number: cr || null, unified_number: unified || null, fal_number: fal || null, fal_expires_on: falExpiry || null, ejar_registered: registered });
  const digits = (n: number, ar: string, en: string) => (v: string) => (v && !new RegExp(`^\\d{${n}}$`).test(v) ? t(ar, en) : undefined);

  const save = async () => {
    setBusy(true); setFailure('');
    try {
      const res = await api.saveOffice({ cr_number: cr || null, unified_number: unified || null, fal_number: fal, fal_expires_on: falExpiry,
        ejar_registered: registered, manager_name: managerName || null, manager_phone: phoneForDatabase(managerPhone), expected_version: office.version });
      onSaved({ ...res.office, can: office.can });
      setSaved(true);
    } catch (e) { setFailure(pmError(e, isAr)); setFailures((n) => n + 1); } finally { setBusy(false); }
  };

  const refusal = office.activation_status === 'refused'
    ? (office.refusal_detail?.[isAr ? 'ar' : 'en'] ?? (office.refusal_code ? ACTIVATION_ERRORS[office.refusal_code]?.[isAr ? 'ar' : 'en'] : undefined)
      ?? t('رفض إيجار الطلب دون سبب واضح.', 'Ejar refused the request without a clear reason.'))
    : null;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <StatusChip tone={words.tone}>{isAr ? words.ar : words.en}</StatusChip>
      {office.activation_status === 'pending' && office.approval_due_by && <span className="text-sm text-charcoal">
        {t('يرسل إيجار رسالة نصية لمدير المكتب؛ يجب أن يوافق قبل', 'Ejar texts the office manager, who must approve by')} <bdi>{dayText(office.approval_due_by, isAr)}</bdi></span>}
      {office.activation_status === 'approved' && <span className="text-sm text-charcoal">{t('يمكن إرسال عقود هذا المكتب إلى إيجار.', 'This office\'s leases can be sent to Ejar.')}</span>}
    </div>
    {refusal && <p className="text-base text-charcoal">{refusal} {t('صحّح البيانات ثم أرسل الطلب مرة أخرى.', 'Correct the details, then send the request again.')}</p>}
    {office.fal_expired && <StatusChip tone="danger">{t('ترخيص فال منتهي', 'FAL licence expired')}</StatusChip>}

    {failure && <FailureBanner message={failure} attempt={failures} onClose={() => setFailure('')} onRetry={save} />}
    <StandardForm form={form} onSubmit={() => void save()}>
      <p className="text-sm text-charcoal">{t('يتحقق إيجار من هذه البيانات قبل ربط المكتب بوصل.', 'Ejar checks these details before it links the office to Wassel.')}</p>
      <FormRow>
        <TextField label={t('رقم السجل التجاري', 'CR number')} value={cr} onChange={setCr} inputMode="numeric" dir="ltr" maxLength={10} disabled={!office.can.office || locked}
          validate={digits(10, 'رقم السجل التجاري 10 أرقام.', 'The CR number is 10 digits.')} hint={t('أو الرقم الموحد، أحدهما يكفي.', 'Or the unified number; one is enough.')} />
        <TextField label={t('الرقم الموحد', 'Unified number')} value={unified} onChange={setUnified} inputMode="numeric" dir="ltr" maxLength={10} disabled={!office.can.office || locked}
          validate={(v) => (v && !/^7\d{9}$/.test(v) ? t('الرقم الموحد 10 أرقام يبدأ بـ 7.', 'The unified number is 10 digits starting with 7.') : undefined)} />
      </FormRow>
      <FormRow>
        <TextField label={t('رقم ترخيص فال', 'FAL licence number')} value={fal} onChange={setFal} inputMode="numeric" dir="ltr" maxLength={12} required disabled={!office.can.office || locked}
          validate={(v) => (!/^\d{6,12}$/.test(v) ? t('اكتب رقم الترخيص كما في منصة فال.', 'Write the licence number as it appears on the FAL platform.') : undefined)} />
        <DatePicker label={t('تاريخ انتهاء الترخيص', 'Licence expiry date')} value={falExpiry} onChange={setFalExpiry} allowPast showHijri disabled={!office.can.office || locked} />
      </FormRow>
      <Switch label={t('المكتب مسجل في إيجار كمكتب وساطة', 'The office is registered on Ejar as a brokerage office')}
        description={t('يرفض إيجار الطلب إن لم يكن المكتب مسجلاً ونشطاً فيه.', 'Ejar refuses the request if the office is not registered and active there.')}
        checked={registered} onChange={setRegistered} disabled={!office.can.office || locked} />
      <FormRow>
        <TextField label={t('اسم مدير المكتب في إيجار', 'Office manager\'s name on Ejar')} value={managerName} onChange={setManagerName} disabled={!office.can.office}
          hint={t('هو من تصله رسالة إيجار للموافقة.', 'The person who receives Ejar\'s approval SMS.')} />
        <PhoneField label={t('جوال مدير المكتب', 'Office manager\'s mobile')} value={managerPhone} onChange={setManagerPhone} disabled={!office.can.office} />
      </FormRow>
      {locked && <p className="text-sm text-charcoal">{t('السجل والترخيص لا يتغيران والطلب مفتوح أو المكتب مرتبط.', 'The CR and licence cannot change while the request is open or the office is linked.')}</p>}
      {office.can.office && <Button type="submit" busy={busy} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}>{t('حفظ بيانات المكتب', 'Save office details')}</Button>}
    </StandardForm>

    {office.can.office && office.activation_status !== 'approved' && <ActivationStep blockers={blockers} isAr={isAr} pending={office.activation_status === 'pending'}
      onChanged={async () => onSaved({ ...(await api.office()), can: office.can })} />}
    <EjarLegalNotices isAr={isAr} />
  </div>;
}

/** The notices the Ejar agreement requires (articles 4.11 and 4.12), one compact line each. Draft wording, awaiting the owner. */
export function EjarLegalNotices({ isAr }: { isAr: boolean }) {
  return <ul className="space-y-1 border-t border-[rgba(107,66,38,0.10)] pt-3 text-sm text-charcoal" aria-label={isAr ? 'تنبيهات إيجار' : 'Ejar notices'}>
    {EJAR_LEGAL_NOTICES.map(([ar, en]) => <li key={en}>{isAr ? ar : en}</li>)}
  </ul>;
}

/** What is left before the request can go, and the request itself once the Ejar service is on. */
function ActivationStep({ blockers, isAr, pending, onChanged }: { blockers: Array<{ key: string; ar: string; en: string }>; isAr: boolean; pending: boolean; onChanged: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [failures, setFailures] = useState(0);
  const [note, setNote] = useState('');
  const run = async (action: 'activate' | 'check_link') => {
    setBusy(true); setFailure(''); setNote('');
    try {
      const answer = await ejarRoute(action, {}, isAr);
      if (action === 'check_link' && answer.activation_status === 'pending') {
        setNote(t('لم يوافق مدير المكتب بعد. يصل إليه الطلب برسالة نصية من إيجار.', 'The office manager has not approved yet. Ejar sent them the request by SMS.'));
      }
      await onChanged();
    } catch (e) { setFailure(e instanceof Error ? e.message : t('تعذّر الإرسال. لم يتغير شيء.', 'Could not send. Nothing changed.')); setFailures((n) => n + 1); } finally { setBusy(false); }
  };
  const on = serviceOn(EJAR_SERVICE);
  return <div className="space-y-2 border-t border-[rgba(107,66,38,0.10)] pt-4">
    <h4 className="text-base font-bold text-charcoal">{t('طلب ربط المكتب', 'Link request')}</h4>
    {blockers.length > 0
      ? <ul className="space-y-1 text-base text-charcoal">{blockers.map((b) => <li key={b.key}>{isAr ? b.ar : b.en}</li>)}</ul>
      : <p className="text-base text-charcoal">{t('البيانات مكتملة. سيرسل وصل الطلب إلى إيجار، ثم يوافق مدير المكتب برسالة نصية خلال 7 أيام.', 'The details are complete. Wassel will send the request to Ejar, then the office manager approves by SMS within 7 days.')}</p>}
    {failure && <FailureBanner message={failure} attempt={failures} onClose={() => setFailure('')} onRetry={() => run(pending ? 'check_link' : 'activate')} />}
    {note && <p role="status" className="text-base text-charcoal">{note}</p>}
    {on && !pending && blockers.length === 0 && <Button tone="secondary" busy={busy} onClick={() => void run('activate')}>{t('إرسال طلب الربط إلى إيجار', 'Send the link request to Ejar')}</Button>}
    {on && pending && <Button tone="secondary" busy={busy} onClick={() => void run('check_link')}>{t('التحقق من موافقة المدير', 'Check the manager\'s approval')}</Button>}
    {!on && <p className="text-sm text-charcoal">
      {t('الربط المباشر مع إيجار لم يُفعَّل بعد في وصل؛ سيظهر زر الإرسال هنا عند تفعيله.', 'The direct Ejar connection is not switched on in Wassel yet; the send button will appear here once it is.')}</p>}
  </div>;
}

// ---------------------------------------------------------------- readiness

type ReadyRow = Omit<LeaseReadiness, 'items'> & { number: string; id: string };

export function EjarReadinessSection() {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(EjarApiContext);
  const { data, error, attempt, status, reload } = useEjarLoad(async () => (await api.readinessList()).map((r) => ({ ...r, id: r.lease_id })) as ReadyRow[]);
  const [open, setOpen] = useState<string | null>(null);
  const columns: DataColumn<ReadyRow>[] = [
    { key: 'number', label: t('العقد', 'Lease'), kind: 'text', primary: true, phone: 'title' },
    { key: 'state', label: t('الحالة', 'State'), kind: 'status', phone: 'chip',
      value: (r) => (r.ready ? { label: t('جاهز للإرسال', 'Ready to send'), tone: 'success' } : { label: t(`ناقص ${r.errors}`, `${r.errors} missing`), tone: 'danger' }) },
    { key: 'warnings', label: t('تنبيهات', 'Warnings'), kind: 'number', phone: 'fact' },
    { key: 'start', label: t('يبدأ', 'Starts'), kind: 'date', phone: 'fact', value: (r) => r.derived.contract_start_date, render: (r) => <bdi>{dayText(r.derived.contract_start_date, isAr)}</bdi> },
  ];
  return <PmCard title={t('جاهزية العقود لإيجار', 'Leases ready for Ejar')}>
    <ScreenState status={status === 'ready' && data?.length === 0 ? 'empty' : status}
      loading={{ variant: 'list', label: t('جارٍ فحص العقود', 'Checking leases') }}
      empty={{ message: t('لا توجد عقود مفتوحة لم تُرسل إلى إيجار. ستظهر هنا العقود الجديدة وما ينقصها.', 'No open leases waiting for Ejar. New leases and what they lack will appear here.') }}
      failed={{ message: error || t('تعذّر فحص العقود. لم يتغير شيء. حاول مرة أخرى.', 'Could not check the leases. Nothing changed. Try again.'), onRetry: reload, attempt }}>
      {data && <div className="space-y-4">
        <p className="text-sm text-charcoal">{t('العقود التي ينقصها شيء تظهر أولاً. افتح عقداً لترى ما ينقصه.', 'Leases missing something come first. Open one to see what it lacks.')}</p>
        <DataList rows={data} columns={columns} onOpen={(r) => setOpen(open === r.id ? null : r.id)}
          lateReason={(r) => (r.ready ? undefined : t('لا يمكن إرساله بعد', 'Cannot be sent yet'))} />
        {/* Keyed per lease: another lease starts from its own loading state, never the previous lease's items. */}
        {open && <LeaseReadinessPanel key={open} leaseId={open} number={data.find((r) => r.id === open)?.number ?? ''} />}
      </div>}
    </ScreenState>
  </PmCard>;
}

const AREA_ORDER: ReadinessArea[] = ['office', 'lease', 'property', 'unit', 'owner', 'tenant'];

/** One lease: what is missing, grouped by area, blocking items first. */
export function LeaseReadinessPanel({ leaseId, number }: { leaseId: string; number: string }) {
  const t = useT();
  const api = useContext(EjarApiContext);
  const { data, error, attempt, status, reload } = useEjarLoad(() => api.readiness(leaseId), [leaseId]);
  // An item's «إكمال البيانات» opens the lease's one task («تجهيز العقد لإيجار»), which fills in every record the lease
  // needs together; saving reads the lease's readiness again.
  const [editing, setEditing] = useState(false);
  return <div className="rounded-2xl border border-[rgba(107,66,38,0.18)] bg-white p-4" aria-live="polite">
    <h4 className="mb-3 text-lg font-bold text-charcoal">{t('ما ينقص العقد', 'What the lease lacks')} <bdi>{number}</bdi></h4>
    <ScreenState status={status}
      loading={{ variant: 'record-body', label: t('جارٍ فحص العقد', 'Checking the lease') }}
      failed={{ message: error || t('تعذّر فحص العقد. لم يتغير شيء. حاول مرة أخرى.', 'Could not check the lease. Nothing changed. Try again.'), onRetry: reload, attempt }}>
      {data && <ReadinessBody data={data} onOpen={(item) => { if (formEntity(item)) setEditing(true); }} />}
      {data && serviceOn(EJAR_SERVICE) && <EjarSendStep leaseId={leaseId} readiness={data} onSent={() => { void reload().catch(() => undefined); }} />}
    </ScreenState>
    {editing && <EjarReadyTask leaseId={leaseId} onClose={() => setEditing(false)} onSaved={() => { void reload().catch(() => undefined); }} />}
  </div>;
}

type FormEntity = 'building' | 'unit' | 'party';

/** The details form that fixes an item, when the item names a building, a unit or a person. */
export function formEntity(item: ReadinessItem): FormEntity | null {
  return item.entity_id && (item.entity === 'building' || item.entity === 'unit' || item.entity === 'party') ? item.entity : null;
}

/** The items of one lease, grouped by area, blocking first. */
export function ReadinessBody({ data, onOpen }: { data: LeaseReadiness; onOpen?: (item: ReadinessItem) => void }) {
  const t = useT();
  const isAr = useIsAr();
  return <>
      {(data.items.length === 0
        ? <p className="text-base text-charcoal">{t('لا ينقصه شيء. العقد جاهز للإرسال إلى إيجار.', 'Nothing is missing. The lease is ready to send to Ejar.')}</p>
        : <div className="space-y-4">
          {data.derived.contract_type && <p className="text-sm text-charcoal">
            {data.derived.contract_type === 'commercial' ? t('سيُرسل كعقد تجاري.', 'It will be sent as a commercial contract.') : t('سيُرسل كعقد سكني.', 'It will be sent as a residential contract.')}</p>}
          {AREA_ORDER.map((area) => {
            const items = data.items.filter((i) => i.area === area).sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
            if (!items.length) return null;
            return <div key={area} className="space-y-2">
              <p className="text-base font-bold text-charcoal">{READINESS_AREAS[area][isAr ? 0 : 1]}</p>
              <ul className="space-y-2">{items.map((i, n) => <ReadinessLine key={`${i.code}-${i.entity_id ?? n}`} item={i} isAr={isAr} onOpen={onOpen} />)}</ul>
            </div>;
          })}
        </div>)}
  </>;
}

function ReadinessLine({ item, isAr, onOpen }: { item: ReadinessItem; isAr: boolean; onOpen?: (item: ReadinessItem) => void }) {
  const t = useT();
  return <li className="flex flex-wrap items-start gap-2">
    <StatusChip tone={item.level === 'error' ? 'danger' : 'sand'}>{item.level === 'error' ? t('ناقص', 'Missing') : t('تنبيه', 'Warning')}</StatusChip>
    <span className="text-base text-charcoal">{readinessLine(item, isAr)}</span>
    {onOpen && formEntity(item) && <Button tone="quiet" onClick={() => onOpen(item)}>{t('إكمال البيانات', 'Fill in the details')}</Button>}
  </li>;
}

// ---------------------------------------------------------------- sending the lease (send_lease, plan A5)

/** Whether only the brokerage agreement stands between the lease and Ejar: the send checks that one on Ejar itself. */
export function sendBlocked(r: LeaseReadiness): boolean {
  return r.items.some((i) => i.level === 'error' && i.code !== 'brokerage_agreement_missing');
}

/** A line of the send panel; `warn` lines use the compact warning style (P13.S7.3, P13.S7.4). */
export interface SendLine { text: string; warn?: boolean }

/** The archive warning in words: «اليوم», «غداً / يوم واحد», «يومين» and their English, with the day itself. */
export function archiveWarning(archiveBy: string, isAr: boolean, now = new Date()): string | null {
  const left = Math.max(0, Math.ceil((Date.parse(archiveBy) - now.getTime()) / 86_400_000));
  if (!Number.isFinite(left) || left > 2) return null;
  const day = dayText(archiveBy, isAr);
  if (isAr) return `يؤرشف إيجار المسودة ${left === 0 ? 'اليوم' : left === 1 ? 'خلال يوم واحد' : 'خلال يومين'} (${day}) إن لم تُحدَّث.`;
  return `Ejar archives the draft ${left === 0 ? 'today' : left === 1 ? 'tomorrow' : 'in 2 days'} (${day}) unless it is updated.`;
}

/** What the panel says of a send after any reload: its state, the last reason it stopped and what to do next. */
export function sendLines(data: EjarSendRead, isAr: boolean, now = new Date()): SendLine[] {
  const i = isAr ? 0 : 1;
  const out: SendLine[] = [];
  if (data.status === 'none') return out;
  // A send that stopped half way (the server stopped) still says «running»: say plainly where it stands.
  out.push({ text: data.status === 'running' && !data.sending
    ? (isAr ? 'توقف الإرسال قبل أن يكتمل؛ أرسل مرة أخرى ليكمل من حيث توقف.' : 'The send stopped before it finished; send again to continue from where it stopped.')
    // Stopped by Wassel before anything reached Ejar: never "Ejar could not be reached".
    : data.status === 'failed' && data.refusal?.code === 'ejar_refused_locally' ? (isAr ? 'أوقف وصل الإرسال قبل الوصول إلى إيجار' : 'Wassel stopped the send before it reached Ejar')
      : EJAR_SEND_STATUS[data.status][i] });
  const r = data.refusal;
  if (r) {
    const owners = r.owners.filter(Boolean).join(isAr ? '، ' : ', ');
    out.push({ text: [EJAR_ROUTE_WORDS[r.code]?.[i], owners && `${isAr ? 'المالك' : 'Owner'}: ${owners}.`, (isAr ? r.ejar?.ar : r.ejar?.en) ?? null].filter(Boolean).join(' ') });
    if (r.next && EJAR_SEND_NEXT[r.next]) out.push({ text: EJAR_SEND_NEXT[r.next]![i] });
  }
  if (data.archive_by && data.status !== 'registered' && data.status !== 'awaiting_parties') {
    // From day 5 the warning is plain: Ejar archives a draft 7 days after its last update.
    const warning = archiveWarning(data.archive_by, isAr, now);
    if (warning) out.push({ text: warning, warn: true });
  }
  return out.filter((l) => l.text);
}

/** Refusals that another try cannot fix: their words say what to do instead, and no «Try again» is offered. */
export const SEND_NO_RETRY = new Set(['ejar_property_not_on_ejar', 'lease_not_found', 'ejar_journey_not_found', 'ejar_not_ready', 'ejar_brokerage_missing',
  'ejar_mode_manual', 'ejar_lease_changed', 'ejar_send_submitted', 'ejar_registered_by_hand', 'ejar_already_on_ejar', 'permission_required', 'ejar_refused']);

/** The send step's buttons: greyed with their reasons, never hidden by stage (owner UI rule 3). */
export function sendButtons(data: EjarSendRead, readiness: LeaseReadiness, isAr: boolean) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const registered = data.status === 'registered';
  const pdfPending = registered && !!data.pdf_pending;
  const waiting = data.status === 'awaiting_parties';
  const manual = (data.mode ?? 'manual') === 'manual';
  const sendReason = registered && !pdfPending ? t('وثّق إيجار هذا العقد.', 'Ejar has registered this lease.')
    : manual ? t('إيجار في الوضع اليدوي: سجّل الخطوات في سجل إيجار.', 'Ejar is in manual mode: record the steps in the Ejar log.')
      : data.sending ? t('يُرسل الآن؛ انتظر قليلاً.', 'Being sent now; wait a moment.')
        : !waiting && !registered && sendBlocked(readiness) ? t('أكمل ما ينقص العقد أولاً.', 'Complete what the lease lacks first.') : undefined;
  const label = pdfPending ? t('جلب ملف العقد', 'Fetch the contract file') : waiting ? t('التحقق من موافقة الأطراف', 'Check the parties\' approval') : t('إرسال العقد إلى إيجار', 'Send the lease to Ejar');
  const cancelReason = data.status === 'none' ? null
    : data.sending ? t('يُرسل الآن؛ انتظر قليلاً.', 'Being sent now; wait a moment.')
      : registered ? t('وثّق إيجار العقد؛ لا يوجد ما يُلغى.', 'Ejar has registered the contract; there is nothing to cancel.')
        : !data.cancellable ? t('قُدّم إلى إيجار من قبل؛ يُسوّى في موقع إيجار.', 'Already submitted to Ejar; settle it on Ejar\'s website.') : undefined;
  return { label, sendReason, cancelReason, direct: waiting || pdfPending, asksFees: data.status === 'none' || !!data.fees_needed };
}

/**
 * «إرسال العقد إلى إيجار»: shown only while /api/ejar is on (rule 10) and to holders of pm.ejar.send; greyed with its reason
 * while it cannot be used. Any send that may reach submit confirms first with the required notices (and who pays Ejar's
 * fee while that is open); cancelling confirms first too, since it archives the Ejar draft for good.
 */
export function EjarSendStep({ leaseId, readiness, onSent }: { leaseId: string; readiness: LeaseReadiness; onSent: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(EjarApiContext);
  const { data, error, attempt, status, reload } = useEjarLoad(() => api.send(leaseId), [leaseId]);
  const [open, setOpen] = useState<'send' | 'cancel' | null>(null);
  const [fees, setFees] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; code: string } | null>(null);
  const [failures, setFailures] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  // Hidden only when the read says this person may not send; loading and a failed read show their states.
  if (data && !data.can.send) return null;
  const run = async (action: 'send_lease' | 'cancel_send') => {
    if (!data) return;
    setBusy(true); setFailure(null); setNotes([]);
    try {
      const b = sendButtons(data, readiness, isAr);
      const answer = await ejarRoute(action, { leaseId, ...(action === 'send_lease' && b.asksFees && fees ? { feesPaidBy: fees } : {}) }, isAr);
      setNotes((answer.warnings ?? []).map((w) => EJAR_ROUTE_WORDS[w.code]?.[isAr ? 0 : 1] ?? '').filter(Boolean));
      setOpen(null);
      onSent();
    } catch (e) {
      setFailure({ text: e instanceof Error ? e.message : t('تعذّر الإرسال. لم يتغير شيء.', 'Could not send. Nothing changed.'), code: (e as { code?: string })?.code ?? '' });
      setFailures((n) => n + 1);
    } finally { setBusy(false); void reload().catch(() => undefined); }
  };
  const retry = failure && !SEND_NO_RETRY.has(failure.code) ? () => run(open === 'cancel' ? 'cancel_send' : 'send_lease') : undefined;
  const b = data ? sendButtons(data, readiness, isAr) : null;
  return <div className="mt-4 space-y-2 border-t border-[rgba(107,66,38,0.10)] pt-4" aria-live="polite">
    <ScreenState status={status} loading={{ variant: 'record-body', label: t('جارٍ قراءة الإرسال إلى إيجار', 'Reading the send to Ejar') }}
      failed={{ message: error || t('تعذّرت قراءة الإرسال إلى إيجار. لم يتغير شيء. حاول مرة أخرى.', 'Could not read the send to Ejar. Nothing changed. Try again.'), onRetry: reload, attempt }}>
      {data && b && <>
        {sendLines(data, isAr).map((line) => <p key={line.text} className={line.warn ? 'pm-standard__warn' : 'text-base text-charcoal'}>{line.text}</p>)}
        {notes.map((line) => <p key={line} role="status" className="pm-standard__warn">{line}</p>)}
        {failure && !open && <FailureBanner message={failure.text} attempt={failures} onClose={() => setFailure(null)} onRetry={retry} />}
        <div className="flex flex-wrap gap-2">
          <Button tone="secondary" disabledReason={b.sendReason} onClick={() => (b.direct ? void run('send_lease') : setOpen('send'))} busy={busy && !open}>{b.label}</Button>
          {b.cancelReason !== null && <Button tone="quiet" disabledReason={b.cancelReason} onClick={() => setOpen('cancel')}>{t('إلغاء الإرسال', 'Cancel the send')}</Button>}
        </div>
        <Overlay open={open === 'cancel'} title={t('إلغاء الإرسال إلى إيجار', 'Cancel the send to Ejar')} onClose={() => { if (!busy) setOpen(null); }} closeBlocked={busy}
          primary={{ label: t('إلغاء الإرسال وأرشفة المسودة', 'Cancel the send and archive the draft'), tone: 'danger', busy, onClick: () => run('cancel_send') }}>
          <div className="space-y-3">
            {failure && <FailureBanner message={failure.text} attempt={failures} onClose={() => setFailure(null)} onRetry={retry} />}
            <p className="text-base text-charcoal">{t('تُؤرشف مسودة العقد في إيجار نهائياً ولا يمكن استعادتها، ثم يبدأ الإرسال التالي مسودة جديدة. العقد في وصل لا يتغير.',
              'The contract\'s draft on Ejar is archived for good and cannot be restored; the next send then starts a new draft. The lease in Wassel does not change.')}</p>
          </div>
        </Overlay>
        <Overlay open={open === 'send'} title={t('إرسال العقد إلى إيجار', 'Send the lease to Ejar')} onClose={() => { if (!busy) setOpen(null); }} closeBlocked={busy}
          primary={{ label: t('إرسال العقد إلى إيجار', 'Send the lease to Ejar'), busy, onClick: () => run('send_lease'),
            disabledReason: !b.asksFees || fees ? undefined : t('اختر من يدفع رسوم إيجار.', 'Choose who pays Ejar\'s fee.') }}>
          <div className="space-y-3">
            {failure && <FailureBanner message={failure.text} attempt={failures} onClose={() => setFailure(null)} onRetry={retry} />}
            <p className="text-base text-charcoal">{t('يرسل وصل العقد إلى إيجار باسم مكتبك، ثم يوافق الأطراف عليه برسالة نصية من إيجار.', 'Wassel sends the lease to Ejar in your office\'s name; the parties then approve it by Ejar\'s SMS.')}</p>
            {b.asksFees && <ChoiceButtons label={t('من يدفع رسوم إيجار', 'Who pays Ejar\'s fee')} value={fees} onChange={setFees}
              options={[{ value: 'brokerage_office', label: t('المكتب', 'The office') }, { value: 'lessor', label: t('المؤجر', 'The lessor') }]} />}
            <EjarLegalNotices isAr={isAr} />
          </div>
        </Overlay>
      </>}
    </ScreenState>
  </div>;
}
