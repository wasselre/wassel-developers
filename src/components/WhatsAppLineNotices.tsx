import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { CircleCheck, MessageCircleWarning, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { formatFull } from '@/components/ui/standard/dates';
import { Num } from '@/components/ui/standard/Num';
import { useAppStore } from '@/stores/appStore';
import { loadLineNotices, markLineNoticeRead, type LineNotice } from '@/lib/whatsappLine/client';
import { usePolled } from '@/lib/whatsappLine/usePolled';
import { markMetaNoticesRead } from '@/lib/whatsappLine/noticesRead';

/**
 * A line down, or Meta's news about a template or number (migration 20261223600000 adds the second kind;
 * 20261224500000 says which news is good: approved, usable again, quality or daily limit back up).
 */
type Notice = LineNotice & { kind?: string; good?: boolean };
const NONE: Notice[] = [];
const isDown = (n: Notice) => (n.kind ?? 'whatsapp_line_down') === 'whatsapp_line_down';
const isGood = (n: Notice) => !isDown(n) && n.good === true;

const LANGUAGES: Record<string, [string, string]> = { ar: ['العربية', 'Arabic'], en: ['الإنجليزية', 'English'], en_US: ['الإنجليزية', 'English'], en_GB: ['الإنجليزية', 'English'] };
const FSI = '\u2068';
const PDI = '\u2069';
/**
 * The server's title as a person reads it: a template's name and a phone number keep their own direction inside
 * Arabic (isolated), and a language code such as «(ar)» is said as the language (UI-8). Plain text, so a toast
 * reads the same as the list.
 */
export function readableTitle(text: string, isAr: boolean): string {
  return text
    .replace(/([«"])([^»"]+)([»"])/g, (_, open: string, name: string, close: string) => `${open}${FSI}${name}${PDI}${close}`)
    .replace(/ \(([a-z]{2,3}(?:_[A-Z]{2})?)\)/g, (_whole: string, code: string) => {
      const known = LANGUAGES[code];
      return known ? ` (${isAr ? known[0] : known[1]})` : ` (${FSI}${code}${PDI})`;
    })
    .replace(/\+\d{6,15}/g, (phone) => `${FSI}${phone}${PDI}`);
}
const POPOVER_WIDTH = 320;
const EDGE = 8;

/**
 * The header's in-app WhatsApp notifications, shown to the people chosen in Settings wherever they
 * are in the app: a dead line (closes by itself when the line is back) and Meta's news about a
 * template or number (paused, rejected, quality, daily limit; closed by marking it read). It renders
 * nothing while they have no open notice, and a new one pops a toast.
 */
export default function WhatsAppLineNotices() {
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const navigate = useNavigate();
  const [notices, refresh] = usePolled<Notice[]>(loadLineNotices, NONE, !!currentUserId, 'line notices');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const seen = useRef(new Set<string>());
  const primed = useRef(false);
  const [clearing, setClearing] = useState(false);

  // Another person signing in on this page starts from their own waiting notices, toasted no more than at a load.
  const seenFor = useRef(currentUserId);
  useEffect(() => {
    if (seenFor.current === currentUserId) return;
    seenFor.current = currentUserId;
    seen.current = new Set();
    primed.current = false;
  }, [currentUserId]);

  const titleOf = (n: Notice) => readableTitle((isAr ? n.title_ar : n.title_en || n.title_ar) ?? '', isAr);
  const bodyOf = (n: Notice) => (isAr ? n.body_ar : n.body_en || n.body_ar) ?? '';

  useEffect(() => {
    // Only a new notice speaks: a language switch must not repeat it. A line down always speaks, each on its own. Meta's
    // news already waiting when the app opens is shown by the badge, not toasted again on every load; news that comes
    // while the app is open speaks once, several at a time as one toast.
    if (notices === NONE) return;
    const fresh = notices.filter((n) => !seen.current.has(n.id));
    for (const n of fresh) seen.current.add(n.id);
    const first = !primed.current;
    primed.current = true;
    for (const n of fresh.filter(isDown)) addToast(titleOf(n), 'error');
    const fresh_ = first ? [] : fresh.filter((n) => !isDown(n));
    if (fresh_.length === 1) addToast(titleOf(fresh_[0]!), isGood(fresh_[0]!) ? 'success' : 'info');
    else if (fresh_.length > 1) addToast(isAr ? `${fresh_.length} تنبيهات جديدة في واتساب` : `${fresh_.length} new WhatsApp alerts`, fresh_.every(isGood) ? 'success' : 'info');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notices]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); } };
    headingRef.current?.focus();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (notices.length === 0) return null;
  const anyDown = notices.some(isDown);
  const allGood = notices.every(isGood);
  const label = isAr ? 'تنبيهات واتساب' : 'WhatsApp alerts';
  const linkOf = (n: Notice) => (n.url?.includes('/templates') ? (isAr ? 'افتح القوالب' : 'Open templates') : (isAr ? 'افتح الخطوط' : 'Open lines'));

  const toggle = () => {
    if (open) { setOpen(false); return; }
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Opens from the button's own side, always kept 8px inside both edges of the screen (a 390 phone included).
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - EDGE * 2);
    const wanted = document.documentElement.dir === 'rtl' ? rect.left : rect.right - width;
    setPos({ top: rect.bottom + EDGE, left: Math.min(Math.max(EDGE, wanted), window.innerWidth - width - EDGE), width });
    setOpen(true);
  };
  const read = async (n: Notice) => {
    try {
      await markLineNoticeRead(n.id);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
    refresh();
  };
  // «إخفاء الكل»: every Meta notice in one call; a line down closes itself when the line is back, so it stays.
  const readAll = async () => {
    if (clearing) return;
    setClearing(true);
    // Up to the newest notice on screen: one that came in after the list was drawn stays to be seen.
    const newest = notices.filter((x) => !isDown(x)).reduce((at, x) => (x.created_at > at ? x.created_at : at), '');
    try {
      if (newest) await markMetaNoticesRead(newest);
    } catch {
      addToast(isAr ? 'تعذّر إخفاء التنبيهات. أعد المحاولة.' : 'The alerts could not be dismissed. Try again.', 'error');
    }
    setClearing(false);
    refresh();
  };
  const news = notices.filter((n) => !isDown(n));
  const go = (n: Notice) => {
    setOpen(false);
    if (n.url) navigate(n.url);
  };

  return (
    <span className="relative">
      <button ref={btnRef} type="button" onClick={toggle} aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} className="pill relative justify-center hover:bg-white/80 transition-colors min-h-9 min-w-9">
        {anyDown ? <WifiOff size={15} aria-hidden="true" className="text-(--standard-danger)" />
          : allGood ? <CircleCheck size={15} aria-hidden="true" className="text-(--standard-success)" />
            : <MessageCircleWarning size={15} aria-hidden="true" className="text-(--standard-copper)" />}
        <span className={`absolute -top-1 -inset-e-1 min-w-[18px] h-[18px] px-1 rounded-full ${anyDown ? 'bg-(--standard-danger)' : allGood ? 'bg-(--standard-success)' : 'bg-(--standard-copper)'} text-white text-[11px] font-bold leading-[18px] text-center`} aria-hidden="true">{notices.length}</span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} role="dialog" aria-label={label} dir={isAr ? 'rtl' : 'ltr'} style={{ top: pos.top, left: pos.left, width: pos.width }} className="fixed z-50 rounded-2xl bg-white shadow-xl ring-1 ring-sand/60 overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-sand/40">
            <h4 ref={headingRef} tabIndex={-1} className="font-bold text-chocolate text-sm outline-none">{label}</h4>
            {news.length > 1 && (
              <Button tone="quiet" busy={clearing} onClick={() => void readAll()}>{anyDown ? (isAr ? 'إخفاء تنبيهات ميتا' : 'Dismiss Meta alerts') : (isAr ? 'إخفاء الكل' : 'Dismiss all')}</Button>
            )}
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {notices.map((n) => (
              <div key={n.id} className="px-4 py-3 border-b border-sand/25 last:border-0" data-notice-tone={isDown(n) ? 'down' : isGood(n) ? 'good' : 'attention'}>
                <div className={`flex items-start gap-2 font-bold text-sm ${isDown(n) ? 'text-(--standard-danger)' : 'text-chocolate'}`}>
                  {isDown(n) ? <WifiOff size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                    : isGood(n) ? <CircleCheck size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-(--standard-success)" />
                      : <MessageCircleWarning size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-(--standard-copper)" />}
                  <span className="min-w-0">{titleOf(n)}</span>
                </div>
                <p className="text-xs text-charcoal/70 mt-1 leading-relaxed">{bodyOf(n)}</p>
                {n.created_at && <p className="text-xs text-charcoal/60 mt-1"><Num>{formatFull(new Date(n.created_at), new Date(), isAr ? 'ar' : 'en')}</Num></p>}
                <div className="flex flex-wrap gap-2 mt-2">
                  {n.url && <Button tone="secondary" onClick={() => go(n)}>{linkOf(n)}</Button>}
                  <Button tone="quiet" onClick={() => void read(n)}>{isAr ? 'إخفاء التنبيه' : 'Dismiss'}</Button>
                </div>
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </span>
  );
}
