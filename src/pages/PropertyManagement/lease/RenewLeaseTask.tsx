/**
 * «تجديد العقد» / "Renew the lease" in one task (pm-lease, 8 Dec 2026; app_pm_lease_renew, migration 20261208920000), opened
 * from the lease page. The renewal is the same tenant in the same unit, starting the day after this lease ends; the person
 * chooses how long, the yearly rent (starting from the current one, with the rent rule's line) and how often it is paid, and
 * optionally types the Ejar number. The deposit held stays where it is; the renewal collects none. Someone who also holds
 * pm.leases.approve gets the renewal approved in the same save; anyone else sees it waiting for approval. A lease that cannot
 * be renewed says why, naming the lease concerned. One request key per opening, kept across retries, so a retried save
 * creates nothing twice. Its own permission, pm.leases.renew.
 */
import { useContext, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { requestKey, type Row } from '@/lib/propertyManagement/api';
import { CYCLES, word } from '@/lib/propertyManagement/labels';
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
  RENEW_PERIODS, blankRenew, renewBlockerWords, renewEnds, renewPayload, renewRefusalLease, renewWaits, type RenewDraft,
} from './renew';
import './lease.css';

export function RenewLeaseTask({ leaseId, onClose, onDone }: {
  leaseId: string;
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
    [done, setDone] = useState<Row | null>(null);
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
    noKey = !!o && !can.renew;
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
    const approved = done.status === 'approved', refused = String(done.not_approved ?? '');
    return (
      <TaskPage title={title} onClose={onDone} primary={{ label: t('فتح التجديد', 'Open the renewal'), onClick: () => navigate(leaseHref(String(done.id)), { state: from }) }}
        secondaryButton={{ label: t('العودة إلى العقد', 'Back to the lease'), onClick: onDone }}>
        <div className="pm-standard pm-lease-create">
          <PmCard title={approved ? t('جُدِّد العقد', 'The lease is renewed') : t('أُنشئ التجديد وينتظر الاعتماد', 'The renewal is created and waits for approval')}>
            <ul className="pm-move-out__outcome" role="status">
              {!!done.repeated && <li>{t('كان هذا التجديد محفوظاً من قبل؛ لم يتكرر شيء.', 'This renewal was already saved; nothing was repeated.')}</li>}
              <li>{t('العقد ', 'Lease ')}<bdi>{String(done.number ?? '')}</bdi>{t(' يبدأ في ', ' starts on ')}<bdi>{pmDay(String(done.starts_on ?? startsOn), language)}</bdi>.</li>
              {refused === 'rent_above_ceiling' && <li>{t('لم يُعتمد: الإيجار أعلى من إيجار آخر عقد للوحدة وقاعدة الإيجار تمنع ذلك. عدّل الإيجار ثم اعتمده.', 'Not approved: the rent is above the unit’s last lease rent and the rent rule refuses it. Change the rent, then approve it.')}</li>}
              {refused === 'no_lease_authority' && <li>{t('لم يُعتمد: لا توجد اتفاقية إدارة سارية تسمح للمكتب بتوقيع العقود لهذه الوحدة.', 'Not approved: no active management agreement lets the office sign leases for this unit.')}</li>}
              {!approved && !refused && <li>{t('يعتمده من يملك صلاحية اعتماد العقود.', 'Someone who can approve leases approves it.')}</li>}
              {!!done.ejar_recorded && <li>{t('سُجّل رقم «إيجار» للتجديد.', 'The Ejar number is recorded for the renewal.')}</li>}
            </ul>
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
              <p className="pm-standard__note" role="status" data-renew-blocked="">
                {blockedWords ? t(...blockedWords) : t('تحتاج صلاحية «تجديد العقود».', 'You need the “Renew leases” permission.')}
              </p>
            ) : (
              <PmCard title={t('التجديد', 'The renewal')}>
                <div className="pm-lease-create__grid">
                  <p className="pm-lease-create__ends">{t('يبدأ', 'Starts')}: <bdi>{pmDay(startsOn, language)}</bdi></p>
                  {f.period === 'other' ? (
                    <DatePicker label={t('ينتهي', 'Ends')} value={f.ends_on} onChange={(ends_on) => change({ ends_on })} min={startsOn} />
                  ) : (
                    <p className="pm-lease-create__ends">{t('ينتهي', 'Ends')}: <bdi>{ends ? pmDay(ends, language) : '—'}</bdi></p>
                  )}
                  <PmMoneyField label={t('الإيجار السنوي', 'Yearly rent')} value={f.annual_rent} onChange={(annual_rent) => change({ annual_rent })} required
                    hint={rentCeilingNote({ rent_ceiling: unit.rent_ceiling }, f.annual_rent, language) ?? t('من إيجار العقد الحالي؛ يمكنك تغييره.', 'From the current lease’s rent; you can change it.')} />
                  {!!can.ejar && (
                    <TextField label={t('رقم إيجار (اختياري)', 'Ejar number (optional)')} value={f.ejar_number} onChange={(ejar_number) => change({ ejar_number })} maxLength={30}
                      hint={t('يُسجّل عند اعتماد التجديد في نفس الحفظ.', 'Recorded when the renewal is approved in the same save.')} />
                  )}
                </div>
                <div className="pm-lease-create__grid">
                  <div className="pm-lease-create__choice">
                    <p className="pm-lease-create__label" aria-hidden="true">{t('المدة', 'Period')}</p>
                    <ChoiceButtons label={t('المدة', 'Period')} value={f.period} onChange={(period) => change({ period: period as RenewDraft['period'], ends_on: period === 'other' ? f.ends_on || ends : f.ends_on })}
                      options={RENEW_PERIODS.map((value) => ({ value, label: value === '6' ? t('6 أشهر', '6 months') : value === '12' ? t('سنة', '1 year') : value === '24' ? t('سنتان', '2 years') : t('تاريخ آخر', 'Other date') }))} />
                  </div>
                  <div className="pm-lease-create__choice">
                    <p className="pm-lease-create__label" aria-hidden="true">{t('يُدفع الإيجار', 'Rent is paid')}</p>
                    <ChoiceButtons label={t('يُدفع الإيجار', 'Rent is paid')} value={f.payment_cycle} onChange={(payment_cycle) => change({ payment_cycle })}
                      options={Object.keys(CYCLES).map((value) => ({ value, label: word(CYCLES, value, isAr) }))} />
                  </div>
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
