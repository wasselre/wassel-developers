import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, WifiOff } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { loadLineNotices, markLineNoticeRead, type LineNotice } from '@/lib/whatsappLine/client';
import { usePolled } from '@/lib/whatsappLine/usePolled';

/** A line down, or Meta's news about a template or number (migration 20261223600000 adds the second kind). */
type Notice = LineNotice & { kind?: string };
const NONE: Notice[] = [];
const isDown = (n: Notice) => (n.kind ?? 'whatsapp_line_down') === 'whatsapp_line_down';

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
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const seen = useRef(new Set<string>());

  const titleOf = (n: Notice) => (isAr ? n.title_ar : n.title_en || n.title_ar);
  const bodyOf = (n: Notice) => (isAr ? n.body_ar : n.body_en || n.body_ar) ?? '';

  useEffect(() => {
    for (const n of notices) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      addToast(titleOf(n), isDown(n) ? 'error' : 'info');
    }
    // Only a new notice speaks: a language switch must not repeat it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notices]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (notices.length === 0) return null;
  const anyDown = notices.some(isDown);
  const label = isAr ? 'تنبيهات واتساب' : 'WhatsApp alerts';
  const linkOf = (n: Notice) => (n.url?.includes('/templates') ? (isAr ? 'القوالب' : 'Templates') : (isAr ? 'الخطوط' : 'Lines'));

  const toggle = () => {
    if (open) { setOpen(false); return; }
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPos(document.documentElement.dir === 'rtl'
      ? { top: rect.bottom + 8, left: Math.max(8, rect.left) }
      : { top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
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
      <button ref={btnRef} type="button" onClick={toggle} aria-label={label} title={label} className="pill relative justify-center hover:bg-white/80 transition-colors min-h-9 min-w-9">
        {anyDown ? <WifiOff size={15} className="text-red-700" /> : <Bell size={15} className="text-copper" />}
        <span className={`absolute -top-1 -inset-e-1 min-w-[18px] h-[18px] px-1 rounded-full ${anyDown ? 'bg-red-700' : 'bg-copper'} text-white text-[11px] font-bold leading-[18px] text-center`}>{notices.length}</span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} role="dialog" aria-label={label} dir={isAr ? 'rtl' : 'ltr'} style={pos} className="fixed z-50 w-80 max-w-[calc(100vw-16px)] rounded-2xl bg-white shadow-xl ring-1 ring-sand/60 overflow-hidden">
          <h4 className="px-4 py-3 border-b border-sand/40 font-bold text-chocolate text-sm">{label}</h4>
          <div className="max-h-[60vh] overflow-y-auto">
            {notices.map((n) => (
              <div key={n.id} className="px-4 py-3 border-b border-sand/25 last:border-0">
                <div className={`font-bold text-sm ${isDown(n) ? 'text-red-800' : 'text-chocolate'}`}>{titleOf(n)}</div>
                <p className="text-xs text-charcoal/70 mt-1 leading-relaxed">{bodyOf(n)}</p>
                <div className="flex gap-3 mt-2 text-xs">
                  {n.url && <button type="button" onClick={() => go(n)} className="text-copper font-bold standard-link">{linkOf(n)}</button>}
                  <button type="button" onClick={() => void read(n)} className="text-charcoal/60 standard-link">{isAr ? 'تمت القراءة' : 'Mark as read'}</button>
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
