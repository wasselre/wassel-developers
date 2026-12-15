// «زيارات اليوم» (owner, 15 Dec 2026): the companies a person means to visit today or tomorrow, nearest first from
// where they are when they allow it, each with its directions, a call and «سجّل الزيارة» (a contact of kind visit that
// marks it done); the whole route in Google Maps; and what was planned in the past week and not reached. Those who see
// everyone's plans pick a person and read theirs. Companies are added from the map's card or the list (visitPlan.tsx).
import { useMemo, useState, type ReactNode } from 'react';
import { CalendarCheck, Navigation, Phone, Route } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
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
  SALES_MANAGE, addVisits, directionsUrl, dropVisit, loadProspect, loadVisits, nearestFirst, nextDay, removeVisit, routeUrls, visitPoint,
  type SalesDetail, type SalesVisit, type SalesVisitPlan,
} from '../../../data/sales';
import { useCan } from '../access';
import { card, useLoad } from '../ui';
import type { Navigate } from '../routes';
import { LogContactWindow } from './CompanyWindows';
import { SalesState, ownerName, stageTone, useSaveFailure, useSalesWords } from './salesUi';
import { useVisitMover } from './visitPlan';

/** Today in Riyadh, as the database counts days. */
export function riyadhToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const named = (ar: string | null, en: string | null, language: string) => (language === 'en' ? en || ar : ar || en) ?? '';
const buttonLink = 'standard-button standard-button--secondary no-underline';
/** A link drawn as the standard secondary button: the same content and icon spans `Button` uses. */
function LinkContent({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <span className="standard-button__content"><span className="standard-button__icon" aria-hidden="true">{icon}</span><span>{children}</span></span>;
}

export default function VisitsView({ source, navigate, onPlanChanged, today: givenToday }: {
  source: HqSource; navigate: Navigate;
  /** The list's marks follow the plan. */
  onPlanChanged?: () => void;
  today?: string;
}) {
  const { language, w } = useSalesWords();
  const canLog = useCan(SALES_MANAGE);
  const today = givenToday ?? riyadhToday();
  const [which, setWhich] = useState<'today' | 'tomorrow'>('today');
  const [person, setPerson] = useState<string | null>(null);
  const day = which === 'today' ? today : nextDay(today);
  const [state, reload, , refresh] = useLoad<SalesVisitPlan>(() => loadVisits(source, day, person), [source, day, person]);
  const plan = state.kind === 'ready' ? state.data : null;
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
  const stops = ordered.map(visitPoint).filter((point): point is NonNullable<typeof point> => Boolean(point));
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

  const people = plan?.people ?? null;
  const top = (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div className="flex flex-wrap items-end gap-3">
        <ChoiceButtons label={w.dayLabel} value={which} onChange={(value) => setWhich(value === 'tomorrow' ? 'tomorrow' : 'today')}
          options={[{ value: 'today', label: w.today }, { value: 'tomorrow', label: w.tomorrow }]} />
        {people && people.length > 1 && (
          <div className="min-w-56">
            {/* The caller comes first in the list the database gives. */}
            <SelectField label={w.wholePlan} value={person ?? people[0]!.id} onChange={(value) => setPerson(value === people[0]!.id ? null : value)}
              options={people.map((one, index) => ({ value: one.id, label: index === 0 ? w.me : ownerName(people, one.id, w.noName) ?? '—' }))} />
          </div>
        )}
      </div>
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {open.length > 1 && (here
            ? <Button tone="quiet" onClick={() => setHere(null)}>{w.planOrder}</Button>
            : <Button tone="secondary" icon={<Navigation aria-hidden="true" />} busy={locating === 'busy'} onClick={locate}>{locating === 'busy' ? w.locating : w.sortByMe}</Button>)}
          {routes.map((url, index) => (
            <a key={url} className={buttonLink} href={url} target="_blank" rel="noreferrer">
              <LinkContent icon={<Route />}>{routes.length === 1 ? w.openRoute : w.routePart(index + 1, routes.length)}</LinkContent>
            </a>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {failure.banner}
      {top}
      <SalesState state={state} onRetry={reload} loading={w.loadingVisits} failed={w.visitsFailed} denied={w.noVisitsAccess} />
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
              <h2 id="sales-visits-title" className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-lg font-bold text-brand-shade">
                <span>{which === 'today' ? w.visits : w.inTomorrow}</span>
                <span className="text-base font-normal text-brand-earth" role="status">
                  {w.progress(done.length, items.length)}{here && open.length > 1 ? ` · ${w.sortedByMe}` : ''}
                </span>
              </h2>
              {(routes.length > 1 || (routes.length > 0 && placeless > 0)) && (
                <p className="m-0 text-base text-brand-earth">{[routes.length > 1 ? w.routeSplit : '', placeless > 0 ? w.routeLeftOut(placeless) : ''].filter(Boolean).join(' ')}</p>
              )}
              <ol className="m-0 grid list-none gap-3 p-0 lg:grid-cols-2">
                {[...ordered, ...done].map((visit, index) => {
                  const point = visitPoint(visit);
                  const directions = directionsUrl(visit);
                  const where = place(visit);
                  const menu: ActionsMenuItem[] = own && canPlan && visit.status === 'planned' ? [
                    which === 'today'
                      ? { key: 'tomorrow', label: w.moveTomorrow, onClick: () => void move({ id: visit.id, day: visit.day, name: visit.name }, nextDay(today), true) }
                      : { key: 'today', label: w.moveToday, onClick: () => void move({ id: visit.id, day: visit.day, name: visit.name }, today, false) },
                    { key: 'remove', label: w.removeFromPlan, onClick: () => void removeItem(visit) },
                  ] : [];
                  return (
                    <li key={visit.id}>
                      <section className={`${card} flex h-full flex-col gap-3 p-4`} aria-labelledby={`sales-visit-${visit.id}`}>
                        <div className="flex items-start justify-between gap-2">
                          <h3 id={`sales-visit-${visit.id}`} className="m-0 flex min-w-0 items-center gap-2 text-lg font-bold leading-8 text-brand-shade">
                            {visit.status === 'planned' && <span aria-hidden="true" className="inline-grid size-7 shrink-0 place-items-center rounded-full bg-brand-sand text-sm font-bold text-brand-shade">{index + 1}</span>}
                            <button type="button" className="min-h-10 rounded px-0.5 text-start font-bold text-brand-shade hover:bg-brand-sand/60 focus-visible:outline-2 focus-visible:outline-brand-copper"
                              onClick={() => navigate({ name: 'salesCompany', id: visit.prospectId })}><bdi>{visit.name}</bdi></button>
                          </h3>
                          {menu.length > 0 && <ActionsMenu items={menu} compact ariaLabel={w.visitMore(visit.name)} />}
                        </div>
                        <div className="flex flex-col gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {visit.status === 'visited'
                              ? <StatusChip tone="success"><CalendarCheck aria-hidden="true" size={14} className="me-1 inline" />{w.visitDone}</StatusChip>
                              : <StatusChip tone={stageTone(visit.stage)}>{w.stage[visit.stage]}</StatusChip>}
                            <span className="text-base text-brand-earth"><bdi>{where || w.noPlace}</bdi>{point?.approx ? ` · ${visit.approxOf === 'district' ? w.mapApproxDistrict : w.mapApproxCity}` : ''}</span>
                          </div>
                          {visit.status === 'visited'
                            ? (visit.outcome && <p className="m-0 whitespace-pre-line text-base text-brand-shade"><bdi>{visit.outcome}</bdi></p>)
                            : visit.nextStep && <p className="m-0 text-base text-brand-shade"><span className="font-bold">{w.colNext}: </span><bdi>{visit.nextStep}</bdi></p>}
                          {visit.status === 'planned' && (
                            <div className="flex flex-wrap items-center gap-2">
                              {own && canLog && <Button tone="main" busy={opening === visit.id} onClick={() => void record(visit)}>{w.recordVisit}</Button>}
                              {directions && (
                                <a className={buttonLink} href={directions} target="_blank" rel="noreferrer">
                                  <LinkContent icon={<Navigation />}>{point?.approx ? w.directionsApprox : w.directions}</LinkContent>
                                </a>
                              )}
                              {visit.phone && (
                                <a className={buttonLink} href={`tel:${visit.phone.replace(/\s/g, '')}`} aria-label={`${w.callCompany} ${phoneText(visit.phone)}`}>
                                  <LinkContent icon={<Phone />}>{w.callCompany}</LinkContent>
                                </a>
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
                <p className="m-0 mt-1 text-base text-brand-earth">{w.leftoverHint}</p>
              </div>
              <ul className="m-0 flex list-none flex-col p-0">
                {plan.leftover.map((visit) => (
                  <li key={visit.id} className="flex flex-col gap-2 border-b border-brand-earth/10 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <button type="button" className="rounded px-0.5 text-start text-base font-bold text-brand-shade hover:bg-brand-sand/60 focus-visible:outline-2 focus-visible:outline-brand-copper"
                        onClick={() => navigate({ name: 'salesCompany', id: visit.prospectId })}><bdi>{visit.name}</bdi></button>
                      <p className="m-0 text-sm text-brand-earth">{w.plannedFor(formatDate(visit.day, new Date(), language))}</p>
                    </div>
                    {own && canPlan && (
                      <div className="flex flex-wrap gap-2">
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
