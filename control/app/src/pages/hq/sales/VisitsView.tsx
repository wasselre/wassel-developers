// «الزيارات» (owner, 15 and 27 Dec 2026): a week of visits, a day at a time, nearest first from where the person is when
// they allow it, each with its directions, a call and «سجّل الزيارة» (a contact of kind visit that marks it done); the
// whole route in Google Maps; and what was planned in the past week and not reached. Those who see everyone's plans pick
// a person and read theirs; those who plan for others change them too. Companies are added here to the day shown, or
// from the map's card and the list (visitPlan.tsx).
import { useMemo, useRef, useState } from 'react';
import { CalendarCheck, ChevronLeft, ChevronRight, Globe, Navigation, Phone, Route } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ButtonLink } from '@/components/ui/standard/ButtonLink';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { EmptyState } from '@/components/ui/standard/States';
import { SelectField } from '@/components/ui/standard/SelectField';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useUndo } from '@/components/ui/standard/UndoProvider';
import { formatDate } from '@/components/ui/standard/dates';
import { icons } from '@/components/ui/standard/icons';
import { moneyShort, phone as phoneText } from '@/components/ui/standard/format';
import type { HqSource } from '../../../data/hq';
import {
  SALES_MANAGE, addVisits, directionsUrl, addDays, PLAN_DAYS, dropVisit, loadProspect, loadVisits, nearestFirst, nextDay, removeVisit, riyadhToday, routePoint, routeUrls, visitPoint, websiteUrl, weekStart,
  type SalesDetail, type SalesRow, type SalesVisit, type SalesVisitPlan,
} from '../../../data/sales';
import { useCan } from '../access';
import { card, useLoad } from '../ui';
import type { Navigate } from '../routes';
import { LogContactWindow, PersonWindow } from './CompanyWindows';
import { SalesState, linkClass, personLabel, planWords, resultTone, sizeWords, stageTone, stepWords, useSaveFailure, useSalesWords, whenWords } from './salesUi';
import { AddCompaniesWindow, MoveVisitWindow, useVisitMover } from './visitPlan';

const named = (ar: string | null, en: string | null, language: string) => (language === 'en' ? en || ar : ar || en) ?? '';
const nameButton = 'min-h-11 rounded px-0.5 text-start font-bold text-brand-shade hover:bg-brand-sand/60 focus-visible:outline-2 focus-visible:outline-brand-copper lg:min-h-10';

export default function VisitsView({ source, navigate, onPlanChanged, companies, today: givenToday }: {
  source: HqSource; navigate: Navigate;
  /** The list's marks follow the plan. */
  onPlanChanged?: () => void;
  /** The companies to add from; without them the day offers no adding. */
  companies?: SalesRow[];
  today?: string;
}) {
  const { language, w } = useSalesWords();
  const canLog = useCan(SALES_MANAGE);
  const narrow = useNarrowScreen();
  const today = givenToday ?? riyadhToday();
  const [day, setDay] = useState(today);
  const [person, setPerson] = useState<string | null>(null);
  const [state, reload, , refresh] = useLoad<SalesVisitPlan>(() => loadVisits(source, day, person), [source, day, person]);
  const plan = state.kind === 'ready' ? state.data : null;
  // The day switch and the person picker stay while another day or person loads, but not before the first plan or
  // without access.
  const lastPlan = useRef<SalesVisitPlan | null>(null);
  if (plan) lastPlan.current = plan;
  // Whose plan it is, for the messages and for what is added: null for the caller's own.
  const colleague = person ? lastPlan.current?.people?.find((one) => one.id === person) ?? null : null;
  const planName = planWords(day, today, w, language, colleague ? personLabel(colleague, w.noName) : undefined);
  const failure = useSaveFailure();
  const { show, announce } = useUndo();
  const [adding, setAdding] = useState(false);
  const [knowing, setKnowing] = useState<SalesVisit | null>(null);
  const [moving, setMoving] = useState<SalesVisit | null>(null);
  const { run } = useUndoableAction();
  const changed = () => { refresh(); onPlanChanged?.(); };
  const move = useVisitMover(source, today, colleague, changed, failure.report);
  const addCompanies = async (ids: string[]) => {
    const answer = await addVisits(source, day, ids, person);
    changed();
    if (answer.ids.length === 0) { announce(w.alreadyPlanned(ids.length, planName)); return; }
    show({ message: w.addedTo(answer.added, planName), undo: async () => { await Promise.all(answer.ids.map((id) => removeVisit(source, id))); changed(); } });
  };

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
    undo: async () => { await addVisits(source, visit.day, [visit.prospectId], person); changed(); },
    message: w.removedFromPlan(visit.name),
  }).catch(failure.report);

  // A company not reached: planned again for today (its old day stays as it was, dropped), or dropped.
  const leftoverToToday = (visit: SalesVisit) => {
    let added: string[] = [];
    return run({
      action: async () => {
        added = (await addVisits(source, today, [visit.prospectId], person)).ids ?? [];
        await dropVisit(source, visit.id);
        changed();
      },
      undo: async () => { await Promise.all(added.map((id) => removeVisit(source, id))); await dropVisit(source, visit.id, true); changed(); },
      message: w.movedToPlan(visit.name, planWords(today, today, w, language, colleague ? personLabel(colleague, w.noName) : undefined)),
    }).catch(failure.report);
  };
  const dropLeftover = (visit: SalesVisit) => run({
    action: async () => { await dropVisit(source, visit.id); changed(); },
    undo: async () => { await dropVisit(source, visit.id, true); changed(); },
    message: w.dropped(visit.name),
  }).catch(failure.report);

  // Past days are read; a visit missed on one is recorded or moved, never added.
  const canAdd = canPlan && Boolean(companies) && day >= today && day <= addDays(today, PLAN_DAYS);
  // On a phone it follows the caller's own list, so their first visit is not pushed down; planning for a colleague starts with it.
  const addButton = canAdd && items.length > 0 ? <Button tone="secondary" fullWidth={narrow} icon={<icons.plus />} onClick={() => setAdding(true)}>{w.addCompanies}</Button> : null;
  const people = lastPlan.current?.people ?? null;
  const showTop = lastPlan.current !== null && state.kind !== 'denied';
  const top = showTop && (
    <div className="flex flex-col gap-3">
    <WeekStrip day={day} today={today} week={(plan ?? lastPlan.current)?.week} onDay={setDay} />
    <div className="flex flex-col gap-3 empty:hidden lg:flex-row lg:flex-wrap lg:items-end">
      <div className="flex flex-wrap items-end gap-3 empty:hidden">
        {people && people.length > 1 && (
          <div className="min-w-56 shrink-0 max-lg:w-full">
            {/* The caller comes first in the list the database gives. */}
            <SelectField label={w.wholePlan} value={person ?? people[0]!.id} onChange={(value) => setPerson(value === people[0]!.id ? null : value)}
              options={people.map((one, index) => ({ value: one.id, label: index === 0 ? w.me : personLabel(one, w.noName) }))} />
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
      {(!narrow || !own) && addButton && <div className={open.length > 1 || routes.length > 0 ? '' : 'lg:ms-auto'}>{addButton}</div>}
    </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {failure.banner}
      {top}
      <SalesState state={state} onRetry={reload} loading={w.loadingVisits} failed={w.visitsFailed} denied={w.noVisitsAccess} deniedHint={w.visitsGrantedBy} />
      {plan && (
        <>
          {!own && <p className="m-0 text-base text-brand-earth" role="note">{canPlan ? w.colleaguePlan : w.readOnlyPlan}</p>}
          {locating === 'refused' && <p role="alert" className="m-0 text-base text-[#8E2F22]">{w.locateRefused}</p>}
          {locating === 'failed' && <p role="alert" className="m-0 text-base text-[#8E2F22]">{w.locateFailed}</p>}
          {items.length === 0 ? (
            <EmptyState message={!own ? w.emptyOther : day === today ? w.emptyToday : w.emptyDay}
              action={canAdd ? { label: w.addCompanies, icon: <icons.plus />, onClick: () => setAdding(true) } : undefined} />
          ) : (
            <section aria-labelledby="sales-visits-title" className="flex flex-col gap-3">
              {/* The tab already says it; the heading is for screen readers' outline only. */}
              <h2 id="sales-visits-title" className="sr-only">{planName}</h2>
              <p className="m-0 text-base font-bold text-brand-shade" role="status">
                {own ? w.progress(done.length, items.length) : w.progressOther(done.length, items.length)}{here && open.length > 1 ? ` · ${w.sortedByMe}` : ''}
              </p>
              {(routes.length > 1 || (routes.length > 0 && placeless > 0)) && (
                <p className="m-0 text-base text-brand-earth">{[routes.length > 1 ? w.routeSplit : '', placeless > 0 ? w.routeLeftOut(placeless) : ''].filter(Boolean).join(' ')}</p>
              )}
              <ol className="m-0 grid list-none gap-3 p-0 lg:grid-cols-2">
                {[...ordered, ...done].map((visit, index) => {
                  const point = visitPoint(visit);
                  const directions = directionsUrl(visit);
                  const links = [directions, visit.website].filter(Boolean).length;
                  const where = place(visit);
                  const menu: ActionsMenuItem[] = canPlan && visit.status === 'planned' ? [
                    day === today
                      ? { key: 'tomorrow', label: w.moveTomorrow, onClick: () => void move(visit, nextDay(today)) }
                      : { key: 'today', label: w.moveToday, onClick: () => void move(visit, today) },
                    { key: 'other', label: w.moveOther, onClick: () => setMoving(visit) },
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
                        <div className="flex flex-1 flex-col gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {visit.status === 'visited'
                              ? <><StatusChip tone="success"><CalendarCheck aria-hidden="true" size={14} className="me-1 inline" />{w.visitDone}</StatusChip>
                                {visit.result && <StatusChip tone={resultTone(visit.result)}>{w.visitResult[visit.result]}</StatusChip>}</>
                              : null}
                            <span className="text-base text-brand-earth"><bdi>{where || w.noPlace}</bdi>{point?.approx ? ` · ${visit.approxOf === 'district' ? w.mapApproxDistrict : w.mapApproxCity}` : ''}</span>
                          </div>
                          <VisitFacts visit={visit} onOpen={() => navigate({ name: 'salesCompany', id: visit.prospectId })}
                            onAddPerson={canLog ? () => setKnowing(visit) : undefined} />
                          {visit.status === 'visited'
                            ? (visit.outcome && <p className="m-0 whitespace-pre-line text-base text-brand-shade"><bdi>{visit.outcome}</bdi></p>)
                            : visit.nextStep && <p className="m-0 text-base text-brand-shade"><span className="font-bold">{w.colNext}: </span><bdi>{stepWords(visit.nextStep, w)}</bdi></p>}
                          {(visit.status === 'planned' || links > 0) && (
                            // «سجّل الزيارة» across the card; directions and their website side by side under it.
                            <div className="mt-auto grid grid-cols-[2fr_3fr] gap-2 lg:grid-cols-2">
                              {visit.status === 'planned' && own && canPlan && (
                                <div className="col-span-2">
                                  <Button tone="main" fullWidth busy={opening === visit.id} disabledReason={!canLog ? w.recordNeedsManage : day > today ? w.recordOnTheDay : undefined}
                                    onClick={() => void record(visit)}>{w.recordVisit}</Button>
                                </div>
                              )}
                              {directions && (
                                <ButtonLink href={directions} outside fullWidth className={links === 1 ? 'col-span-2' : undefined} icon={<Navigation />}>{w.directions}</ButtonLink>
                              )}
                              {visit.website && (
                                <ButtonLink href={websiteUrl(visit.website)} outside fullWidth className={links === 1 ? 'col-span-2' : undefined} icon={<Globe />}>{w.website}</ButtonLink>
                              )}
                            </div>
                          )}
                        </div>
                      </section>
                    </li>
                  );
                })}
              </ol>
              {narrow && own && addButton}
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
                    {canPlan && (
                      <div className="flex flex-wrap gap-2">
                        {/* Visited after all, only not recorded: record it on its own day. */}
                        {own && <Button tone="main" busy={opening === visit.id} disabledReason={canLog ? undefined : w.recordNeedsManage}
                          onClick={() => void record(visit)}>{w.recordVisit}</Button>}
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
        <LogContactWindow source={source} prospect={recording.detail.prospect} contacts={recording.detail.contacts} team={recording.detail.team} open visitId={recording.visit.id}
          onClose={() => setRecording(null)} onSaved={(message) => { setRecording(null); announce(message); changed(); }} />
      )}
      {adding && companies && (
        <AddCompaniesWindow companies={companies} planned={new Set(items.map((item) => item.prospectId))} planName={planName}
          onClose={() => setAdding(false)} onAdd={addCompanies} />
      )}
      {knowing && (
        <PersonWindow source={source} prospectId={knowing.prospectId} person={null} company={knowing.name} open onClose={() => setKnowing(null)}
          onSaved={(message) => { setKnowing(null); announce(message); changed(); }} />
      )}
      {moving && <MoveVisitWindow visit={moving} today={today} onClose={() => setMoving(null)} onMove={(to) => move(moving, to)} />}
    </div>
  );
}

/** People shown on a card; the rest are on the company's page. */
const CARD_PEOPLE = 3;

/** Who the company is, before the door: where it stands with us, how big it is, and whom to call or ask for. */
function VisitFacts({ visit, onOpen, onAddPerson }: { visit: SalesVisit; onOpen: () => void; onAddPerson?: () => void }) {
  const { language, w } = useSalesWords();
  const narrow = useNarrowScreen();
  const last = visit.lastAt ? [visit.lastResult ? w.visitResult[visit.lastResult] : visit.lastKind ? w.kind[visit.lastKind] : '',
    whenWords(visit.lastAt, language, new Date(), true)].filter(Boolean).join(' · ') : w.neverContacted;
  const value = visit.projectsValueSar == null ? '' : w.riyals(moneyShort(Number(visit.projectsValueSar), language));
  const size = visit.size || !value ? sizeWords(visit.size ?? null, visit.sizeFrom ?? null, w) : '';
  // The main person first, then those with a number, so a number never hides behind «وشخص آخر».
  const people = [...(visit.contacts ?? [])].sort((a, b) => Number(b.main) - Number(a.main) || Number(Boolean(b.phone)) - Number(Boolean(a.phone)));
  // A database without the company's own number gives the one there is.
  const number = visit.companyPhone === undefined ? visit.phone : visit.companyPhone;
  // On a phone the call is a round button and the number stands under the name, to read out or copy.
  const under = (phone: string | null) => narrow && phone && <bdi dir="ltr" className="block w-fit text-sm text-brand-earth">{phoneText(phone)}</bdi>;
  const call = (phone: string, name: string) => (
    <a href={`tel:${phone.replace(/\s/g, '')}`} dir="ltr" aria-label={w.callPerson(name, phoneText(phone))}
      className={narrow ? 'grid size-11 shrink-0 place-items-center rounded-full bg-brand-sand/60 text-brand-earth focus-visible:outline-2 focus-visible:outline-brand-copper'
        : `${linkClass} inline-flex min-h-10 shrink-0 items-center gap-2`}>
      <Phone aria-hidden="true" size={narrow ? 18 : 16} />{!narrow && phoneText(phone)}
    </a>
  );
  const row = 'flex min-h-11 items-center justify-between gap-3 lg:min-h-10';
  return (
    <div className="flex flex-col gap-2 text-base text-brand-shade">
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 [&_dd]:m-0 [&_dt]:text-brand-earth">
        <dt>{w.cardStatus}</dt>
        <dd><StatusChip tone={stageTone(visit.stage)}>{w.stage[visit.stage]}</StatusChip></dd>
        {visit.lastAt !== undefined && visit.status === 'planned' && <><dt>{w.colLast}</dt><dd>{last}</dd></>}
        {visit.size !== undefined && <><dt>{w.cardSize}</dt><dd>{value && <bdi className="font-bold">{value}</bdi>}{value && size ? ' · ' : ''}{size}</dd></>}
      </dl>
      <ul aria-label={w.cardContacts} className="m-0 flex list-none flex-col gap-1 border-t border-brand-earth/10 p-0 pt-2">
        {people.slice(0, CARD_PEOPLE).map((person) => (
          <li key={person.id} className={row}>
            <span className="min-w-0"><bdi className="font-bold">{person.name}</bdi>{person.role && <> · <bdi>{person.role}</bdi></>}{under(person.phone)}</span>
            {person.phone && call(person.phone, person.name)}
          </li>
        ))}
        {people.length > CARD_PEOPLE && (
          <li className={row}><button type="button" className={nameButton} onClick={onOpen}>{w.morePeople(people.length - CARD_PEOPLE)}</button></li>
        )}
        {visit.contacts && people.length === 0 && (
          <li className={row}><span>{w.noOneYet}</span>
            {onAddPerson && <Button tone="quiet" aria-label={w.addPersonTo(visit.name)} onClick={onAddPerson}>{w.addPerson}</Button>}</li>
        )}
        {number && <li className={row}><span>{w.companyNumber}{under(number)}</span>{call(number, visit.name)}</li>}
      </ul>
    </div>
  );
}

/** The seven days of a week, Sunday first, each with how many visits it has; the arrows step a week at a time. */
function WeekStrip({ day, today, week, onDay }: { day: string; today: string; week?: SalesVisitPlan['week']; onDay: (day: string) => void }) {
  const { language, w } = useSalesWords();
  const narrow = useNarrowScreen();
  const start = weekStart(day);
  const counts = new Map((week ?? []).map((one) => [one.day, one.planned + one.visited]));
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const last = addDays(today, PLAN_DAYS);
  const to = (weeks: number) => { const next = addDays(start, weeks * 7); onDay(next === weekStart(today) ? today : next); };
  const weekday = new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { weekday: language === 'ar' ? 'long' : 'short', timeZone: 'UTC' });
  // «أحد» for «الأحد» on a phone, where a day has a seventh of the screen.
  const dayName = (one: string) => weekday.format(new Date(`${one}T12:00:00Z`));
  return (
    <section aria-label={w.dayLabel} className="flex flex-col gap-2">
      <div className="flex min-h-11 items-center gap-2">
        <p className="m-0 text-lg font-bold text-brand-shade">{start === weekStart(today) ? w.thisWeek : w.weekOf(formatDate(start, new Date(), language))}</p>
        <div className="ms-auto flex items-center gap-2">
          {day !== today && <Button tone="quiet" onClick={() => onDay(today)}>{w.backToToday}</Button>}
          <Button tone="secondary" aria-label={w.previousWeek} icon={<ChevronLeft aria-hidden="true" className="rtl:rotate-180" />} onClick={() => to(-1)} />
          <Button tone="secondary" aria-label={w.nextWeek} icon={<ChevronRight aria-hidden="true" className="rtl:rotate-180" />}
            disabledReason={addDays(start, 7) > last ? w.weekLimit(PLAN_DAYS) : undefined} onClick={() => to(1)} />
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 lg:gap-2">
        {days.map((one) => {
          const count = counts.get(one) ?? 0;
          const chosen = one === day;
          return (
            <button key={one} type="button" aria-pressed={chosen} aria-current={one === today ? 'date' : undefined}
              aria-label={w.dayVisits(formatDate(one, new Date(), language), count)} onClick={() => onDay(one)}
              className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl border px-0.5 py-1.5 focus-visible:outline-2 focus-visible:outline-brand-copper ${
                chosen ? 'border-brand-shade bg-brand-shade text-white' : `bg-white text-brand-shade hover:bg-brand-sand/60 ${one === today ? 'border-brand-copper' : 'border-brand-sand'}`}`}>
              <span className={`max-w-full truncate text-xs lg:text-sm ${chosen ? '' : 'text-brand-earth'}`}>{narrow ? dayName(one).replace(/^ال/, '') : dayName(one)}</span>
              <span className="text-lg font-bold leading-6">{Number(one.slice(8))}</span>
              <span className={`text-xs font-bold leading-4 ${chosen ? '' : 'text-brand-copper'}`}>{count === 0 ? '\u00a0' : narrow ? `(${count})` : w.visitsCount(count)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
