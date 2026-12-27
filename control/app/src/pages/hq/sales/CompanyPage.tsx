// A sales company (P13.K1): its stage, next step and contacts log (with voice notes) in the main column; its details,
// location, value, files, people, referral, stage history and the research facts in the side column.
import { useEffect, useState, type ReactNode } from 'react';
import { PageTop, type PageTag } from '@/components/ui/standard/PageTop';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { StepBar } from '@/components/ui/standard/StageBar';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { money, phone as phoneText } from '@/components/ui/standard/format';
import type { HqSource } from '../../../data/hq';
import {
  BROKERS_MANAGE, CHECKED, LEAD_SOURCES, OPEN_STAGES, SALES_MANAGE, SIZES, STAGES, daysFrom, deleteContact, deleteReferral, isLate,
  loadProspect, loadSales, saveContact, saveProspect, saveReferral, transcribeVoice, unpayReferral,
  type Checked, type CompanySize, type LeadSource, type ProspectFields, type SalesContact, type SalesDetail, type SalesOwner, type SalesReferral, type SalesStage,
} from '../../../data/sales';
import { useCan } from '../access';
import { useLoad } from '../ui';
import type { Navigate } from '../routes';
import { emailProblem, phoneProblem } from './AddRecords';
import { lastOpenedFromMap } from './salesMapPins';
import { FilesCard, LocationCard, OutcomeInLog, ValueCard, VoiceInLog, usePendingVoices } from './CompanyExtras';
import { LogContactWindow, LostWindow, NextStepWindow, PersonWindow, ReferralWindow, UnpayConfirm, referralInput } from './CompanyWindows';
import {
  Card, EditActions, sizeWords, EditingCards, Pairs, SalesState, Terms, dayWords, useEditingCards, lateBy, personLabel, linkClass, ownerName, resultTone, stageTone, statusTone, personWords, useSaveFailure, useSalesWords, stepWords, whenWords,
} from './salesUi';

type Window = { kind: 'log' } | { kind: 'step' } | { kind: 'lost' } | { kind: 'person'; person: SalesContact | null } | { kind: 'referral'; referral: SalesReferral | null };
type Loaded = { detail: SalesDetail; owners: SalesOwner[]; today: string };

const PIPELINE: SalesStage[] = OPEN_STAGES.concat('won');

export default function CompanyPage({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  const { language, w } = useSalesWords();
  const phone = useNarrowScreen();
  const canManage = useCan(SALES_MANAGE);
  // The owners' names come with the list; a company opened without it still shows, with the owner unnamed.
  const [state, reload, , refresh] = useLoad<Loaded>(async () => {
    const [detail, list] = await Promise.all([loadProspect(source, id), loadSales(source).catch(() => null)]);
    return { detail, owners: list?.owners ?? [], today: list?.today ?? new Date().toISOString().slice(0, 10) };
  }, [source, id]);
  const [open, setOpen] = useState<Window | null>(null);
  const failure = useSaveFailure();
  const { run } = useUndoableAction();
  const cards = useEditingCards();
  // Opened from the map: back to the map, where this company's pin opens again.
  const back = () => navigate(lastOpenedFromMap() === id ? { name: 'sales', view: 'map' } : { name: 'sales' });
  const ready = state.kind === 'ready' ? state.data : null;

  // Voice notes being turned into text are asked about every 15 seconds while the page is open (by those who manage,
  // who started them); the log shows the text once it is there.
  const pendingVoices = usePendingVoices(ready?.detail ?? null);
  useEffect(() => {
    if (!canManage || pendingVoices.length === 0) return undefined;
    const timer = setInterval(() => {
      Promise.all(pendingVoices.map((id) => transcribeVoice(source, id, true).catch(() => ({ status: 'pending' as const }))))
        .then((answers) => { if (answers.some((answer) => answer.status !== 'pending')) refresh(); });
    }, 15_000);
    return () => clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage, source, pendingVoices.join(',')]);

  if (!ready) {
    return (
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <PageTop title={w.title} breadcrumb={[{ label: w.title, onClick: back }]} phone={phone} />
        <SalesState state={state} onRetry={reload} loading={w.loadingCompany} failed={w.companyFailed} denied={w.noAccess} variant="record"
          missing={{ message: w.companyMissing, action: { label: w.backToList, onClick: back } }} />
      </div>
    );
  }

  const { detail, owners, today } = ready;
  const { prospect, contacts, activities, referrals, brokersVisible } = detail;
  const saved = () => { setOpen(null); refresh(); };

  // A stage change is undone by moving it back (with its reason when it was «لم تتم»).
  const moveStage = (stage: SalesStage) => {
    if (stage === 'lost') { setOpen({ kind: 'lost' }); return; }
    const before: ProspectFields = { stage: prospect.stage, lostReason: prospect.lostReason };
    failure.clear();
    run({
      action: async () => { await saveProspect(source, prospect.id, { stage }); refresh(); },
      undo: async () => { await saveProspect(source, prospect.id, before); refresh(); },
      message: w.moved(prospect.name, w.stage[stage]),
    }).catch(failure.report);
  };

  const stageItems: ActionsMenuItem[] = STAGES.filter((stage) => stage !== prospect.stage)
    .map((stage) => ({ key: stage, label: w.moveTo(w.stage[stage]), onClick: () => moveStage(stage) }));
  const menu: ActionsMenuItem[] = [
    ...(prospect.clientSlug ? [{ key: 'client', label: w.openClient, onClick: () => navigate({ name: 'client', slug: prospect.clientSlug! }) }] : []),
    ...(prospect.websiteRequestId ? [{ key: 'request', label: w.openRequest, onClick: () => navigate({ name: 'request', id: prospect.websiteRequestId! }) }] : []),
  ];
  const tags: PageTag[] = [{ key: 'stage', label: w.stage[prospect.stage], tone: stageTone(prospect.stage) }];
  const lastContact = activities[0]?.at ?? null;
  // P13.S2.2 / U6: the stage, next step and referrals already show in their cards; the boxes add only what the page does
  // not say elsewhere (how long in this stage, the last contact and how many were logged).
  const figures: KeyFigureItem[] = [
    { key: 'days', label: w.daysInStage, value: w.days(Math.max(0, daysFrom(prospect.stageChangedAt.slice(0, 10), today))), kind: 'text' },
    { key: 'last', label: w.lastContact, value: lastContact ? whenWords(lastContact, language, new Date(), true) : w.notYet, kind: 'text' },
    { key: 'count', label: w.contactsLogged, value: activities.length },
  ];

  const main = (
    <>
      <NextStepCard prospect={prospect} team={detail.team} today={today} canManage={canManage} onChange={() => setOpen({ kind: 'step' })} />
      <LogCard source={source} detail={detail} canManage={canManage} onChanged={refresh} onFailure={failure.report} />
    </>
  );
  const side = (
    <>
      <DetailsCard source={source} detail={detail} owners={owners} canManage={canManage} onSaved={refresh} onFailure={failure.report} />
      <LocationCard source={source} detail={detail} canManage={canManage} onSaved={refresh} onFailure={failure.report}
        onShowOnMap={() => navigate({ name: 'sales', view: 'map', focus: id })} />
      <ValueCard source={source} detail={detail} canManage={canManage} onSaved={refresh} onFailure={failure.report} />
      <FilesCard source={source} detail={detail} canManage={canManage} onChanged={refresh} onFailure={failure.report} />
      <PeopleCard source={source} prospectId={prospect.id} contacts={contacts} canManage={canManage} onOpen={(person) => setOpen({ kind: 'person', person })}
        onChanged={refresh} onFailure={failure.report} />
      {brokersVisible && referrals && (
        <ReferralCard source={source} prospectId={prospect.id} referrals={referrals} navigate={navigate}
          onOpen={(referral) => setOpen({ kind: 'referral', referral })} onChanged={refresh} onFailure={failure.report} />
      )}
      <HistoryCard detail={detail} />
      <ResearchCard detail={detail} />
    </>
  );

  return (
    <EditingCards.Provider value={cards.mark}>
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {/* m3: while a card is edited on a phone, its Save and Cancel hold the bottom bar instead of these. */}
      <PageTop title={prospect.name} kind={w.company} tags={tags} breadcrumb={[{ label: w.title, onClick: back }]} phone={phone}
        primary={canManage && !(phone && cards.editing) ? { label: w.logContact, onClick: () => setOpen({ kind: 'log' }) } : undefined}
        menu={menu.length && !(phone && cards.editing) ? menu : undefined} />
      {failure.banner}
      <RecordLayout
        above={<StageCard detail={detail} canManage={canManage} items={stageItems} />}
        figures={<KeyFigures label={w.figuresCompany} items={figures} />}
        main={main}
        side={side}
      />
      <LogContactWindow source={source} prospect={prospect} contacts={contacts} team={detail.team} open={open?.kind === 'log'} onClose={() => setOpen(null)} onSaved={saved} />
      <NextStepWindow source={source} prospect={prospect} team={detail.team} open={open?.kind === 'step'} onClose={() => setOpen(null)} onSaved={saved} />
      <LostWindow source={source} prospect={prospect} open={open?.kind === 'lost'} onClose={() => setOpen(null)} onSaved={saved} />
      <PersonWindow source={source} prospectId={prospect.id} person={open?.kind === 'person' ? open.person : null} open={open?.kind === 'person'}
        onClose={() => setOpen(null)} onSaved={saved} />
      {brokersVisible && (
        <ReferralWindow source={source} prospectId={prospect.id} referral={open?.kind === 'referral' ? open.referral : null}
          others={(referrals ?? []).filter((referral) => referral.status !== 'cancelled').length}
          taken={(referrals ?? []).map((referral) => referral.brokerId)} open={open?.kind === 'referral'} onClose={() => setOpen(null)} onSaved={saved} />
      )}
    </div>
    </EditingCards.Provider>
  );
}

/** The stage once: the bar (or «لم تتم» with its reason). How long it has been there is the first box, not repeated here. */
function StageCard({ detail, canManage, items }: { detail: SalesDetail; canManage: boolean; items: ActionsMenuItem[] }) {
  const { w } = useSalesWords();
  const { prospect } = detail;
  return (
    <Card title={w.stageCard} id="sales-stage"
      actions={canManage ? <ActionsMenu items={items} label={w.changeStage} /> : undefined}>
      {prospect.stage === 'lost' ? (
        // P12.2: a company that did not go ahead is not a step on the bar.
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone="quiet">{w.stage.lost}</StatusChip>
          {prospect.lostReason && <span className="text-base text-brand-shade">{w.lostBecause(w.lostReason[prospect.lostReason])}</span>}
        </div>
      ) : (
        <StepBar steps={PIPELINE.map((stage) => w.stage[stage])} current={PIPELINE.indexOf(prospect.stage)} label={w.stageCard} />
      )}
    </Card>
  );
}

function NextStepCard({ prospect, team = [], today, canManage, onChange }: { prospect: SalesDetail['prospect']; team?: SalesDetail['team']; today: string; canManage: boolean; onChange: () => void }) {
  const { language, w } = useSalesWords();
  const late = isLate(prospect, today);
  const by = team.find((person) => person.id === prospect.nextStepBy);
  return (
    <Card title={w.nextStep} id="sales-next"
      actions={canManage && prospect.nextStep ? <Button tone="secondary" onClick={onChange}>{w.changeNext}</Button> : undefined}>
      {prospect.nextStep ? (
        <div className="flex flex-col gap-1">
          <p className="text-lg font-bold leading-8 text-brand-shade"><bdi>{stepWords(prospect.nextStep, w)}</bdi></p>
          {prospect.nextStepOn && (
            <p className="flex flex-wrap items-center gap-2 text-base text-brand-earth">
              <span>{dayWords(prospect.nextStepOn, today, w, language)}</span>
              {late && <StatusChip tone="danger">{lateBy(prospect.nextStepOn, today, language)}</StatusChip>}
            </p>
          )}
          {by && <p className="m-0 text-base text-brand-earth"><bdi>{w.followedBy(personLabel(by, w.noName))}</bdi></p>}
        </div>
      ) : (
        <EmptyLine message={w.noNext} action={canManage && OPEN_STAGES.includes(prospect.stage) ? { label: w.setNext, onClick: onChange } : undefined} />
      )}
    </Card>
  );
}

function LogCard({ source, detail, canManage, onChanged, onFailure }: {
  source: HqSource; detail: SalesDetail; canManage: boolean; onChanged: () => void; onFailure: (error: unknown) => void;
}) {
  const { language, w } = useSalesWords();
  const { activities } = detail;
  return (
    <Card title={w.log} id="sales-log">
      {activities.length === 0 ? <EmptyLine message={w.logEmpty} /> : (
        <ol className="flex flex-col">
          {activities.map((activity) => (
            <li key={activity.id} className="flex flex-col gap-1 border-b border-brand-earth/10 py-3 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusChip tone="sand">{w.kind[activity.kind]}</StatusChip>
                {activity.visitResult && <StatusChip tone={resultTone(activity.visitResult)}>{w.visitResult[activity.visitResult]}</StatusChip>}
                {activity.withWhom && <span className="text-base font-bold text-brand-shade">{w.withWhom('')}<bdi>{activity.withWhom}</bdi></span>}
                <span className="text-sm text-brand-earth">{whenWords(activity.at, language)}</span>
              </div>
              <OutcomeInLog source={source} activity={activity} canManage={canManage} onChanged={onChanged} onFailure={onFailure} />
              {activity.voice && <VoiceInLog source={source} activity={activity} canManage={canManage} onChanged={onChanged} onFailure={onFailure} />}
              {!activity.voice && activity.voiceRemoved && <p className="text-sm text-brand-earth">{w.voiceRemoved}</p>}
              {activity.byName !== null && <p className="text-sm text-brand-earth">{w.by('')}<bdi>{personWords(activity.byName, w.noName)}</bdi></p>}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

type DetailsDraft = {
  name: string; ownerId: string; source: string; checked: Checked; phone: string; email: string; website: string;
  projects: string; units: string; notes: string; size: string;
};

function DetailsCard({ source, detail, owners, canManage, onSaved, onFailure }: {
  source: HqSource; detail: SalesDetail; owners: SalesOwner[]; canManage: boolean; onSaved: () => void; onFailure: (error: unknown) => void;
}) {
  const { w } = useSalesWords();
  const { prospect } = detail;
  const [draft, setDraft] = useState<DetailsDraft | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const startEdit = () => {
    setTried(false);
    setDraft({
      name: prospect.name, ownerId: prospect.ownerId ?? '', source: prospect.source ?? '', checked: prospect.checked,
      phone: prospect.phone ?? '', email: prospect.email ?? '', website: prospect.website ?? '',
      projects: prospect.projects === null ? '' : String(prospect.projects), units: prospect.units ?? '', notes: prospect.notes ?? '',
      size: prospect.size ?? '',
    });
  };
  const problems = draft ? {
    name: draft.name.trim().length < 2 ? w.writeName : undefined,
    phone: phoneProblem(draft.phone, w),
    email: emailProblem(draft.email, w),
    projects: draft.projects.trim() && !/^\d+$/.test(draft.projects.trim()) ? w.projectsWrong : undefined,
  } : {};
  const save = async () => {
    if (!draft) return;
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    const text = (value: string) => value.trim() || null;
    try {
      await saveProspect(source, prospect.id, {
        name: draft.name.trim(), ownerId: draft.ownerId || null, source: (draft.source || null) as LeadSource | null,
        checked: draft.checked, phone: text(draft.phone), email: text(draft.email), website: text(draft.website),
        projects: draft.projects.trim() ? Number(draft.projects) : null, units: text(draft.units), notes: text(draft.notes),
        // Sent only when the person changed it: from then on the size is theirs, never the file's or the estimate's.
        ...(draft.size !== (prospect.size ?? '') ? { size: (draft.size || null) as CompanySize | null } : {}),
      });
      setDraft(null);
      setDone(true);
      onSaved();
    } catch (error) {
      onFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const set = <K extends keyof DetailsDraft>(key: K, value: DetailsDraft[K]) => setDraft((current) => (current ? { ...current, [key]: value } : current));
  const website = prospect.website ? (
    <a className={linkClass} dir="ltr" href={/^https?:\/\//.test(prospect.website) ? prospect.website : `https://${prospect.website}`}
      target="_blank" rel="noreferrer">{prospect.website}</a>
  ) : null;
  return (
    <Card title={w.details} id="sales-details"
      actions={canManage && !draft ? <Button tone="secondary" onClick={startEdit} result={done ? 'saved' : undefined} onResultEnd={() => setDone(false)}>{w.edit}</Button> : undefined}>
      {draft ? (
        // F2: edited in place, saved together.
        <div className="flex flex-col gap-4">
          <TextField label={w.name} value={draft.name} onChange={(value) => set('name', value)} required error={tried ? problems.name : undefined} />
          <SelectField label={w.owner} value={draft.ownerId} onChange={(value) => set('ownerId', value)}
            options={[{ value: '', label: w.noOwner }, ...owners.map((owner) => ({ value: owner.id, label: ownerName(owners, owner.id, w.noName) ?? '—' }))]} />
          <SelectField label={w.sourceLabel} value={draft.source} onChange={(value) => set('source', value)}
            options={[{ value: '', label: w.notSet }, ...LEAD_SOURCES.map((value) => ({ value, label: w.source[value] }))]} />
          <SelectField label={w.checkedLabel} value={draft.checked} onChange={(value) => set('checked', value as Checked)}
            options={CHECKED.map((value) => ({ value, label: w.checked[value] }))} />
          <TextField label={w.phone} value={draft.phone} onChange={(value) => set('phone', value)} optional dir="ltr" inputMode="tel" error={tried ? problems.phone : undefined} />
          <TextField label={w.email} value={draft.email} onChange={(value) => set('email', value)} optional dir="ltr" inputMode="email" error={tried ? problems.email : undefined} />
          <TextField label={w.website} value={draft.website} onChange={(value) => set('website', value)} optional dir="ltr" inputMode="url" />
          <TextField label={w.projects} value={draft.projects} onChange={(value) => set('projects', value)} optional dir="ltr" inputMode="numeric" error={tried ? problems.projects : undefined} />
          <TextField label={w.units} value={draft.units} onChange={(value) => set('units', value)} optional />
          <div className="flex flex-col gap-1">
            <SelectField label={w.size} value={draft.size} onChange={(value) => set('size', value)}
              options={[{ value: '', label: w.noSize }, ...SIZES.map((value) => ({ value, label: w.sizes[value] }))]} />
            {prospect.sizeFrom === 'estimate' && draft.size === (prospect.size ?? '') && <p className="m-0 text-sm text-brand-earth">{w.sizeEstimateHint}</p>}
          </div>
          <TextField label={w.notes} value={draft.notes} onChange={(value) => set('notes', value)} optional textarea rows={3} />
          <EditActions>
            <Button tone="main" busy={busy} onClick={save}>{w.saveDetails}</Button>
            <Button tone="quiet" onClick={() => setDraft(null)} disabled={busy}>{w.cancel}</Button>
          </EditActions>
        </div>
      ) : (
        <Pairs items={[
          { label: w.owner, value: ownerName(owners, prospect.ownerId, w.noName) },
          { label: w.sourceLabel, value: prospect.source ? w.source[prospect.source] : null },
          { label: w.checkedLabel, value: w.checked[prospect.checked] },
          { label: w.phone, value: prospect.phone ? <a dir="ltr" className={linkClass} href={`tel:${prospect.phone.replace(/\s/g, '')}`}>{phoneText(prospect.phone)}</a> : null },
          { label: w.email, value: prospect.email ? <a dir="ltr" className={`break-all ${linkClass}`} href={`mailto:${prospect.email}`}>{prospect.email}</a> : null },
          { label: w.website, value: website, wide: true },
          { label: w.projects, value: prospect.projects === null ? null : <bdi>{prospect.projects}</bdi> },
          { label: w.units, value: prospect.units && <bdi>{prospect.units}</bdi> },
          { label: w.size, value: sizeWords(prospect.size ?? null, prospect.sizeFrom ?? null, w) },
          ...(prospect.notes ? [{ label: w.notes, value: <bdi className="whitespace-pre-line">{prospect.notes}</bdi>, wide: true }] : []),
        ]} />
      )}
    </Card>
  );
}

function PeopleCard({ source, prospectId, contacts, canManage, onOpen, onChanged, onFailure }: {
  source: HqSource; prospectId: string; contacts: SalesContact[]; canManage: boolean; onOpen: (person: SalesContact | null) => void;
  onChanged: () => void; onFailure: (error: unknown) => void;
}) {
  const { w } = useSalesWords();
  const { run } = useUndoableAction();
  // Deleting a person is undone by saving them again with what they had.
  const remove = (person: SalesContact) => {
    run({
      action: async () => { await deleteContact(source, person.id); onChanged(); },
      undo: async () => {
        await saveContact(source, prospectId, null, { name: person.name, role: person.role, phone: person.phone, email: person.email, main: person.main });
        onChanged();
      },
      message: w.personRemoved(person.name),
    }).catch(onFailure);
  };
  return (
    <Card title={w.people} id="sales-people" actions={canManage && contacts.length > 0 ? <Button tone="secondary" onClick={() => onOpen(null)}>{w.addPerson}</Button> : undefined}>
      {contacts.length === 0 ? <EmptyLine message={w.noPeople} action={canManage ? { label: w.addPerson, onClick: () => onOpen(null) } : undefined} /> : (
        <ul className="flex flex-col">
          {contacts.map((person) => (
            <li key={person.id} className="flex items-start justify-between gap-2 border-b border-brand-earth/10 py-3 first:pt-0 last:border-b-0 last:pb-0">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-base font-bold text-brand-shade">
                  <bdi>{person.name}</bdi>{person.main && <StatusChip tone="sand">{w.main}</StatusChip>}
                </p>
                {person.role && <p className="text-sm text-brand-earth"><bdi>{person.role}</bdi></p>}
                {person.phone && <p><a dir="ltr" className={`text-base ${linkClass}`} href={`tel:${person.phone.replace(/\s/g, '')}`}>{phoneText(person.phone)}</a></p>}
                {person.email && <p className="break-all"><a dir="ltr" className={`text-base ${linkClass}`} href={`mailto:${person.email}`}>{person.email}</a></p>}
              </div>
              {canManage && (
                <ActionsMenu compact ariaLabel={w.rowActions(person.name)} items={[
                  { key: 'edit', label: w.edit, onClick: () => onOpen(person) },
                  { key: 'remove', label: w.remove, onClick: () => remove(person) },
                ]} />
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ReferralCard({ source, prospectId, referrals, navigate, onOpen, onChanged, onFailure }: {
  source: HqSource; prospectId: string; referrals: SalesReferral[]; navigate: Navigate; onOpen: (referral: SalesReferral | null) => void;
  onChanged: () => void; onFailure: (error: unknown) => void;
}) {
  const { language, w } = useSalesWords();
  const canManage = useCan(BROKERS_MANAGE);
  const { run } = useUndoableAction();
  const [unpaying, setUnpaying] = useState<SalesReferral | null>(null);
  const remove = (referral: SalesReferral) => {
    run({
      action: async () => { await deleteReferral(source, referral.id); onChanged(); },
      undo: async () => { await saveReferral(source, prospectId, referral.brokerId, referralInput(referral)); onChanged(); },
      message: w.referralRemoved(referral.brokerName),
    }).catch(onFailure);
  };
  return (
    <Card title={w.referralCard} id="sales-referral"
      actions={canManage && referrals.length > 0 ? <Button tone="secondary" onClick={() => onOpen(null)}>{w.addReferral}</Button> : undefined}>
      {referrals.length === 0 ? <EmptyLine message={w.noReferrals} action={canManage ? { label: w.addReferral, onClick: () => onOpen(null) } : undefined} /> : (
        <ul className="flex flex-col">
          {referrals.map((referral) => (
            <li key={referral.id} className="flex items-start justify-between gap-2 border-b border-brand-earth/10 py-3 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="flex flex-wrap items-center gap-2">
                  <a className={`text-base ${linkClass}`} href={`#/sales-broker/${encodeURIComponent(referral.brokerId)}`}
                    onClick={(event) => { event.preventDefault(); navigate({ name: 'salesBroker', id: referral.brokerId }); }}><bdi>{referral.brokerName}</bdi></a>
                  <StatusChip tone={statusTone(referral.status)}>{w.status[referral.status]}</StatusChip>
                </p>
                <p className="text-base text-brand-shade"><Terms kind={referral.commissionKind} percent={referral.commissionPercent} sar={referral.commissionSar} /></p>
                <p className="text-sm text-brand-earth">
                  {w.referredOn(formatDate(referral.referredOn, new Date(), language))}
                  {referral.paidOn ? ` · ${w.paidOn(formatDate(referral.paidOn, new Date(), language))}` : ''}
                  {referral.paidSar !== null ? ` · ${w.paidAmount(money(Number(referral.paidSar), language))}` : ''}
                </p>
              </div>
              {canManage && (
                // A paid referral is final: no change or delete, only taking back a payment recorded by mistake.
                <ActionsMenu compact ariaLabel={w.rowActions(referral.brokerName)} items={referral.status === 'paid' ? [
                  { key: 'unpay', label: w.unpay, onClick: () => setUnpaying(referral) },
                ] : [
                  { key: 'change', label: w.change, onClick: () => onOpen(referral) },
                  { key: 'remove', label: w.remove, onClick: () => remove(referral) },
                ]} />
              )}
            </li>
          ))}
        </ul>
      )}
      <UnpayConfirm referral={unpaying} name={unpaying?.brokerName ?? ''} onClose={() => setUnpaying(null)}
        onConfirm={async (referral) => { await unpayReferral(source, referral.id, 'mistake'); onChanged(); }} />
    </Card>
  );
}

const HISTORY_SHOWN = 5;

/** The latest five moves, newest first; «عرض الكل» opens the rest in place (U11). */
function HistoryCard({ detail }: { detail: SalesDetail }) {
  const { language, w } = useSalesWords();
  const [all, setAll] = useState(false);
  const moves = all ? detail.history : detail.history.slice(0, HISTORY_SHOWN);
  return (
    <Card title={w.history} id="sales-history">
      <ol className="flex flex-col gap-2">
        {moves.map((move, index) => (
          <li key={`${move.at}-${index}`} className="text-base leading-7 text-brand-shade">
            <span className="font-bold">{move.from ? w.historyMove(w.stage[move.from], w.stage[move.to]) : w.historyAdded(w.stage[move.to])}</span>
            <span className="block text-sm text-brand-earth">
              {formatFull(new Date(move.at), new Date(), language)}
              {move.byName !== null && <> · <bdi>{personWords(move.byName, w.noName)}</bdi></>}
            </span>
          </li>
        ))}
      </ol>
      {detail.history.length > HISTORY_SHOWN && (
        <button type="button" className={`mt-3 text-base ${linkClass}`} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? w.showLess : w.showAll(detail.history.length)}
        </button>
      )}
    </Card>
  );
}

/** Where the company came from and what the research found: quiet facts, read only. */
function ResearchCard({ detail }: { detail: SalesDetail }) {
  const { w } = useSalesWords();
  const { prospect } = detail;
  const facts: { label: string; value: ReactNode; wide?: boolean }[] = [
    { label: w.dataSource, value: prospect.dataSource },
    { label: w.ref, value: prospect.ref ? <bdi>{prospect.ref}</bdi> : null },
    { label: w.wafi, value: prospect.wafiLicences, wide: true },
    { label: w.cr, value: prospect.crNumber ? <bdi>{prospect.crNumber}</bdi> : null },
    { label: w.sizeInFile, value: prospect.sizeClass },
    { label: w.types, value: prospect.projectTypes, wide: true },
    { label: w.otherCities, value: prospect.cities, wide: true },
    { label: w.social, value: prospect.social, wide: true },
    { label: w.about, value: prospect.about ? <span className="whitespace-pre-line">{prospect.about}</span> : null, wide: true },
  ].filter((fact) => fact.value !== null && fact.value !== undefined && fact.value !== '');
  if (facts.length === 0) return null;
  return (
    <Card title={w.researchFacts} id="sales-research">
      <div className="text-brand-earth"><Pairs items={facts} /></div>
    </Card>
  );
}
