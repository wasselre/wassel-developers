import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Gauge } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { loadAiNotices, markAiNoticeRead, type AiNotice } from '@/lib/aiUsage/client';
import { usePolled } from '@/lib/whatsappLine/usePolled';

const NONE: AiNotice[] = [];

/**
 * The header's AI money notices (docs/ai-billing.md): a share of the ceiling reached, AI paused
 * at the ceiling or by a feature's breaker, an invoice issued, credit added. Shown to the people
 * the alerts reach, wherever they are in the app; never sent on WhatsApp. It renders nothing
 * while they have none open, and a new one pops a toast.
 */
export default function AiBillingNotices() {
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const navigate = useNavigate();
  const [notices, refresh] = usePolled(loadAiNotices, NONE, !!currentUserId, 'ai notices');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const seen = useRef(new Set<string>());

  const titleOf = (n: AiNotice) => (isAr ? n.title_ar : n.title_en || n.title_ar);
  const bodyOf = (n: AiNotice) => (isAr ? n.body_ar : n.body_en || n.body_ar) ?? '';

  useEffect(() => {
    for (const n of notices) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      addToast(titleOf(n), 'info');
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
  const label = isAr ? 'تنبيهات الذكاء الاصطناعي' : 'AI alerts';

  const toggle = () => {
    if (open) { setOpen(false); return; }
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPos(document.documentElement.dir === 'rtl'
      ? { top: rect.bottom + 8, left: Math.max(8, rect.left) }
      : { top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
    setOpen(true);
  };
  const read = async (n: AiNotice) => {
    try {
      await markAiNoticeRead(n.id);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
    refresh();
  };
  const go = (n: AiNotice) => {
    setOpen(false);
    if (n.url) navigate(n.url);
  };

  return (
    <span className="relative">
      <button ref={btnRef} type="button" onClick={toggle} aria-label={label} title={label} className="pill relative justify-center hover:bg-white/80 transition-colors min-h-9 min-w-9">
        <Gauge size={15} className="text-amber-700" />
        <span className="absolute -top-1 -inset-e-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-600 text-white text-[11px] font-bold leading-[18px] text-center">{notices.length}</span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} role="dialog" aria-label={label} dir={isAr ? 'rtl' : 'ltr'} style={pos} className="fixed z-50 w-80 max-w-[calc(100vw-16px)] rounded-2xl bg-white shadow-xl ring-1 ring-sand/60 overflow-hidden">
          <h4 className="px-4 py-3 border-b border-sand/40 font-bold text-chocolate text-sm">{label}</h4>
          <div className="max-h-[60vh] overflow-y-auto">
            {notices.map((n) => (
              <div key={n.id} className="px-4 py-3 border-b border-sand/25 last:border-0">
                <div className="font-bold text-amber-800 text-sm">{titleOf(n)}</div>
                <p className="text-xs text-charcoal/70 mt-1 leading-relaxed">{bodyOf(n)}</p>
                <div className="flex gap-3 mt-2 text-xs">
                  {n.url && <button type="button" onClick={() => go(n)} className="text-copper font-bold underline underline-offset-2">{isAr ? 'استخدام الذكاء الاصطناعي' : 'AI use'}</button>}
                  <button type="button" onClick={() => void read(n)} className="text-charcoal/60 underline underline-offset-2">{isAr ? 'تمت القراءة' : 'Mark as read'}</button>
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
