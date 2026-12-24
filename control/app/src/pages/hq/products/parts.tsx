// Shared pieces of the products area: the five states, links between things, text that folds, goal rows and pop-ups.
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState, FailedState, LoadingShapes, NoAccessState, type LoadingVariant } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import type { HqSource } from '../../../data/hq';
import { pr, type Goal, type Health, type LiveState, type Me, type Step, type Talk, type TeamPerson } from '../../../data/products';
import { useHqText } from '../../../hqI18n';
import { useLoad, type LoadState } from '../ui';
import { HqLink, parseRoute, type HqRoute, type Navigate } from '../routes';
import { inline, refsIn, type Inline, type RefKind } from './markdown';
import { fullName, healthWords, lateWords, nameOf, planName, refusalText, stepWords, type T } from './words';
import './products.css';

export { Card, Pairs, whenWords } from '../sales/salesUi';

export function useWords(): { t: T; language: 'ar' | 'en' } {
  const { language } = useHqText();
  const t = useCallback<T>((ar, en) => (language === 'ar' ? ar : en), [language]);
  return { t, language };
}

export type Area = { source: HqSource; navigate: Navigate; me: Me; people: TeamPerson[]; reloadTurn: () => void };
const AreaContext = createContext<Area | null>(null);
export const AreaProvider = AreaContext.Provider;
export function useArea(): Area {
  const area = useContext(AreaContext);
  if (!area) throw new Error('Products area missing');
  return area;
}
export const useMay = () => { const { me } = useArea(); return (key: string) => me.keys.includes(key); };

/** Loading, failed, no access and gone: what every page shows before its content. */
export function PageState<D>({ state, onRetry, variant = 'record', missing, back }: { state: LoadState<D>; onRetry: () => void; variant?: LoadingVariant; missing?: string; back?: () => void }) {
  const { t } = useWords();
  if (state.kind === 'loading') return <LoadingShapes variant={variant} label={t('جارٍ التحميل', 'Loading')} />;
  if (state.kind === 'denied' || state.kind === 'secondFactor') return <NoAccessState message={t('ليست لديك صلاحية لفتح هذه الصفحة', 'You do not have access to this page')} grantedBy={t('من يدير مستخدمي المقر', 'Whoever manages HQ’s users')} />;
  if (state.kind === 'missing') return <EmptyState message={missing ?? t('لم نجد هذه الصفحة، ربما حُذفت', 'This page was not found; it may have been deleted')} action={back ? { label: t('رجوع', 'Back'), onClick: back } : undefined} />;
  if (state.kind === 'error') return <FailedState message={t('تعذر تحميل الصفحة', 'The page could not be loaded')} onRetry={onRetry} />;
  return null;
}

/** One place for a refused action: what went wrong, near the top, until closed. */
export function useFail() {
  const { t, language } = useWords();
  const [message, setMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const report = useCallback((error: unknown) => { setMessage(refusalText(error, t, language)); setAttempt((n) => n + 1); }, [t, language]);
  const clear = useCallback(() => setMessage(null), []);
  return { report, clear, message, banner: message ? <FailureBanner message={message} attempt={attempt} onClose={clear} /> : null };
}

/** Runs one action at a time and keeps its button busy. */
export function useBusy(report: (error: unknown) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  const run = async (key: string, work: () => Promise<unknown>): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true; setBusy(key);
    try { await work(); return true; } catch (error) { report(error); return false; } finally { lock.current = false; setBusy(null); }
  };
  return { busy, run };
}

/** What someone is typing survives closing the window, a reload and a lost connection; it goes once it is sent. */
export function useKept<V>(key: string, initial: V): [V, (next: V | ((value: V) => V)) => void, () => void] {
  const { me } = useArea();
  const name = `wassel-hq:pr:${me.id}:${key}`;
  const read = (): V => { try { const raw = window.localStorage.getItem(name); return raw ? { ...initial, ...(JSON.parse(raw) as V) } : initial; } catch { return initial; } };
  const [held, setHeld] = useState(() => ({ name, value: read() }));
  if (held.name !== name) setHeld({ name, value: read() });
  const set = useCallback((next: V | ((value: V) => V)) => setHeld((current) => {
    const value = typeof next === 'function' ? (next as (v: V) => V)(current.value) : next;
    try { window.localStorage.setItem(name, JSON.stringify(value)); } catch { /* private mode: this visit only */ }
    return { name, value };
  }), [name]);
  const clear = useCallback(() => {
    try { window.localStorage.removeItem(name); } catch { /* nothing kept */ }
    setHeld({ name, value: initial });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
  return [held.value, set, clear];
}

// Links between things ---------------------------------------------------------------------------------------------

export const refRoute = (kind: RefKind, id: string, part = ''): HqRoute | null =>
  (kind === 'goal' ? { name: 'goal', id } : kind === 'product' ? { name: 'product', id } : kind === 'doc' ? { name: 'doc', id, section: part || undefined } : kind === 'discussion' ? { name: 'discussion', id } : null);

const LiveContext = createContext<LiveState>({});
/** Reads, once per page, where the things linked in these texts stand now. */
export function LiveLinks({ texts, children }: { texts: readonly string[]; children: ReactNode }) {
  const { source } = useArea();
  const links = useMemo(() => refsIn(texts), [texts]);
  const key = links.map((l) => l.id).sort().join();
  const [live, setLive] = useState<LiveState>({});
  useEffect(() => {
    if (!key) return undefined;
    let current = true;
    pr<LiveState>(source, 'live', { items: links.slice(0, 200) }).then((next) => { if (current) setLive(next); }).catch(() => { /* the link still opens */ });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key]);
  return <LiveContext.Provider value={live}>{children}</LiveContext.Provider>;
}

function Ref({ item }: { item: Extract<Inline, { t: 'ref' }> }) {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const live = useContext(LiveContext);
  const to = refRoute(item.kind, item.id, item.part);
  if (!to) return <strong className="pr-ref"><bdi>{item.text}</bdi></strong>;
  const now = live[item.id];
  const gone = item.id in live && now === null;
  const name = now?.nameAr && now.nameEn ? nameOf({ nameAr: now.nameAr, nameEn: now.nameEn }, language) : now?.title ?? item.text;
  const words = gone ? t('حُذف', 'deleted') : now?.step ? t(...(now.health === 'paused' || now.health === 'dropped' ? healthWords[now.health] : stepWords[now.step])) : now?.closed ? t('أُغلق', 'closed') : '';
  if (gone) return <span className="pr-ref"><bdi>{item.text}</bdi> <small>({words})</small></span>;
  return (
    <HqLink to={to} navigate={navigate} className="pr-ref">
      <bdi>{name}{item.part ? ` › ${item.part}` : ''}</bdi>{words && <small> ({words})</small>}
    </HqLink>
  );
}

export function InlineText({ text }: { text: string }) { return <>{inline(text).map((item, index) => <Piece key={index} item={item} />)}</>; }
function Piece({ item }: { item: Inline }): ReactNode {
  switch (item.t) {
    case 'text': return item.text;
    case 'bold': return <strong>{item.kids.map((kid, i) => <Piece key={i} item={kid} />)}</strong>;
    case 'italic': return <em>{item.kids.map((kid, i) => <Piece key={i} item={kid} />)}</em>;
    case 'strike': return <s>{item.kids.map((kid, i) => <Piece key={i} item={kid} />)}</s>;
    case 'code': return <code className="pr-inline">{item.text}</code>;
    case 'link': return <a className="pr-ref" href={item.href} target="_blank" rel="noreferrer noopener" dir="auto">{item.text}</a>;
    default: return <Ref item={item} />;
  }
}

// Folding ----------------------------------------------------------------------------------------------------------

/** WhatsApp's way with long text: its start, then «عرض المزيد» opens it in place. */
export function Fold({ children, lines = 9, open: given, surface }: { children: ReactNode; lines?: number; open?: boolean; surface?: string }) {
  const { t } = useWords();
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const limit = lines * 28;
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    const measure = () => setLong(node.scrollHeight > limit + 56);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [limit]);
  const shut = long && !open && !given;
  return (
    <div>
      <div ref={box} className={`pr-fold ${shut ? 'pr-fold--shut' : ''}`} style={{ maxHeight: shut ? limit : undefined, ['--pr-surface' as string]: surface }}>{children}</div>
      {long && !given && <Button tone="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('عرض أقل', 'Show less') : t('عرض المزيد', 'Show more')}</Button>}
    </div>
  );
}

// Goals and rows ---------------------------------------------------------------------------------------------------

export const stepTone = (step: Step): StatusTone => (step === 'live' ? 'success' : step === 'wanted' ? 'quiet' : 'sand');
export function HealthChip({ health, late, daysLeft }: { health: Health; late?: boolean; daysLeft?: number | null }) {
  const { t, language } = useWords();
  if (health === 'stuck' || health === 'at_risk') return <StatusChip tone="danger">{t(...healthWords[health])}</StatusChip>;
  if (health === 'paused' || health === 'dropped') return <StatusChip>{t(...healthWords[health])}</StatusChip>;
  if (late) return <StatusChip tone="danger">{lateWords(daysLeft, language)}</StatusChip>;
  return null;
}

/** A row that opens something: its main words, a quiet line under them, and what stands at its end. */
export function Row({ to, onClick, title, note, end, children, line = false }: { to?: HqRoute | string; onClick?: () => void; title: ReactNode; note?: ReactNode; end?: ReactNode; children?: ReactNode; line?: boolean }) {
  const { navigate } = useArea();
  const { language } = useWords();
  const Arrow = language === 'ar' ? ChevronLeft : ChevronRight;
  const body = (
    <>
      <span className={`flex min-w-0 flex-1 ${line ? 'flex-wrap items-baseline gap-x-3' : 'flex-col'}`}>
        <span className="break-words text-base font-bold leading-7 text-brand-shade">{title}</span>
        {note && <span className="break-words text-sm leading-6 text-brand-earth">{note}</span>}
        {children}
      </span>
      {end && <span className="pr-row__end">{end}</span>}
      {(to || onClick) && <Arrow aria-hidden="true" size={18} className="flex-none text-brand-earth" />}
    </>
  );
  if (to) return <HqLink to={typeof to === 'string' ? parseRoute(to) : to} navigate={navigate} className="pr-row">{body}</HqLink>;
  return onClick ? <button type="button" className="pr-row" onClick={onClick}>{body}</button> : <div className="pr-row">{body}</div>;
}

/** `line`: one line in a product's list, where a missing responsible person is not repeated on every row. */
export function GoalRow({ goal, showProduct = false, line = false }: { goal: Goal; showProduct?: boolean; line?: boolean }) {
  const { t, language } = useWords();
  const facts = [
    showProduct && fullName(goal.product, language),
    goal.owner?.name ?? (!line && t('بلا مسؤول', 'No one responsible')),
    goal.checks.total > 0 && (goal.step === 'on_test' || goal.step === 'live') && t(`يعمل ${goal.checks.works} من ${goal.checks.total}`, `${goal.checks.works} of ${goal.checks.total} work`),
    goal.step === 'building' && goal.tasks.total > 0 && t(`أُنجز ${goal.tasks.done} من ${goal.tasks.total}`, `${goal.tasks.done} of ${goal.tasks.total} done`),
    goal.waits[0] && <>{t('ينتظر', 'Waits on')} <bdi>{waitName(goal.waits[0], language)}</bdi></>,
  ].filter(Boolean);
  return (
    <Row line={line} to={{ name: 'goal', id: goal.id }} title={<bdi>{goal.title}</bdi>} note={facts.length > 0 && facts.map((fact, i) => <span key={i}>{i > 0 && ' · '}{typeof fact === 'string' ? <bdi>{fact}</bdi> : fact}</span>)}
      end={<><HealthChip health={goal.health} late={goal.late} daysLeft={goal.daysLeft} /><StatusChip tone={stepTone(goal.step)}>{t(...stepWords[goal.step])}</StatusChip></>} />
  );
}

export const waitName = (w: { onTitle: string | null; onProduct: Goal['product']; outside: string }, language: 'ar' | 'en') => w.onTitle ?? (w.onProduct ? fullName(w.onProduct, language) : w.outside);

/** Where a discussion belongs, each thing by its name: product, subproduct, goal, and the plan with whose plan it is. */
export function TalkPlace({ talk, links = false }: { talk: Pick<Talk, 'goalId' | 'goalTitle' | 'product' | 'plan'>; links?: boolean }) {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const { product, plan } = talk;
  const top = product?.parentId ? { id: product.parentId, name: (language === 'ar' ? product.parentAr : product.parentEn) ?? '' } : product ? { id: product.id, name: nameOf(product, language) } : null;
  const list: { key: string; label: string; name: string; to?: HqRoute }[] = [
    top ? { key: 'product', label: t('المنتج', 'Product'), name: top.name, to: { name: 'product', id: top.id } } : { key: 'product', label: t('المنتج', 'Product'), name: t('لم يُحدد', 'Not set') },
    ...(product?.parentId ? [{ key: 'sub', label: t('المنتج الفرعي', 'Subproduct'), name: nameOf(product, language), to: { name: 'product', id: product.id } as HqRoute }] : []),
    ...(talk.goalId ? [{ key: 'goal', label: t('الهدف', 'Goal'), name: talk.goalTitle ?? '', to: { name: 'goal', id: talk.goalId } as HqRoute }] : []),
    plan ? { key: 'plan', label: t('الخطة', 'Plan'), name: planName(plan, t, language), to: { name: 'doc', id: plan.id } } : { key: 'plan', label: t('الخطة', 'Plan'), name: t('غير مرتبط بخطة', 'Not linked to a plan') },
  ];
  return (
    <span className="pr-place">
      {list.map((item) => <span key={item.key} className="pr-place__item">{item.label}: {links && item.to ? <HqLink to={item.to} navigate={navigate} className="pr-place__link"><bdi>{item.name}</bdi></HqLink> : <bdi className={item.to ? 'font-bold' : undefined}>{item.name}</bdi>}</span>)}
    </span>
  );
}

export function Rows({ label, children }: { label: string; children: ReactNode }) {
  return <ul aria-label={label} className="pr-rows -mx-3 flex flex-col">{children}</ul>;
}

export function FormError({ text }: { text: string | null | undefined }) {
  const id = useId();
  return text ? <p id={id} role="alert" className="m-0 text-base leading-7" style={{ color: '#8E2F22' }}>{text}</p> : null;
}

export const CHANGED = 'wassel-hq:products-changed';
export function useOne<D>(op: string, args: Record<string, unknown>) {
  const { source } = useArea();
  const load = useLoad(() => pr<D>(source, op, args), [source, op, JSON.stringify(args)]);
  // Something saved from "+" shows on the page under it at once.
  const refresh = load[3];
  useEffect(() => { window.addEventListener(CHANGED, refresh); return () => window.removeEventListener(CHANGED, refresh); }, [refresh]);
  return load;
}
