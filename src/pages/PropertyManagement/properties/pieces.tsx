/**
 * The pieces the Properties screen (list, unit record and add forms) shares, on the design standard: loading one
 * call with only the latest answer kept, state chips, a choice that is buttons up to seven options and a search
 * picker above, the duplicate and nobody-in-charge notices, the sold unit's buyer, and the change history.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { ChoiceCards, TextField, Tick } from '@/components/ui/standard/Field';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { latinDigits, money, phone as formatPhone } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import { canReturn, openKeepingPlace } from '@/components/ui/standard/useBackWithState';
import { useCanAccessPage } from '@/hooks/usePermission';
import { STATUS_OPTIONS } from '@/lib/inventory/commercial';
import { PmApiContext, type PmApi, type Person, type PropertyMatch, type Row, type SoldBuyer, type Unit, type UnitViewers } from '@/lib/propertyManagement/api';
import { LEASE_STATE, MARKETING, MATCH_WHY, OCCUPANCY, READINESS, historyWord, pmError, storedText, word } from '@/lib/propertyManagement/labels';
import { riyadhToday, text, useIsAr, useT } from '../parts';
import { PM_SECTIONS } from '../sections';
import { isSafeReturnPath, previousPageFor, readReturnAddress } from '@/lib/navigation/returnOrigin';
import './properties.css';

/** The state words' tones, on the standard's pairs only (B1.6): red for what blocks, green for what is done. */
const STATE_TONE: Record<string, StatusTone> = {
  vacant: 'sand', occupied: 'success', unknown: 'sand', ready: 'success', inspection_required: 'sand', repair: 'danger', cleaning: 'sand', blocked: 'danger',
  published: 'success', approved: 'sand', paused: 'sand', withdrawn: 'quiet', not_authorised: 'quiet', active: 'success', pending: 'sand', draft: 'quiet', ended: 'sand', none: 'quiet',
};
export function stateTone(code: string): StatusTone {
  return STATE_TONE[code] ?? 'quiet';
}

export const DIMENSIONS = {
  occupancy: OCCUPANCY, lease_state: LEASE_STATE, readiness: READINESS, marketing: MARKETING,
} as const;
export type Dimension = keyof typeof DIMENSIONS;

/** One state as a chip, in the person's words. */
export function StateChip({ dimension, code, prefix }: { dimension: Dimension; code: string; prefix?: string }) {
  const isAr = useIsAr();
  // UI-SI-12: one line, so a longer state («يحتاج فحصاً», "Not authorised") never spills out of its 28 px chip (P11.1).
  return <span className="pm-props__nowrap"><StatusChip tone={stateTone(code)}>{prefix ? `${prefix}: ` : ''}{word(DIMENSIONS[dimension], code, isAr)}</StatusChip></span>;
}

export function StatePills({ u }: { u: Pick<Unit, 'occupancy' | 'lease_state' | 'readiness' | 'marketing'> }) {
  return <span className="pm-props__chips">
    <StateChip dimension="occupancy" code={u.occupancy} />
    <StateChip dimension="lease_state" code={u.lease_state} />
    <StateChip dimension="readiness" code={u.readiness} />
    <StateChip dimension="marketing" code={u.marketing} />
  </span>;
}

/** The developer's sales status in the person's words (the inventory's own labels). */
export function salesStatus(code: unknown, isAr: boolean): string {
  if (code === 'unknown') return '—'; // the sale status of a unit whose status the list does not know
  const o = STATUS_OPTIONS.find((x) => x.value === code);
  return o ? (isAr ? o.label_ar : o.label_en) : text(code);
}

export function personName(p: Person | null | undefined, isAr: boolean): string {
  return (isAr ? p?.name : p?.name_en ?? p?.name) ?? '';
}

export function buildingName(b: Row | null | undefined, isAr: boolean): string {
  if (!b) return '';
  return text(isAr ? b.name : b.name_en ?? b.name) || text(b.name);
}

/** A day ("2026-01-01") in the standard's words (B6.3, B6.4); anything else as it came. */
export function dayWords(value: unknown, isAr: boolean): string {
  const raw = text(value);
  if (!raw) return '—';
  try {
    return formatDate(raw.slice(0, 10), new Date(), isAr ? 'ar' : 'en');
  } catch {
    return latinDigits(raw);
  }
}

/** A moment from the database (it carries its offset) as Riyadh shows it, in the standard's words (B6.3). */
export function momentWords(value: unknown, isAr: boolean): string {
  const raw = text(value);
  const when = new Date(raw);
  if (!raw || Number.isNaN(when.getTime())) return raw || '—';
  return formatFull(when, new Date(), isAr ? 'ar' : 'en');
}

/** The first word of a refusal ("permission_required: …"). */
export function refusalCode(e: unknown): string {
  return String(e instanceof Error ? e.message : e).split(':')[0]?.trim() ?? '';
}

/** A refusal that says the save found likely duplicates the form had not shown yet (someone saved one meanwhile). */
export const isDuplicateRefusal = (e: unknown) => String(e instanceof Error ? e.message : e).startsWith('possible_duplicate');

export interface Loaded<T> {
  data: T | null;
  /** The refusal in the person's words. */
  error: string;
  /** The refusal's code, to tell no access from a failure. */
  code: string;
  loading: boolean;
  /** Raised on each failure, for the failure banner (D7). */
  attempt: number;
  /** True when the call answered. */
  reload: () => Promise<boolean>;
}

/**
 * Loads one call and reloads on demand. Only the latest call's answer is kept, so a slower answer to an older search
 * never replaces a newer one. `key` names what the call depends on.
 */
export function useLatestLoad<T>(fn: (api: PmApi) => Promise<T>, key: string, enabled = true): Loaded<T> {
  return useLoadWith(useContext(PmApiContext), fn, key, enabled);
}

/** useLatestLoad over another typed door (the buildings pages' BuildingsApiContext). */
export function useLoadWith<A, T>(api: A, fn: (api: A) => Promise<T>, key: string, enabled = true): Loaded<T> {
  const isAr = useIsAr();
  const call = useRef(fn);
  call.current = fn;
  const latest = useRef(0);
  const [state, setState] = useState<Omit<Loaded<T>, 'reload'>>({ data: null, error: '', code: '', loading: enabled, attempt: 0 });
  const reload = useCallback(async () => {
    const mine = ++latest.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await call.current(api);
      if (latest.current === mine) setState((s) => ({ ...s, data, error: '', code: '', loading: false }));
      return true;
    } catch (e) {
      if (latest.current === mine) setState((s) => ({ ...s, error: pmError(e, isAr), code: refusalCode(e), loading: false, attempt: s.attempt + 1 }));
      return false;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, isAr, key]);
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);
  return { ...state, reload };
}

/**
 * Change 4: which record pages this person may open, by the pages' own grants (PAGE_GRANTS). A name whose page the
 * person cannot open is shown as text with no link.
 */
export function useRecordAccess() {
  return {
    building: useCanAccessPage('pm_building'),
    unit: useCanAccessPage('pm_properties'),
    lease: useCanAccessPage('pm_leasing'),
    person: useCanAccessPage('pm_people'),
    repair: useCanAccessPage('pm_maintenance'),
    rent: useCanAccessPage('pm_rent'),
  };
}

/**
 * A record's name as a link to its page, or as plain text when the person cannot open it or there is no record. The
 * list the person leaves keeps its place (F5): openKeepingPlace stores it on the way out. The link carries where it
 * came from (`state.from`, the PM sessions' shared return contract), so the record's Close or Back comes back here.
 */
export function RecordLink({ href, allowed, children, className }: { href: string | null | undefined; allowed: boolean; children: ReactNode; className?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  if (!href || !allowed) return <bdi className={className}>{children}</bdi>;
  const from = location.pathname + location.search;
  return <a className={`pm-props__link${className ? ` ${className}` : ''}`} href={href}
    onClick={(event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openKeepingPlace(href, (to) => navigate(to, { state: { from } }));
    }}><bdi>{children}</bdi></a>;
}

/** Opens another record from a button, keeping this list's place and carrying `state.from` (the shared return contract). */
export function useOpenRecord(): (href: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.pathname + location.search;
  return useCallback((href: string) => openKeepingPlace(href, (to) => navigate(to, { state: { from } })), [from, navigate]);
}

/** Where a record was opened from, by the shared return contract (`state.from`, an address inside the app), or null. */
export function useCameFrom(): string | null {
  const location = useLocation();
  const from = (location.state as { from?: unknown } | null)?.from;
  // state.from from router links, or ?returnTo= from plain list links (pm-lease's lease/returnTo.ts shapes).
  return isSafeReturnPath(from) ? from : readReturnAddress(location.search, location.state);
}

/** Where a return address leads, as a noun pair, or null when it is not recognised. `inside` is true for another
 * building or unit on this Properties page, whose normal trail is already truthful. */
export function returnTarget(from: string, here = ''): { ar: string; en: string; inside: boolean } | null {
  let url: URL;
  try { url = new URL(from, 'https://app.invalid'); } catch { return null; }
  const q = url.searchParams;
  const [root, key] = url.pathname.split('/').filter(Boolean);
  // This Properties page (`root` is undefined only on the dev preview, whose router path is "/").
  if (key === 'properties' || url.pathname === here || root === undefined) {
    if (q.get('building')) return { ar: 'المبنى', en: 'the building', inside: true };
    if (q.get('unit')) return { ar: 'الوحدة', en: 'the unit', inside: true };
    if (key === 'properties') return { ar: 'الأملاك', en: 'properties', inside: false };
  }
  if (root !== 'property-management' || !key) return null;
  const has = (suffix: string) => [...q.keys()].some((k) => k.endsWith(suffix));
  if (has('-x-record')) {
    if (key === 'people') {
      const role = q.get('pm-people-x-role');
      if (role === 'tenant') return { ar: 'المستأجر', en: 'the tenant', inside: false };
      if (role === 'owner') return { ar: 'المالك', en: 'the owner', inside: false };
      return { ar: 'الشخص', en: 'the person', inside: false }; // «الملف» reads as «the file» beside Papers (UI-PB-BK-06)
    }
    if (key === 'leasing') return { ar: 'العقد', en: 'the lease', inside: false };
    if (key === 'maintenance') return { ar: 'طلب الصيانة', en: 'the maintenance request', inside: false };
    if (key === 'agreements') return { ar: 'الاتفاقية', en: 'the agreement', inside: false };
    if (key === 'finance') return { ar: 'السجل المالي', en: 'the finance record', inside: false };
  }
  if (key === 'rent' && has('-x-lease')) return { ar: 'العقد', en: 'the lease', inside: false };
  const section = PM_SECTIONS.find((x) => x.key === key);
  return section ? { ar: section.ar, en: section.en, inside: false } : null;
}

/** Words for a Back button that name the page it returns to (owner, 6 Dec): «رجوع إلى التحصيل»; plain «رجوع» when unknown. */
export function backToWords(from: string, isAr: boolean, here = ''): string {
  const target = returnTarget(from, here);
  if (!target) return isAr ? 'رجوع' : 'Back';
  return isAr ? `رجوع إلى ${target.ar}` : `Back to ${target.en}`;
}

/** The Back button's words: the page the record was opened from, or `fallback` (today's words) when there is none. */
export function useBackWords(fallback: string): string {
  const isAr = useIsAr();
  const from = useCameFrom();
  const { pathname } = useLocation();
  return from ? backToWords(from, isAr, pathname) : fallback;
}

/**
 * The trail's first crumb while a return address from outside this page is set: it names that page and goes back there,
 * so the trail never claims a path Back will not take (pm-repairs' finding, 6 Dec). Null without one, or for another
 * building or unit here (the Properties trail is then truthful).
 */
export function useReturnCrumb(onBack: () => void): { label: string; href: string; onClick: () => void } | null {
  const isAr = useIsAr();
  const from = useCameFrom();
  const { pathname } = useLocation();
  if (!from) return null;
  const target = returnTarget(from, pathname);
  if (target?.inside) return null;
  const label = target ? (isAr ? target.ar : target.en.replace(/^the /, '').replace(/^./, (c) => c.toUpperCase())) : (isAr ? 'الصفحة السابقة' : 'Previous page');
  return { label, href: from, onClick: onBack };
}

/**
 * A record page's Close or Back by the shared return contract: opened from another record, it returns there (history
 * back when that page is the entry behind this one, else straight to it); otherwise `fallback`, today's behaviour.
 */
export function useRecordBack(fallback: () => void): () => void {
  const navigate = useNavigate();
  const from = useCameFrom();
  const location = useLocation();
  const { pathname, search } = location;
  // Router state.from lives only on the entry its opener pushed, so the entry behind is the opener: history back keeps
  // that page's own return address, filters and scroll (UI-PB-BK-05). A ?returnTo= address stays in the URL, so it
  // goes back only when the trail says the entry behind is that address (lease/returnTo.ts; UI-PB-BK-01).
  const fromState = isSafeReturnPath((location.state as { from?: unknown } | null)?.from);
  return useCallback(() => {
    if (!from || from === pathname + search) { fallback(); return; }
    if (fromState ? canReturn() : previousPageFor(pathname, search) === from) navigate(-1);
    else navigate(from);
  }, [fallback, from, fromState, navigate, pathname, search]);
}

export interface PickOption { value: string; label: string; description?: string; disabled?: boolean }

/**
 * A choice: up to seven options as buttons, all visible (P4.1); more as a search picker (P4.2). The current choice is
 * always visible (P4.5). An option shown but not choosable (a manager who left) appears only among the buttons;
 * the picker names it through `valueLabel`.
 */
export function Pick({ label, options, value, onChange, recentKey, hint, disabled = false }: {
  label: string; options: PickOption[]; value: string; onChange: (value: string) => void; recentKey: string; hint?: ReactNode; disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  if (options.length <= 7) {
    return <div className="pm-props__pick">
      <span className="pm-props__pick-label">{label}</span>
      <ChoiceButtons label={label} options={options.map((o) => ({ value: o.value, label: o.label, disabled: disabled || o.disabled }))} value={value} onChange={onChange} />
      {hint && <p className="pm-props__hint">{hint}</p>}
    </div>;
  }
  const choosable: SearchOption[] = options.filter((o) => !o.disabled).map((o) => ({ value: o.value, label: o.label, description: o.description }));
  return <div className="pm-props__pick">
    <SearchPicker label={label} options={choosable} value={value} valueLabel={current?.label} onChange={(v) => onChange(v)} recentKey={recentKey} disabled={disabled} />
    {hint && <p className="pm-props__hint">{hint}</p>}
  </div>;
}

/** A card on the screen: a border, no shadow (B4.1), its title an h2 (B2.4). */
export function Card({ title, actions, children, id, tone }: { title: string; actions?: ReactNode; children: ReactNode; id?: string; tone?: 'next' }) {
  return <section className={`pm-props__card${tone === 'next' ? ' pm-props__card--next' : ''}`} aria-labelledby={id}>
    <div className="pm-props__card-head">
      <h2 id={id}>{title}</h2>
      {actions && <div className="pm-props__card-actions">{actions}</div>}
    </div>
    {children}
  </section>;
}

/** A line that warns, inside a card: the sand ground with shade text. */
export function Warn({ children, role }: { children: ReactNode; role?: 'status' | 'alert' }) {
  return <div className="pm-props__warn" role={role}>{children}</div>;
}

/** What a new building or unit may repeat, and the reason to add it anyway (kept in the history). */
export function MatchList({ matches, reason, setReason }: { matches: PropertyMatch[]; reason: string; setReason: (v: string) => void }) {
  const isAr = useIsAr();
  const t = useT();
  const name = (m: PropertyMatch) => (m.kind === 'building'
    ? [isAr ? m.name : m.name_en ?? m.name, m.number, m.district, m.city]
    : [m.label, m.unit_number ? t(`رقم ${m.unit_number}`, `No. ${m.unit_number}`) : null, isAr ? m.building?.name : m.building?.name_en ?? m.building?.name]
  ).filter(Boolean).join(' · ');
  return <Warn role="status">
    <strong className="pm-props__warn-title">{t('قد يكون هذا مسجلاً من قبل:', 'This may already be on file:')}</strong>
    <ul className="pm-props__matches">{matches.map((m, i) => <li key={m.id ?? `hidden-${i}`}>
      {m.visible ? <span className="pm-props__match-name"><Num>{name(m)}</Num></span>
        : <span>{m.kind === 'building' ? t('مبنى لا يمكنك فتحه', 'A building you cannot open') : t('وحدة لا يمكنك فتحها', 'A unit you cannot open')}</span>}
      <StatusChip tone="sand">{word(MATCH_WHY, m.why, isAr)}</StatusChip>
    </li>)}</ul>
    <TextField label={t('إن كان جديداً فعلاً، اكتب لماذا في ثلاثة أحرف على الأقل (يُحفظ في السجل)', 'If it really is new, write why in at least 3 letters (kept in the history)')}
      value={reason} maxLength={500} required onChange={setReason}
      validate={(v) => (v.trim().length >= 3 ? undefined : t('اكتب ثلاثة أحرف على الأقل، دون عدّ المسافات.', 'Write at least 3 letters; spaces do not count.'))} />
  </Warn>;
}

/** A unit nobody would be in charge of: who will see it, named before it is saved. */
export function NoManagerNotice({ viewers, confirmed, setConfirmed, units }: { viewers: UnitViewers; confirmed: boolean; setConfirmed: (v: boolean) => void;
  /** A new building's units (BuildingSetup): the wording speaks of the building and its units. */
  units?: number }) {
  const isAr = useIsAr();
  const t = useT();
  const many = units !== undefined;
  const names = viewers.people.map((p) => `${personName(p, isAr)}${p.system_owner ? t(' (مالك النظام)', ' (system owner)') : ''}`);
  return <Warn role="status">
    <strong className="pm-props__warn-title">{many ? t(`لا أحد مسؤول عن هذا المبنى ووحداته (${units}).`, `Nobody is in charge of this building and its ${units} unit(s).`) : t('لا أحد مسؤول عن هذه الوحدة.', 'Nobody is in charge of this unit.')}</strong>
    {viewers.everyone
      ? <p>{many ? t('سيراها كل من في مساحة العمل هذه، لأن دورها الافتراضي يعرض كل الوحدات.', 'Everyone in this workspace will see them: its default role shows every unit.') : t('سيراها كل من في مساحة العمل هذه، لأن دورها الافتراضي يعرض كل الوحدات.', 'Everyone in this workspace will see it: its default role shows every unit.')}</p>
      : <><p>{t('لن يراها إلا من يرى كل الوحدات:', many ? 'Only the people who see every unit will see them:' : 'Only the people who see every unit will see it:')}</p>
        <p className="pm-props__strong">{names.length ? names.join(isAr ? '، ' : ', ') : t('لا أحد', 'Nobody')}</p></>}
    {!viewers.you_see && !viewers.everyone && <p className="pm-props__strong">{t('ولن تراها أنت بعد حفظها.', many ? 'You will not see them yourself once they are saved.' : 'You will not see it yourself once it is saved.')}</p>}
    <p>{many ? t('اختر المسؤول في قسم «المبنى» أعلاه، أو احفظها هكذا.', 'Choose the manager in the Building part above, or save them as they are.')
      : t('اختر مسؤولاً أو مبنى له مسؤول، أو احفظها هكذا ثم عيّن مسؤولها من الوحدة.', 'Choose a manager or a building with one, or save it as it is and set its manager from the unit later.')}</p>
    <Tick label={many ? t('أحفظها بلا مسؤول', 'Save them with nobody in charge') : t('أحفظها بلا مسؤول', 'Save it with nobody in charge')} checked={confirmed} onChange={setConfirmed} />
  </Warn>;
}

/** What the person decides about a sold unit's buyer: who has the phone, the share, the start, and the owners before. */
export interface BuyerChoice { share: string; from: string; phoneMatch: '' | 'same' | 'different'; endCurrent: boolean }
export function buyerChoice(buyer: SoldBuyer | null | undefined): BuyerChoice {
  const owned = (buyer?.owners ?? []).length > 0;
  const free = Number(buyer?.free_share ?? 100);
  return { share: String(free > 0 ? roundShare(free) : 100), from: buyer?.from ?? riyadhToday(), phoneMatch: '', endCurrent: owned && free <= 0 };
}
/**
 * A share as typed («٣٣٫٥», «2,5», «٢،٥», «33.5») made plain for the database: Latin digits and '.' for the decimal
 * mark. A share is at most 100, so ',', '،' and '٫' are decimal marks, never thousands; only spaces and '٬' go.
 */
export function cleanShare(value: string): string {
  return latinDigits(value).replace(/[\s٬]/g, '').replace(/[,،٫]/g, '.');
}
/** Above 0, at most 100, one decimal mark and at most 4 decimals (the column is numeric(7,4)). */
export function shareIsValid(value: string): boolean {
  const cleaned = cleanShare(value);
  if (!/^\d*(\.\d{1,4})?$/.test(cleaned) || !/\d/.test(cleaned)) return false;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 && n <= 100;
}
/** A share worked out from others (100 less the owners'), rounded to the 4 decimals the database keeps. */
export function roundShare(value: number): number {
  return Math.round(value * 10000) / 10000;
}
export function buyerPayload(c: BuyerChoice): Row {
  return { share: cleanShare(c.share), effective_from: c.from, ...(c.phoneMatch ? { phone_match: c.phoneMatch } : {}), ...(c.endCurrent ? { end_current: true } : {}) };
}
/** Whether the person still has to say who has the buyer's phone. */
export function buyerMissing(buyer: SoldBuyer, c: BuyerChoice): boolean {
  return Boolean(buyer.phone_match) && !c.phoneMatch;
}

export function BuyerLine({ buyer }: { buyer: SoldBuyer }) {
  const isAr = useIsAr();
  const t = useT();
  return <p className="pm-props__buyer-line">{t('المشتري في المبيعات', 'Buyer in Sales')}: <strong><bdi>{text(buyer.client?.name)}</bdi></strong>
    {buyer.client?.phone ? <> · <bdi dir="ltr" className="pm-props__nowrap">{formatPhone(latinDigits(buyer.client.phone))}</bdi></> : null}
    {buyer.sold_on ? ` · ${t('بيعت في', 'sold on')} ${dayWords(buyer.sold_on, isAr)}` : ` · ${t('لا يذكر الحجز تاريخ البيع', 'the reservation gives no sale date')}`}
    {buyer.party ? ` · ${t('له سجل في الأشخاص', 'already in People')}` : ''}</p>;
}

export function BuyerFields({ buyer, value, onChange, showMissing }: { buyer: SoldBuyer; value: BuyerChoice; onChange: (v: BuyerChoice) => void; showMissing?: boolean }) {
  const isAr = useIsAr();
  const t = useT();
  const set = (patch: Partial<BuyerChoice>) => onChange({ ...value, ...patch });
  const match = buyer.phone_match;
  const owners = buyer.owners ?? [];
  const start = /^\d{4}-\d{2}-\d{2}$/.test(value.from) ? Date.parse(`${value.from}T00:00:00Z`) : NaN;
  const dayBefore = Number.isNaN(start) ? null : new Date(start - 86400000).toISOString().slice(0, 10);
  const matchOptions = [
    ...(match && !match.linked_elsewhere ? [{ value: 'same', label: match.name ? t(`نعم، ${text(match.name)} هو المشتري نفسه`, `Yes, ${text(match.name)} is the buyer`) : t('نعم، هو المشتري نفسه', 'Yes, that person is the buyer') }] : []),
    { value: 'different', label: t('لا، شخص آخر: سجّل المشتري بلا هذا الجوال', 'No, someone else: add the buyer without this phone') },
  ];
  return <div className="pm-props__stack">
    {match && <Warn>
      <strong className="pm-props__warn-title">{match.name ? <>{t('في الأشخاص من يحمل هذا الجوال:', 'Someone in People has this phone:')} <bdi>{text(match.name)}</bdi></>
        : t('في الأشخاص شخص يحمل هذا الجوال', 'Someone in People has this phone')}</strong>
      {match.linked_elsewhere && <p>{t('وهو مرتبط بعميل آخر في المبيعات، فسيُسجّل المشتري شخصاً مستقلاً بلا هذا الجوال.', 'They are linked to another Sales client, so the buyer is added as a separate person without this phone.')}</p>}
      {matchOptions.length >= 2
        ? <ChoiceCards label={t('من يحمل هذا الجوال؟', 'Who has this phone?')} options={matchOptions} value={value.phoneMatch} onChange={(v) => set({ phoneMatch: v as BuyerChoice['phoneMatch'] })} />
        : <Tick label={matchOptions[0]!.label} checked={value.phoneMatch === 'different'} onChange={(checked) => set({ phoneMatch: checked ? 'different' : '' })} />}
      {showMissing && !value.phoneMatch && <p className="standard-field__error" role="alert">{t('اختر من يحمل هذا الجوال قبل الإضافة.', 'Say who has this phone before adding.')}</p>}
    </Warn>}
    {owners.length > 0 && <div className="pm-props__stack">
      <p>{t('المالك في تاريخ البيع:', 'Owner on the sale date:')} {owners.map((o, i) => <span key={o.ownership_id}>{i > 0 ? (isAr ? '، ' : ', ') : ''}<bdi>{text(o.name)}</bdi> <Num>{`${String(o.share)}%`}</Num></span>)}</p>
      <Tick checked={value.endCurrent} onChange={(checked) => set({ endCurrent: checked })}
        label={dayBefore ? t(`تنتهي حصصهم في ${dayWords(dayBefore, true)}، اليوم السابق لبدء حصة المشتري`, `Their shares end on ${dayWords(dayBefore, false)}, the day before the buyer's starts`)
          : t('تنتهي حصصهم في اليوم السابق لبدء حصة المشتري', 'Their shares end the day before the buyer\'s starts')} />
    </div>}
    <div className="pm-props__row">
      <TextField label={t('حصة المشتري %', 'The buyer\'s share %')} value={value.share} inputMode="decimal" dir="ltr" required onChange={(v) => set({ share: v })}
        validate={(v) => (shareIsValid(v) ? undefined : t('اكتب حصة أكبر من صفر وحتى 100، بأربع خانات عشرية على الأكثر.', 'Write a share above 0 and up to 100, with at most 4 decimals.'))} />
      <DatePicker label={t('من تاريخ', 'From')} value={value.from} allowPast max={riyadhToday()} onChange={(v) => set({ from: v })} />
    </div>
  </div>;
}

/** The fields an edit changed (details.fields of building_updated / unit_updated), for the history. */
function changedFields(details: unknown): string[] {
  const fields = (details as Row | null)?.fields;
  return Array.isArray(fields) ? fields.map(String) : [];
}
const FIELD_WORDS: Record<string, [string, string]> = {
  name_ar: ['الاسم بالعربية', 'Name in Arabic'], name_en: ['الاسم بالإنجليزية', 'Name in English'], building_number: ['رقم المبنى', 'Building number'],
  city: ['المدينة', 'City'], district: ['الحي', 'District'], address: ['العنوان', 'Address'], manager: ['المسؤول', 'Manager'],
  common_areas: ['المناطق المشتركة', 'Shared areas'], label: ['اسم الوحدة', 'Unit name'], unit_number: ['رقم الوحدة', 'Unit number'],
  floor: ['الدور', 'Floor'], area: ['المساحة', 'Area'], bedrooms: ['الغرف', 'Bedrooms'], unit_type: ['النوع', 'Type'],
};

/** Changes whose details hold an old and a new amount ({from, to}, as asking_rent_changed logs), shown as money. */
const MONEY_CHANGES = new Set(['asking_rent_changed']);
const knownAmount = (v: unknown) => v != null && v !== '' && Number.isFinite(Number(v));
/** «من 60,000 ر.س إلى 62,000 ر.س»; an empty side reads «غير محدد» (an asking rent set for the first time, or cleared). */
export function MoneyChange({ action, details }: { action: unknown; details: unknown }) {
  const isAr = useIsAr();
  const t = useT();
  const d = details as Row | null;
  if (!MONEY_CHANGES.has(String(action)) || !d || !('from' in d || 'to' in d)) return null;
  const amount = (v: unknown) => <Num>{knownAmount(v) ? money(Number(v), isAr ? 'ar' : 'en') : t('غير محدد', 'not set')}</Num>;
  return <span className="pm-props__history-fields">{t('من', 'From')} {amount(d.from)} {t('إلى', 'to')} {amount(d.to)}</span>;
}

/** A building's or a unit's change history, newest first (app_pm_history). Also used by «الأشخاص». `version` reads it
 *  again when the record changes while it is open. */

export function HistoryList({ entity, id, version }: { entity: string; id: string; version?: number | string }) {
  const isAr = useIsAr();
  const t = useT();
  const { data, error } = useLatestLoad((a) => a.history(entity, id), `${entity}|${id}|${version ?? ''}`);
  if (error) return <p className="pm-props__error" role="alert">{error}</p>;
  if (!data) return <p className="pm-props__quiet" aria-busy="true">{t('جارٍ التحميل…', 'Loading…')}</p>;
  if (data.length === 0) return <p className="pm-props__quiet">{t('لا تغييرات مسجلة.', 'No changes recorded.')}</p>;
  // «مبنى جديد» saves the building, its units and agreement in one transaction, which also logs the plain
  // «أُضيف المبنى»; that entry folds into the setup's own (same transaction, so the same time) (RV-DC-3).
  const setUpAt = new Set(data.filter((h) => h.action === 'building_set_up').map((h) => String(h.at)));
  const shown = data.filter((h) => !(h.action === 'building_created' && setUpAt.has(String(h.at))));
  return <ol className="pm-props__history">
    {shown.map((h) => <li key={String(h.id)}>
      <Num className="pm-props__history-when">{momentWords(h.at, isAr)}</Num>
      <span><strong>{historyWord(String(h.action), isAr)}</strong> · {personName(h.actor as Person | null, isAr) || text(h.source)}
        {h.reason ? <> · <bdi>{storedText(text(h.reason), isAr)}</bdi></> : null}
        <MoneyChange action={h.action} details={h.details} />
        {changedFields(h.details).length > 0 && <span className="pm-props__history-fields">{t('ما تغيّر', 'What changed')}: {changedFields(h.details).map((f) => word(FIELD_WORDS, f, isAr)).join(isAr ? '، ' : ', ')}</span>}</span>
    </li>)}
  </ol>;
}
