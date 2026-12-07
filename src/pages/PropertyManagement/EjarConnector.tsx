/**
 * Property management → «إيجار», the connector's two screens (docs/ejar-connector.md):
 *
 * - The office's Ejar link (pm.ejar.office): the CR or unified number and FAL licence Ejar
 *   checks, where the activation request stands, and Ejar's refusal in plain words. Sending
 *   the activation request and checking the manager's approval go through /api/ejar, which
 *   is off until Ejar's sandbox opens (rule 10); until then the screen says so instead of a button.
 * - Readiness (pm.ejar.send): every open lease not yet on Ejar, worst first, and for each one
 *   what is still missing, area by area, with blocking items before warnings.
 *
 * Settings layout (L7) for the office, list (L1) for readiness; standard pieces only.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { PpKey } from './PmPeopleParts';
import { FormRow, PhoneField, StandardForm, Switch, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { ACTIVATION_ERRORS } from '@/lib/ejar/errors';
import { serviceOn } from '@/lib/services';
import { EJAR_SERVICE, ejarRoute } from '@/lib/ejar/routeClient';
import { dayText } from '@/lib/commerce/format';
import {
  EjarApiContext, officeBlockers, READINESS_AREAS, readinessText,
  type EjarActivationStatus, type EjarOffice, type LeaseReadiness, type ReadinessArea, type ReadinessItem,
} from '@/lib/propertyManagement/ejar';
import { pmError } from '@/lib/propertyManagement/labels';
import { Section, useIsAr, useT } from './parts';
import { EjarDetailsTask } from './EjarDetailsTask';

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
  return <Section title={t('ربط المكتب بإيجار', 'Office link to Ejar')}>
    <ScreenState status={status}
      loading={{ variant: 'form', label: t('جارٍ تحميل ربط المكتب', 'Loading the office link') }}
      failed={{ message: error || t('تعذّر تحميل ربط المكتب. لم يتغير شيء. حاول مرة أخرى.', 'Could not load the office link. Nothing changed. Try again.'), onRetry: reload, attempt }}>
      {data && <OfficeLink office={data} isAr={isAr} onSaved={setData} />}
    </ScreenState>
  </Section>;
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
    <StandardForm form={form} className="pp-tinted" onSubmit={() => void save()}>
      <p className="text-sm text-charcoal">{t('يتحقق إيجار من هذه البيانات قبل ربط المكتب بوصل.', 'Ejar checks these details before it links the office to Wassel.')}</p>
      <PpKey>{t('المربعات الملوّنة مطلوبة لطلب الربط، والبيضاء اختيارية.', 'Tinted boxes are needed to ask Ejar for the link; white boxes are optional.')}</PpKey>
      <FormRow>
        <div data-required=""><TextField label={t('رقم السجل التجاري', 'CR number')} value={cr} onChange={setCr} inputMode="numeric" dir="ltr" maxLength={10} disabled={!office.can.office || locked}
          validate={digits(10, 'رقم السجل التجاري 10 أرقام.', 'The CR number is 10 digits.')} hint={t('أو الرقم الموحد، أحدهما يكفي.', 'Or the unified number; one is enough.')} /></div>
        <div data-required=""><TextField label={t('الرقم الموحد', 'Unified number')} value={unified} onChange={setUnified} inputMode="numeric" dir="ltr" maxLength={10} disabled={!office.can.office || locked}
          validate={(v) => (v && !/^7\d{9}$/.test(v) ? t('الرقم الموحد 10 أرقام يبدأ بـ 7.', 'The unified number is 10 digits starting with 7.') : undefined)} hint={t('أو رقم السجل التجاري، أحدهما يكفي.', 'Or the CR number; one is enough.')} /></div>
      </FormRow>
      <FormRow>
        <div data-required=""><TextField label={t('رقم ترخيص فال', 'FAL licence number')} value={fal} onChange={setFal} inputMode="numeric" dir="ltr" maxLength={12} disabled={!office.can.office || locked}
          validate={(v) => (!/^\d{6,12}$/.test(v) ? t('اكتب رقم الترخيص كما في منصة فال.', 'Write the licence number as it appears on the FAL platform.') : undefined)} /></div>
        <div data-required=""><DatePicker label={t('تاريخ انتهاء الترخيص', 'Licence expiry date')} value={falExpiry} onChange={setFalExpiry} allowPast showHijri disabled={!office.can.office || locked} /></div>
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
  </div>;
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
  return <Section title={t('جاهزية العقود لإيجار', 'Leases ready for Ejar')}>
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
  </Section>;
}

const AREA_ORDER: ReadinessArea[] = ['office', 'lease', 'property', 'unit', 'owner', 'tenant'];

/** One lease: what is missing, grouped by area, blocking items first. */
export function LeaseReadinessPanel({ leaseId, number }: { leaseId: string; number: string }) {
  const t = useT();
  const api = useContext(EjarApiContext);
  const { data, error, attempt, status, reload } = useEjarLoad(() => api.readiness(leaseId), [leaseId]);
  // The record an item names, opened in Ejar's details form; saving reads the lease's readiness again.
  const [editing, setEditing] = useState<{ entity: FormEntity; id: string } | null>(null);
  return <div className="rounded-2xl border border-[rgba(107,66,38,0.18)] bg-white p-4" aria-live="polite">
    <h4 className="mb-3 text-lg font-bold text-charcoal">{t('ما ينقص العقد', 'What the lease lacks')} <bdi>{number}</bdi></h4>
    <ScreenState status={status}
      loading={{ variant: 'record-body', label: t('جارٍ فحص العقد', 'Checking the lease') }}
      failed={{ message: error || t('تعذّر فحص العقد. لم يتغير شيء. حاول مرة أخرى.', 'Could not check the lease. Nothing changed. Try again.'), onRetry: reload, attempt }}>
      {data && <ReadinessBody data={data} onOpen={(item) => { if (formEntity(item)) setEditing({ entity: formEntity(item)!, id: item.entity_id! }); }} />}
    </ScreenState>
    {editing && <EjarDetailsTask entity={editing.entity} id={editing.id} onClose={() => setEditing(null)} onSaved={() => { void reload().catch(() => undefined); }} />}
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
    <span className="text-base text-charcoal">{readinessText(item.code, isAr)}</span>
    {onOpen && formEntity(item) && <Button tone="quiet" onClick={() => onOpen(item)}>{t('إكمال البيانات', 'Fill in the details')}</Button>}
  </li>;
}
