/**
 * «تجديد العقد» / "Renew the lease" in one task (pm-lease, 8 Dec 2026; app_pm_lease_renew, migration 20261208920000), opened
 * from the lease page. The renewal is the same tenant in the same unit, starting the day after this lease ends; the person
 * chooses how long, the yearly rent (starting from the current one, with the rent rule's line) and how often it is paid, and
 * optionally types the Ejar number. The deposit held stays where it is; the renewal collects none. Someone who also holds
 * pm.leases.approve gets the renewal approved in the same save; anyone else sees it waiting for approval. A lease that cannot
 * be renewed says why, naming the lease concerned. One request key per opening, kept across retries, so a retried save
 * creates nothing twice. Its own permission, pm.leases.renew.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { requestKey, type Row } from '@/lib/propertyManagement/api';
import { CYCLES, pmError, word } from '@/lib/propertyManagement/labels';
import { Button } from '@/components/ui/standard/Button';
import { money } from '@/components/ui/standard/format';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ScreenState } from '@/components/ui/standard/States';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useAct, usePmLoad } from '../parts';
import { PmCard, pmDay, usePmText } from '../standardPm';
import { PmMoneyField } from '../PmMoneyField';
import { LeasePagesApiContext } from './leasePagesApi';
import { pmNoAccess } from './TenantPage';
import { useFromState } from './returnTo';
import { leaseHref } from './links';
import { rentCeilingNote } from './startingRent';
import {
  RENEW_PERIODS, blankRenew, renewBlockerWords, renewEnds, renewFieldError, renewPayload, renewRefusalLease, renewWaits, type RenewDraft,
} from './renew';
import './lease.css';

export function RenewLeaseTask({ leaseId, onClose, onDone, onOpenLease }: {
  leaseId: string;
  /** Opens another lease (the renewal, or the lease a refusal names) in the page's own record (RN-1). */
  onOpenLease?: (id: string) => void;
  onClose: () => void;
  /** Back to the lease page, which reads it again. */
  onDone: () => void;
}) {
  const { t, isAr, language } = usePmText(),
    navigate = useNavigate(),
    from = useFromState(),
    pages = useContext(LeasePagesApiContext),
    form = useStandardForm(),
    send = useAct(),
    key = useRef(requestKey()),
    read = usePmLoad(() => (pages.renewOptions ? pages.renewOptions(leaseId) : Promise.reject(new Error('unavailable'))), [leaseId]),
    [draft, setDraft] = useState<RenewDraft | null>(null),
    [done, setDone] = useState<Row | null>(null),
    [left, setLeft] = useState<Record<string, boolean>>({}),
    doneHeading = useRef<HTMLDivElement>(null);
  // After the save, focus goes to what was done (UI-RN-6).
  useEffect(() => { if (done) doneHeading.current?.focus(); }, [done]);
  const o = read.data as Row | null,
    lease = (o?.lease ?? {}) as Row,
    unit = (o?.unit ?? {}) as Row,
    tenant = (o?.tenant ?? {}) as Row,
    can = (o?.can ?? {}) as Row,
    blocker = (o?.blocker ?? null) as Row | null,
    startsOn = String(o?.starts_on ?? ''),
    f = draft ?? (o ? blankRenew(o) : null),
    change = (next: Partial<RenewDraft>) => { if (f) setDraft({ ...f, ...next }); },
    ends = f ? renewEnds(startsOn, f) : '',
    waits = f ? renewWaits(startsOn, f) : undefined,
    title = t('تجديد العقد', 'Renew the lease'),
    amount = (v: unknown) => money(Number(v), language),
    held = o?.deposit_held == null ? null : Number(o.deposit_held),
    blockedWords = blocker ? renewBlockerWords(String(blocker.code ?? ''), String(blocker.lease ?? '')) : undefined,
    noKey = !!o && !can.renew,
    // The Ejar number is recorded only when the renewal is approved in the same save (BW-RN-7, UI-RN-1).
    typesEjar = !!can.ejar && !!can.approve,
    fieldError = (field: 'ends_on' | 'annual_rent' | 'ejar_number') => {
      const w = f && left[field] ? renewFieldError(startsOn, f, field) : undefined;
      return w ? t(...w) : undefined;
    },
    blockedLease = blocker?.lease_id ? String(blocker.lease_id) : '';
  const openLease = (other: string) => (onOpenLease ? onOpenLease(other) : navigate(leaseHref(other), { state: from }));
  const submit = async () => {
    if (!f || !o || waits || blocker || noKey || !form.check()) return;
    await send.act(async () => {
      if (!pages.renew) throw new UserFacingError(t('التجديد غير متاح هنا بعد.', 'Renewing is not available here yet.'));
      try {
        return await pages.renew(renewPayload(leaseId, key.current, startsOn, f));
      } catch (reason) {
        const code = (reason instanceof Error ? reason.message : String(reason ?? '')).split(':')[0]?.trim() ?? '';
        const words = renewBlockerWords(code, renewRefusalLease(reason));
        if (words) throw new UserFacingError(t(...words));
        throw reason;
      }
    }, (result) => setDone((result ?? {}) as Row));
  };

  if (done) {
    const approved = done.status === 'approved', refused = String(done.not_approved ?? ''),
      sent = f ? renewPayload(leaseId, key.current, startsOn, f) : {};
    return (
      <TaskPage title={title} onClose={onDone} primary={{ label: t('فتح التجديد', 'Open the renewal'), onClick: () => openLease(String(done.id)) }}>
        <div className="pm-standard pm-lease-create">
          <PmCard title={approved ? t('جُدِّد العقد', 'The lease is renewed') : t('أُنشئ التجديد وينتظر الاعتماد', 'The renewal is created and waits for approval')}>
            <div ref={doneHeading} tabIndex={-1}>
              <ul className="pm-move-out__outcome" role="status">
                {!!done.repeated && <li>{t('كان هذا التجديد محفوظاً من قبل؛ لم يتكرر شيء.', 'This renewal was already saved; nothing was repeated.')}</li>}
                <li>{t('العقد ', 'Lease ')}<bdi>{String(done.number ?? '')}</bdi>{t(' من ', ' from ')}<bdi>{pmDay(String(done.starts_on ?? startsOn), language)}</bdi>
                  {sent.ends_on ? <>{t(' حتى ', ' to ')}<bdi>{pmDay(String(sent.ends_on), language)}</bdi></> : null}
                  {sent.annual_rent ? <> · <bdi>{amount(sent.annual_rent)}</bdi>{t(' سنوياً', ' a year')}</> : null}
                  {sent.payment_cycle ? <> · {word(CYCLES, String(sent.payment_cycle), isAr)}</> : null}.</li>
                {refused === 'rent_above_ceiling' && <li>{t('لم يُعتمد: الإيجار أعلى من إيجار آخر عقد للوحدة وقاعدة الإيجار تمنع ذلك. عدّل الإيجار ثم اعتمده.', 'Not approved: the rent is above the unit’s last lease rent and the rent rule refuses it. Change the rent, then approve it.')}</li>}
                {refused === 'no_lease_authority' && <li>{t('لم يُعتمد: لا توجد اتفاقية إدارة سارية تسمح للمكتب بتوقيع العقود لهذه الوحدة.', 'Not approved: no active management agreement lets the office sign leases for this unit.')}</li>}
                {!!refused && refused !== 'rent_above_ceiling' && refused !== 'no_lease_authority' && <li>{t('لم يُعتمد: ', 'Not approved: ')}{pmError(new Error(refused + ':'), isAr)}</li>}
                {!approved && !refused && <li>{t('يعتمده من يملك صلاحية اعتماد العقود.', 'Someone who can approve leases approves it.')}</li>}
                {!!done.ejar_recorded && <li>{t('سُجّل رقم «إيجار» للتجديد.', 'The Ejar number is recorded for the renewal.')}</li>}
                {!!done.ejar_not_recorded && <li>{t('لم يُسجَّل رقم «إيجار» لأن التجديد لم يُعتمد؛ أدخله من صفحة التجديد بعد اعتماده.', 'The Ejar number was not recorded because the renewal is not approved; type it on the renewal’s page once it is approved.')}</li>}
              </ul>
              <p className="pm-standard__note">
                {t('الباقي: ', 'Still to do: ')}
                {!done.ejar_recorded && t('رقم «إيجار» الخاص بالتجديد، ثم ', 'the renewal’s own Ejar number, then ')}
                {t('«بدء العقد» من صفحة التجديد في يومه الأول أو بعده؛ يبقى المستأجر ساكناً بلا فحص استلام ولا تسليم مفاتيح.', '“Start the lease” on the renewal’s page on its first day or later; the tenant stays in, with no move-in inspection and no keys.')}
              </p>
            </div>
          </PmCard>
        </div>
      </TaskPage>
    );
  }

  return (
    <TaskPage title={title} onClose={onClose} closeBlocked={send.busy} layout="form"
      primary={o && !blocker && !noKey ? {
        label: title,
        busy: send.busy,
        disabledReason: waits ? t(...waits) : !pages.renew ? t('التجديد غير متاح هنا بعد.', 'Renewing is not available here yet.') : undefined,
        onClick: () => { void submit(); },
      } : undefined}>
      <ScreenState
        status={o ? 'ready' : read.error ? (pmNoAccess(read.error) ? 'no-access' : 'failed') : 'loading'}
        loading={{ variant: 'record-body' }}
        noAccess={{ message: t('تحتاج صلاحية عرض العقود.', 'Seeing leases is required.') }}
        failed={{ message: read.error, onRetry: read.retry }}
      >
        {o && f && (
          <StandardForm form={form} className="pm-standard pm-lease-create" onSubmit={() => { void submit(); }}>
            {send.error && <RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={() => { void submit(); }} />}
            <PmCard title={t('العقد الحالي', 'The current lease')}>
              <p className="pm-standard__note">
                <bdi>{String(lease.number ?? '')}</bdi> · <bdi>{String(unit.name ?? '—')}</bdi> · <bdi>{String(tenant.name ?? '—')}</bdi>
              </p>
              <p className="pm-standard__note">
                {t('ينتهي في ', 'Ends on ')}<bdi>{lease.ends_on ? pmDay(String(lease.ends_on), language) : '—'}</bdi>
                {t(' · الإيجار السنوي ', ' · yearly rent ')}<bdi>{amount(lease.annual_rent)}</bdi>
              </p>
            </PmCard>
            {blocker || noKey ? (
              <div data-renew-blocked="">
                <p className="pm-lease-create__line pm-lease-create__line--alert" role="status">{blockedWords ? t(...blockedWords) : t('تحتاج صلاحية «تجديد العقود».', 'You need the “Renew leases” permission.')}</p>
                {!!blockedLease && (
                  <div className="pm-lease-create__more">
                    <Button tone="secondary" aria-label={t('فتح العقد', 'Open the lease') + ' ' + String(blocker?.lease ?? '')} onClick={() => openLease(blockedLease)}>
                      {t('فتح العقد', 'Open the lease')}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <PmCard title={t('التجديد', 'The renewal')}>
                <div className="pm-lease-create__grid">
                  <div className="pm-lease-create__choice">
                    <p className="pm-lease-create__label" aria-hidden="true">{t('المدة', 'Period')}</p>
                    <ChoiceButtons label={t('المدة', 'Period')} value={f.period} onChange={(period) => change({ period: period as RenewDraft['period'], ends_on: period === 'other' ? f.ends_on || ends : f.ends_on })}
                      options={RENEW_PERIODS.map((value) => ({ value, label: value === '6' ? t('6 أشهر', '6 months') : value === '12' ? t('سنة', '1 year') : value === '24' ? t('سنتان', '2 years') : t('تاريخ آخر', 'Other date') }))} />
                  </div>
                  <dl className="pm-lease-create__facts">
                    <div><dt>{t('يبدأ', 'Starts')}</dt><dd><bdi>{pmDay(startsOn, language)}</bdi></dd></div>
                    {f.period !== 'other' && <div><dt>{t('ينتهي', 'Ends')}</dt><dd><bdi>{ends ? pmDay(ends, language) : '—'}</bdi></dd></div>}
                  </dl>
                  {f.period === 'other' && (
                    <div onBlur={() => setLeft((x) => ({ ...x, ends_on: true }))}>
                      <DatePicker label={t('ينتهي', 'Ends')} value={f.ends_on} onChange={(ends_on) => change({ ends_on })} min={startsOn} />
                      {!!fieldError('ends_on') && <p className="standard-field__error">{fieldError('ends_on')}</p>}
                    </div>
                  )}
                </div>
                <div className="pm-lease-create__grid">
                  <div onBlur={() => setLeft((x) => ({ ...x, annual_rent: true }))}>
                    <PmMoneyField label={t('الإيجار السنوي', 'Yearly rent')} value={f.annual_rent} onChange={(annual_rent) => change({ annual_rent })} required
                      hint={rentCeilingNote({ rent_ceiling: unit.rent_ceiling }, f.annual_rent, language) ?? t('من إيجار العقد الحالي؛ يمكنك تغييره.', 'From the current lease’s rent; you can change it.')} />
                    {!!fieldError('annual_rent') && <p className="standard-field__error">{fieldError('annual_rent')}</p>}
                  </div>
                  <div className="pm-lease-create__choice">
                    <p className="pm-lease-create__label" aria-hidden="true">{t('يُدفع الإيجار', 'Rent is paid')}</p>
                    <ChoiceButtons label={t('يُدفع الإيجار', 'Rent is paid')} value={f.payment_cycle} onChange={(payment_cycle) => change({ payment_cycle })}
                      options={Object.keys(CYCLES).map((value) => ({ value, label: word(CYCLES, value, isAr) }))} />
                  </div>
                  {typesEjar && (
                    <div onBlur={() => setLeft((x) => ({ ...x, ejar_number: true }))}>
                      <TextField label={t('رقم إيجار للتجديد (اختياري)', 'The renewal’s Ejar number (optional)')} value={f.ejar_number} onChange={(ejar_number) => change({ ejar_number })} maxLength={30}
                        error={fieldError('ejar_number')}
                        hint={t('عقد «إيجار» جديد برقمه الخاص؛ لا يبدأ التجديد بدونه.', 'A new Ejar contract with its own number; the renewal does not start without it.')} />
                    </div>
                  )}
                </div>
                <p className="pm-standard__note" data-renew-deposit="">
                  {held != null && held > 0
                    ? <>{t('التأمين المحتجز ', 'The deposit held, ')}<bdi>{amount(held)}</bdi>{t('، يبقى كما هو ولا يُحصَّل من جديد؛ يُسوّى عند مغادرة المستأجر.', ', stays as it is and is not collected again; it is settled when the tenant leaves.')}</>
                    : t('لا يُحصَّل تأمين جديد مع التجديد.', 'No new deposit is collected with the renewal.')}
                </p>
                <p className="pm-standard__note">
                  {can.approve
                    ? t('يُعتمد التجديد في نفس الحفظ.', 'The renewal is approved in the same save.')
                    : t('يُنشأ التجديد وينتظر اعتماد من يملك صلاحية اعتماد العقود.', 'The renewal is created and waits for someone who can approve leases.')}
                </p>
              </PmCard>
            )}
          </StandardForm>
        )}
      </ScreenState>
    </TaskPage>
  );
}
