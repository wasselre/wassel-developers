import { useEffect, useId, useRef, useState } from 'react';
import { CalendarPlus, MapPin, Plus, X } from 'lucide-react';

/** Persistent appointment/visit shortcut, including above the catalogue sheet. */
export default function BookingQuickActions({ isAr, onBookAppointment, onRecordVisit }: {
  isAr: boolean; onBookAppointment: () => void; onRecordVisit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const L = (ar: string, en: string) => isAr ? ar : en;
  useEffect(() => {
    if (!open) return;
    firstAction.current?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [open]);
  const act = (action: () => void) => { setOpen(false); action(); };
  return <div ref={root} className="fixed bottom-6 inset-e-5 z-55">
    {open && <div id={panelId} role="region" aria-label={L('المواعيد والزيارات', 'Appointments & visits')} className="absolute bottom-full inset-e-0 mb-3 w-64 max-w-[calc(100vw-2.5rem)] rounded-2xl border border-sand bg-white p-2 shadow-xl">
      <button ref={firstAction} type="button" onClick={() => act(onBookAppointment)} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start text-sm font-semibold text-copper hover:bg-copper/5 focus-visible:outline-2 focus-visible:outline-copper"><CalendarPlus size={19}/>{L('حجز موعد', 'Book an appointment')}</button>
      <button type="button" onClick={() => act(onRecordVisit)} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start text-sm font-semibold text-copper hover:bg-copper/5 focus-visible:outline-2 focus-visible:outline-copper"><MapPin size={19}/>{L('تسجيل زيارة', 'Record a visit')}</button>
    </div>}
    <button ref={trigger} type="button" aria-label={L('المواعيد والزيارات', 'Appointments & visits')} aria-expanded={open} aria-controls={open ? panelId : undefined} title={L('حجز موعد أو تسجيل زيارة', 'Book an appointment or record a visit')} onClick={() => setOpen(value => !value)} className="flex h-14 w-14 items-center justify-center rounded-full bg-copper text-white shadow-xl ring-4 ring-white transition hover:bg-terracotta focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-copper">
      {open ? <X size={24}/> : <Plus size={26}/>}
    </button>
  </div>;
}
