// A broker: the companies they referred with each commission's status and «سجّل الدفع» for the due ones, and their
// contact and terms edited in place.
import { useState } from 'react';
import { PageTop, type PageTag } from '@/components/ui/standard/PageTop';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Button } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { formatDate } from '@/components/ui/standard/dates';
import { money, phone as phoneText } from '@/components/ui/standard/format';
import type { HqSource } from '../../../data/hq';
import { BROKERS_MANAGE, BROKERS_VIEW, loadBrokers, saveBroker, saveReferral, unpayReferral, type SalesBroker, type SalesReferral } from '../../../data/sales';
import { useCan } from '../access';
import { useLoad, type LoadState } from '../ui';
import type { Navigate } from '../routes';
import { BrokerFields, brokerInput, brokerProblems, draftOf, type BrokerDraft } from './AddRecords';
import { PaymentWindow, UnpayConfirm, referralInput } from './CompanyWindows';
import { Card, Pairs, SalesState, Terms, linkClass, stageTone, statusTone, useSaveFailure, useSalesWords } from './salesUi';
import { NoAccessState } from '@/components/ui/standard/States';

export default function BrokerPage({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  const { language, w } = useSalesWords();
  const phone = useNarrowScreen();
  const seeBrokers = useCan(BROKERS_VIEW);
  const canManage = useCan(BROKERS_MANAGE);
  const [loaded, reload, , refresh] = useLoad(() => loadBrokers(source), [source]);
  const [paying, setPaying] = useState<SalesReferral | null>(null);
  const [unpaying, setUnpaying] = useState<SalesReferral | null>(null);
  const failure = useSaveFailure();
  const { run } = useUndoableAction();
  const back = () => navigate({ name: 'sales', view: 'brokers' });
  const broker = loaded.kind === 'ready' ? loaded.data.items.find((item) => item.id === id) ?? null : null;
  // A broker that is not in the list is gone: the same «لم تعد موجودة» state as a missing record.
  const state: LoadState<SalesBroker> = loaded.kind === 'ready' ? (broker ? { kind: 'ready', data: broker } : { kind: 'missing' }) : loaded;

  if (!seeBrokers) {
    return (
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <PageTop title={w.brokers} breadcrumb={[{ label: w.title, onClick: () => navigate({ name: 'sales' }) }]} phone={phone} />
        <NoAccessState message={w.noBrokersAccess} grantedBy={w.grantedBy} />
      </div>
    );
  }
  if (state.kind !== 'ready') {
    return (
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <PageTop title={w.brokers} breadcrumb={[{ label: w.brokers, onClick: back }]} phone={phone} />
        <SalesState state={state} onRetry={reload} loading={w.loadingCompany} failed={w.brokerFailed} denied={w.noBrokersAccess} variant="record"
          missing={{ message: w.brokerMissing, action: { label: w.backToBrokers, onClick: back } }} />
      </div>
    );
  }
  const data = state.data;

  // Stopping a broker keeps their referrals; only a new referral no longer offers them. Undone by switching back.
  const setActive = (active: boolean) => {
    failure.clear();
    run({
      action: async () => { await saveBroker(source, data.id, brokerInput(draftOf(data), active)); refresh(); },
      undo: async () => { await saveBroker(source, data.id, brokerInput(draftOf(data), !active)); refresh(); },
      message: active ? w.activated(data.name) : w.deactivated(data.name),
    }).catch(failure.report);
  };
  // «تسجيل الدفع»: the referral is saved whole with its day and amount paid. A paid referral is final, so the undo takes
  // the payment back through its own call, recorded as an undo.
  const pay = async (referral: SalesReferral, paidOn: string, paidSar: number) => {
    await run({
      action: async () => {
        await saveReferral(source, referral.prospectId, referral.brokerId, { ...referralInput(referral), status: 'paid', paidOn, paidSar });
        setPaying(null);
        refresh();
      },
      undo: async () => { await unpayReferral(source, referral.id, 'undo'); refresh(); },
      message: w.paymentRecorded(referral.prospectName ?? data.name),
    });
  };

  const tags: PageTag[] = data.active ? [] : [{ key: 'inactive', label: w.inactive, tone: 'quiet' }];
  const figures: KeyFigureItem[] = [
    { key: 'referred', label: w.referredCompanies, value: data.referred },
    { key: 'won', label: w.signed, value: data.won },
    { key: 'due', label: w.colDue, value: data.due,
      hint: w.dueHint(Number(data.dueFixedSar) > 0 ? money(Number(data.dueFixedSar), language) : '', data.duePercent) || undefined },
    { key: 'paid', label: w.colPaid, value: money(Number(data.paidSar), language), kind: 'figure' },
  ];
  const main = (
    <Card title={w.referredCompanies} id="broker-referrals">
      {data.referrals.length === 0 ? <EmptyLine message={w.noReferred} /> : (
        <ul className="flex flex-col">
          {data.referrals.map((referral) => (
            <li key={referral.id} className="flex flex-wrap items-start justify-between gap-2 border-b border-brand-earth/10 py-3 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="flex flex-wrap items-center gap-2">
                  <a className={`text-base ${linkClass}`} href={`#/sales/${encodeURIComponent(referral.prospectId)}`}
                    onClick={(event) => { event.preventDefault(); navigate({ name: 'salesCompany', id: referral.prospectId }); }}><bdi>{referral.prospectName}</bdi></a>
                  {referral.prospectStage && <StatusChip tone={stageTone(referral.prospectStage)}>{w.stage[referral.prospectStage]}</StatusChip>}
                </p>
                <p className="flex flex-wrap items-center gap-2 text-base text-brand-shade">
                  <StatusChip tone={statusTone(referral.status)}>{w.status[referral.status]}</StatusChip>
                  <span><Terms kind={referral.commissionKind} percent={referral.commissionPercent} sar={referral.commissionSar} /></span>
                </p>
                <p className="text-sm text-brand-earth">
                  {w.referredOn(formatDate(referral.referredOn, new Date(), language))}
                  {referral.paidOn ? ` · ${w.paidOn(formatDate(referral.paidOn, new Date(), language))}` : ''}
                  {referral.paidSar !== null ? ` · ${w.paidAmount(money(Number(referral.paidSar), language))}` : ''}
                </p>
              </div>
              {canManage && referral.status === 'due' && <Button tone="secondary" onClick={() => { failure.clear(); setPaying(referral); }}>{w.recordPayment}</Button>}
              {canManage && referral.status === 'paid' && <Button tone="quiet" onClick={() => { failure.clear(); setUnpaying(referral); }}>{w.unpay}</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      <PageTop title={data.name} kind={w.broker} tags={tags} breadcrumb={[{ label: w.brokers, onClick: back }]} phone={phone}
        menu={canManage ? [data.active
          ? { key: 'stop', label: w.deactivate, onClick: () => setActive(false) }
          : { key: 'start', label: w.activate, onClick: () => setActive(true) }] : undefined} />
      {failure.banner}
      <RecordLayout figures={<KeyFigures label={w.brokerFigures} items={figures} />} main={main}
        side={<TermsCard source={source} broker={data} canManage={canManage} onSaved={refresh} onFailure={failure.report} />} />
      <PaymentWindow referral={paying} name={paying?.prospectName ?? data.name} open={paying !== null} onClose={() => setPaying(null)} onPaid={pay} />
      <UnpayConfirm referral={unpaying} name={unpaying?.prospectName ?? data.name} onClose={() => setUnpaying(null)}
        onConfirm={async (referral) => { await unpayReferral(source, referral.id, 'mistake'); refresh(); }} />
    </div>
  );
}

function TermsCard({ source, broker, canManage, onSaved, onFailure }: {
  source: HqSource; broker: SalesBroker; canManage: boolean; onSaved: () => void; onFailure: (error: unknown) => void;
}) {
  const { language, w } = useSalesWords();
  const [draft, setDraft] = useState<BrokerDraft | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const save = async () => {
    if (!draft) return;
    setTried(true);
    if (Object.values(brokerProblems(draft, w)).some(Boolean)) return;
    setBusy(true);
    try {
      await saveBroker(source, broker.id, brokerInput(draft, broker.active));
      setDraft(null);
      setDone(true);
      onSaved();
    } catch (error) {
      onFailure(error);
    } finally {
      setBusy(false);
    }
  };
  void language;
  return (
    <Card title={w.termsCard} id="broker-terms"
      actions={canManage && !draft ? (
        <Button tone="secondary" onClick={() => { setTried(false); setDraft(draftOf(broker)); }} result={done ? 'saved' : undefined} onResultEnd={() => setDone(false)}>{w.edit}</Button>
      ) : undefined}>
      {draft ? (
        <div className="flex flex-col gap-4">
          <BrokerFields draft={draft} onChange={setDraft} tried={tried} w={w} />
          <div className="flex flex-wrap gap-2">
            <Button tone="main" busy={busy} onClick={save}>{w.saveBroker}</Button>
            <Button tone="quiet" onClick={() => setDraft(null)} disabled={busy}>{w.cancel}</Button>
          </div>
        </div>
      ) : (
        <Pairs items={[
          { label: w.colTerms, value: <Terms kind={broker.commissionKind} percent={broker.commissionPercent} sar={broker.commissionSar} />, wide: true },
          { label: w.kindLabel, value: broker.kind === 'company' ? w.companyKind : w.person },
          { label: w.phone, value: broker.phone ? <a dir="ltr" className={linkClass} href={`tel:${broker.phone.replace(/\s/g, '')}`}>{phoneText(broker.phone)}</a> : null },
          { label: w.email, value: broker.email ? <a dir="ltr" className={`break-all ${linkClass}`} href={`mailto:${broker.email}`}>{broker.email}</a> : null, wide: true },
          ...(broker.note ? [{ label: w.note, value: <span className="whitespace-pre-line">{broker.note}</span>, wide: true }] : []),
        ]} />
      )}
    </Card>
  );
}
