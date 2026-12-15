import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { MessageCircleWarning, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { useAppStore } from '@/stores/appStore';
import { loadLineNotices, markLineNoticeRead, type LineNotice } from '@/lib/whatsappLine/client';
import { usePolled } from '@/lib/whatsappLine/usePolled';

/** A line down, or Meta's news about a template or number (migration 20261223600000 adds the second kind). */
type Notice = LineNotice & { kind?: string };
const NONE: Notice[] = [];
const isDown = (n: Notice) => (n.kind ?? 'whatsapp_line_down') === 'whatsapp_line_down';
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

  const titleOf = (n: Notice) => (isAr ? n.title_ar : n.title_en || n.title_ar);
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
    const news = first ? [] : fresh.filter((n) => !isDown(n));
    if (news.length === 1) addToast(titleOf(news[0]!), 'info');
    else if (news.length > 1) addToast(isAr ? `${news.length} تنبيهات جديدة في واتساب` : `${news.length} new WhatsApp alerts`, 'info');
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
  const go = (n: Notice) => {
    setOpen(false);
    if (n.url) navigate(n.url);
  };

  return (
    <span className="relative">
      <button ref={btnRef} type="button" onClick={toggle} aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} className="pill relative justify-center hover:bg-white/80 transition-colors min-h-9 min-w-9">
        {anyDown ? <WifiOff size={15} aria-hidden="true" className="text-red-700" /> : <MessageCircleWarning size={15} aria-hidden="true" className="text-copper" />}
        <span className={`absolute -top-1 -inset-e-1 min-w-[18px] h-[18px] px-1 rounded-full ${anyDown ? 'bg-red-700' : 'bg-copper'} text-white text-[11px] font-bold leading-[18px] text-center`} aria-hidden="true">{notices.length}</span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} role="dialog" aria-label={label} dir={isAr ? 'rtl' : 'ltr'} style={{ top: pos.top, left: pos.left, width: pos.width }} className="fixed z-50 rounded-2xl bg-white shadow-xl ring-1 ring-sand/60 overflow-hidden">
          <h4 ref={headingRef} tabIndex={-1} className="px-4 py-3 border-b border-sand/40 font-bold text-chocolate text-sm outline-none">{label}</h4>
          <div className="max-h-[60vh] overflow-y-auto">
            {notices.map((n) => (
              <div key={n.id} className="px-4 py-3 border-b border-sand/25 last:border-0">
                <div className={`font-bold text-sm ${isDown(n) ? 'text-red-800' : 'text-chocolate'}`}>{titleOf(n)}</div>
                <p className="text-xs text-charcoal/70 mt-1 leading-relaxed">{bodyOf(n)}</p>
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
