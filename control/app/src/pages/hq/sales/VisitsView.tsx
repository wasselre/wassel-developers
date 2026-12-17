// «زيارات اليوم» (owner, 15 Dec 2026): the companies a person means to visit today or tomorrow, nearest first from
// where they are when they allow it, each with its directions, a call and «سجّل الزيارة» (a contact of kind visit that
// marks it done); the whole route in Google Maps; and what was planned in the past week and not reached. Those who see
// everyone's plans pick a person and read theirs. Companies are added from the map's card or the list (visitPlan.tsx).
import { useMemo, useRef, useState } from 'react';
import { CalendarCheck, Navigation, Phone, Route } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ButtonLink } from '@/components/ui/standard/ButtonLink';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { EmptyState } from '@/components/ui/standard/States';
import { SelectField } from '@/components/ui/standard/SelectField';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { formatDate } from '@/components/ui/standard/dates';
import { icons } from '@/components/ui/standard/icons';
import { phone as phoneText } from '@/components/ui/standard/format';
import type { HqSource } from '../../../data/hq';
import {
  SALES_MANAGE, addVisits, directionsUrl, dropVisit, loadProspect, loadVisits, nearestFirst, nextDay, removeVisit, routePoint, routeUrls, visitPoint,
  type SalesDetail, type SalesVisit, type SalesVisitPlan,
} from '../../../data/sales';
import { useCan } from '../access';
import { card, useLoad } from '../ui';
import type { Navigate } from '../routes';
import { LogContactWindow } from './CompanyWindows';
import { SalesState, ownerName, resultTone, stageTone, useSaveFailure, useSalesWords } from './salesUi';
import { useVisitMover } from './visitPlan';

/** Today in Riyadh, as the database counts days. */
export function riyadhToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const named = (ar: string | null, en: string | null, language: string) => (language === 'en' ? en || ar : ar || en) ?? '';
const nameButton = 'min-h-11 rounded px-0.5 text-start font-bold text-brand-shade hover:bg-brand-sand/60 focus-visible:outline-2 focus-visible:outline-brand-copper lg:min-h-10';

export default function VisitsView({ source, navigate, onPlanChanged, today: givenToday }: {
  source: HqSource; navigate: Navigate;
  /** The list's marks follow the plan. */
  onPlanChanged?: () => void;
  today?: string;
}) {
  const { language, w } = useSalesWords();
  const canLog = useCan(SALES_MANAGE);
  const narrow = useNarrowScreen();
  const today = givenToday ?? riyadhToday();
  const [which, setWhich] = useState<'today' | 'tomorrow'>('today');
  const [person, setPerson] = useState<string | null>(null);
  const day = which === 'today' ? today : nextDay(today);
  const [state, reload, , refresh] = useLoad<SalesVisitPlan>(() => loadVisits(source, day, person), [source, day, person]);
  const plan = state.kind === 'ready' ? state.data : null;
  // The day switch and the person picker stay while another day or person loads, but not before the first plan or
  // without access.
  const lastPlan = useRef<SalesVisitPlan | null>(null);
  if (plan) lastPlan.current = plan;
  const failure = useSaveFailure();
  const { run } = useUndoableAction();
  const changed = () => { refresh(); onPlanChanged?.(); };
  const move = useVisitMover(source, changed, failure.report);

  // «رتّب حسب موقعي»: where the person is, asked once; the order follows them until they go back to the plan's order.
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'refused' | 'failed'>('idle');
  const locate = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setLocating('failed'); return; }
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      (position) => { setLocating('idle'); setHere({ lat: position.coords.latitude, lng: position.coords.longitude }); },
      (error) => setLocating(error.code === 1 ? 'refused' : 'failed'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  };

  // Recording a visit opens the company's own log window, with the company read first.
  const [recording, setRecording] = useState<{ visit: SalesVisit; detail: SalesDetail } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const record = async (visit: SalesVisit) => {
    setOpening(visit.id);
    failure.clear();
    try {
      setRecording({ visit, detail: await loadProspect(source, visit.prospectId) });
    } catch (error) {
      failure.report(error);
    } finally {
      setOpening(null);
    }
  };

  const items = plan?.items ?? [];
  const open = useMemo(() => items.filter((item) => item.status === 'planned'), [items]);
  const done = useMemo(() => items.filter((item) => item.status === 'visited'), [items]);
  const ordered = useMemo(() => (here ? nearestFirst(open, here) : open), [open, here]);
  // A company known only by its city is not a stop to drive to: it stays out of the route (and last when sorting).
  const stops = ordered.map(routePoint).filter((point): point is NonNullable<typeof point> => Boolean(point));
  const routes = routeUrls(stops);
  const placeless = ordered.length - stops.length;
  const own = plan?.own ?? true;
  const canPlan = plan?.canPlan ?? false;

  const place = (visit: SalesVisit) => {
    const where = [visit.districtAr || visit.districtEn ? named(visit.districtAr, visit.districtEn, language) : '',
      visit.cityAr || visit.cityEn ? named(visit.cityAr, visit.cityEn, language) : visit.city ?? ''].filter(Boolean).join(language === 'ar' ? '، ' : ', ');
    return where;
  };

  const removeItem = (visit: SalesVisit) => run({
    action: async () => { await removeVisit(source, visit.id); changed(); },
    undo: async () => { await addVisits(source, visit.day, [visit.prospectId]); changed(); },
    message: w.removedFromPlan(visit.name),
  }).catch(failure.report);

  // A company not reached: planned again for today (its old day stays as it was, dropped), or dropped.
  const leftoverToToday = (visit: SalesVisit) => {
    let added: string[] = [];
    return run({
      action: async () => {
        added = (await addVisits(source, today, [visit.prospectId])).ids ?? [];
        await dropVisit(source, visit.id);
        changed();
      },
      undo: async () => { await Promise.all(added.map((id) => removeVisit(source, id))); await dropVisit(source, visit.id, true); changed(); },
      message: w.movedToday(visit.name),
    }).catch(failure.report);
  };
  const dropLeftover = (visit: SalesVisit) => run({
    action: async () => { await dropVisit(source, visit.id); changed(); },
    undo: async () => { await dropVisit(source, visit.id, true); changed(); },
    message: w.dropped(visit.name),
  }).catch(failure.report);

  const people = lastPlan.current?.people ?? null;
  const showTop = lastPlan.current !== null && state.kind !== 'denied';
  const top = showTop && (
    <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
      <div className="flex flex-wrap items-end gap-3">
        <div className="shrink-0">
          <ChoiceButtons label={w.dayLabel} value={which} onChange={(value) => setWhich(value === 'tomorrow' ? 'tomorrow' : 'today')}
            options={[{ value: 'today', label: w.today }, { value: 'tomorrow', label: w.tomorrow }]} />
        </div>
        {people && people.length > 1 && (
          <div className="min-w-56 shrink-0">
            {/* The caller comes first in the list the database gives. */}
            <SelectField label={w.wholePlan} value={person ?? people[0]!.id} onChange={(value) => setPerson(value === people[0]!.id ? null : value)}
              options={people.map((one, index) => ({ value: one.id, label: index === 0 ? w.me : ownerName(people, one.id, w.noName) ?? '—' }))} />
          </div>
        )}
      </div>
      {items.length > 0 && (open.length > 1 || routes.length > 0) && (
        // On a phone the two sit side by side in one compact row.
        <div className={narrow ? 'grid grid-cols-2 gap-2' : 'flex flex-wrap items-center gap-2 lg:ms-auto'}>
          {open.length > 1 && (here
            ? <Button tone="quiet" fullWidth={narrow} onClick={() => setHere(null)}>{w.planOrder}</Button>
            : <Button tone="secondary" fullWidth={narrow} icon={<Navigation aria-hidden="true" />} busy={locating === 'busy'} onClick={locate}>{locating === 'busy' ? w.locating : w.sortByMe}</Button>)}
          {routes.map((url, index) => (
            <ButtonLink key={url} href={url} outside fullWidth={narrow} icon={<Route />}>{routes.length === 1 ? w.openRoute : w.routePart(index + 1, routes.length)}</ButtonLink>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {failure.banner}
      {top}
      <SalesState state={state} onRetry={reload} loading={w.loadingVisits} failed={w.visitsFailed} denied={w.noVisitsAccess} deniedHint={w.visitsGrantedBy} />
      {plan && (
        <>
          {!own && <p className="m-0 text-base text-brand-earth" role="note">{w.readOnlyPlan}</p>}
          {locating === 'refused' && <p role="alert" className="m-0 text-base text-[#8E2F22]">{w.locateRefused}</p>}
          {locating === 'failed' && <p role="alert" className="m-0 text-base text-[#8E2F22]">{w.locateFailed}</p>}
          {items.length === 0 ? (
            <div className="flex flex-col gap-2">
              <EmptyState message={which === 'today' ? (own ? w.emptyToday : w.emptyOther) : (own ? w.emptyTomorrow : w.emptyOther)}
                action={own && canPlan ? { label: w.openMap, icon: <icons.plus />, onClick: () => navigate({ name: 'sales', view: 'map' }) } : undefined} />
              {own && canPlan && <p className="m-0 text-center text-base text-brand-earth">{w.emptyHint}</p>}
            </div>
          ) : (
            <section aria-labelledby="sales-visits-title" className="flex flex-col gap-3">
              {/* The tab already says it; the heading is for screen readers' outline only. */}
              <h2 id="sales-visits-title" className="sr-only">{w.visitsTitle(which === 'tomorrow')}</h2>
              <p className="m-0 text-base font-bold text-brand-shade" role="status">
                {own ? w.progress(done.length, items.length) : w.progressOther(done.length, items.length)}{here && open.length > 1 ? ` · ${w.sortedByMe}` : ''}
              </p>
              {(routes.length > 1 || (routes.length > 0 && placeless > 0)) && (
                <p className="m-0 text-base text-brand-earth">{[routes.length > 1 ? w.routeSplit : '', placeless > 0 ? w.routeLeftOut(placeless) : ''].filter(Boolean).join(' ')}</p>
              )}
              <ol className="m-0 grid list-none gap-3 p-0 lg:grid-cols-2">
                {[...ordered, ...done].map((visit, index) => {
                  const point = visitPoint(visit);
                  const links = [directionsUrl(visit) ? 'directions' : '', visit.phone ? 'call' : ''].filter(Boolean).length;
                  const directions = directionsUrl(visit);
                  const where = place(visit);
                  const menu: ActionsMenuItem[] = own && canPlan && visit.status === 'planned' ? [
                    which === 'today'
                      ? { key: 'tomorrow', label: w.moveTomorrow, onClick: () => void move(visit, nextDay(today), true) }
                      : { key: 'today', label: w.moveToday, onClick: () => void move(visit, today, false) },
                    { key: 'remove', label: w.removeFromPlan, onClick: () => void removeItem(visit) },
                  ] : [];
                  return (
                    <li key={visit.id}>
                      <section className={`${card} flex h-full flex-col gap-3 p-4`} aria-labelledby={`sales-visit-${visit.id}`}>
                        <div className="flex items-start justify-between gap-2">
                          <h3 id={`sales-visit-${visit.id}`} className="m-0 flex min-w-0 items-center gap-2 text-lg font-bold leading-8 text-brand-shade">
                            {visit.status === 'planned' && <span aria-hidden="true" className="inline-grid size-7 shrink-0 place-items-center rounded-full bg-brand-sand text-sm font-bold text-brand-shade">{index + 1}</span>}
                            <button type="button" className={nameButton}
                              onClick={() => navigate({ name: 'salesCompany', id: visit.prospectId })}><bdi>{visit.name}</bdi></button>
                          </h3>
                          {menu.length > 0 && <ActionsMenu items={menu} compact ariaLabel={w.visitMore(visit.name)} />}
                        </div>
                        <div className="flex flex-col gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {visit.status === 'visited'
                              ? <><StatusChip tone="success"><CalendarCheck aria-hidden="true" size={14} className="me-1 inline" />{w.visitDone}</StatusChip>
                                {visit.result && <StatusChip tone={resultTone(visit.result)}>{w.visitResult[visit.result]}</StatusChip>}</>
                              : <StatusChip tone={stageTone(visit.stage)}>{w.stage[visit.stage]}</StatusChip>}
                            <span className="text-base text-brand-earth"><bdi>{where || w.noPlace}</bdi>{point?.approx ? ` · ${visit.approxOf === 'district' ? w.mapApproxDistrict : w.mapApproxCity}` : ''}</span>
                          </div>
                          {visit.status === 'visited'
                            ? (visit.outcome && <p className="m-0 whitespace-pre-line text-base text-brand-shade"><bdi>{visit.outcome}</bdi></p>)
                            : visit.nextStep && <p className="m-0 text-base text-brand-shade"><span className="font-bold">{w.colNext}: </span><bdi>{visit.nextStep}</bdi></p>}
                          {visit.status === 'planned' && (
                            // «سجّل الزيارة» across the card; directions and the call side by side under it.
                            <div className="mt-auto grid grid-cols-2 gap-2">
                              {own && canPlan && (
                                <div className="col-span-2">
                                  <Button tone="main" fullWidth busy={opening === visit.id} disabledReason={!canLog ? w.recordNeedsManage : which === 'tomorrow' ? w.recordOnTheDay : undefined}
                                    onClick={() => void record(visit)}>{w.recordVisit}</Button>
                                </div>
                              )}
                              {directions && (
                                <ButtonLink href={directions} outside fullWidth className={links === 1 ? 'col-span-2' : undefined} icon={<Navigation />}>{w.directions}</ButtonLink>
                              )}
                              {visit.phone && (
                                <ButtonLink href={`tel:${visit.phone.replace(/\s/g, '')}`} fullWidth className={links === 1 ? 'col-span-2' : undefined}
                                  aria-label={`${w.callCompany} ${phoneText(visit.phone)}`} icon={<Phone />}>{w.callCompany}</ButtonLink>
                              )}
                            </div>
                          )}
                        </div>
                      </section>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {plan.leftover.length > 0 && (
            <section aria-labelledby="sales-leftover-title" className="flex flex-col gap-3 rounded-3xl border border-brand-sand bg-white p-4">
              <div>
                <h2 id="sales-leftover-title" className="m-0 text-lg font-bold text-brand-shade">{w.leftoverTitle} <span className="text-brand-earth">{plan.leftover.length}</span></h2>
                <p className="m-0 mt-1 text-base text-brand-earth">{own ? w.leftoverHint : w.leftoverHintOther}</p>
              </div>
              <ul className="m-0 flex list-none flex-col p-0">
                {plan.leftover.map((visit) => (
                  <li key={visit.id} className="flex flex-col gap-2 border-b border-brand-earth/10 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <button type="button" className={`${nameButton} text-base`}
                        onClick={() => navigate({ name: 'salesCompany', id: visit.prospectId })}><bdi>{visit.name}</bdi></button>
                      <p className="m-0 text-sm text-brand-earth">{w.plannedFor(formatDate(visit.day, new Date(), language))}</p>
                    </div>
                    {own && canPlan && (
                      <div className="flex flex-wrap gap-2">
                        {/* Visited after all, only not recorded: record it on its own day. */}
                        <Button tone="main" busy={opening === visit.id} disabledReason={canLog ? undefined : w.recordNeedsManage}
                          onClick={() => void record(visit)}>{w.recordVisit}</Button>
                        <Button tone="secondary" onClick={() => void leftoverToToday(visit)}>{w.moveToday}</Button>
                        <Button tone="quiet" onClick={() => void dropLeftover(visit)}>{w.dropIt}</Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {recording && (
        <LogContactWindow source={source} prospect={recording.detail.prospect} contacts={recording.detail.contacts} open visitId={recording.visit.id}
          onClose={() => setRecording(null)} onSaved={() => { setRecording(null); changed(); }} />
      )}
    </div>
  );
}
