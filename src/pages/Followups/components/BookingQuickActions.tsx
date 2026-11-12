import { useRef, useState } from 'react';
import { CalendarPlus, MapPin, Plus } from 'lucide-react';
import { useFloatingSlot } from '@/lib/floatingStack';
import { Button } from '@/components/ui/standard/Button';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useAnyDialogOpen } from '../standard';
import '../followups.css';

/**
 * Persistent appointment/visit shortcut: a corner button that opens a short sheet (P3.5) with the two actions. The
 * jobs circle and call alerts stack above it (floating slot «fab»).
 */
export default function BookingQuickActions({ isAr, onBookAppointment, onRecordVisit }: {
  isAr: boolean; onBookAppointment: () => void; onRecordVisit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const L = (ar: string, en: string) => isAr ? ar : en;
  // UI-FU-1: hidden while another pop-up is open (its own sheet does not count), so no action floats over a dialog.
  const otherDialog = useAnyDialogOpen() && !open;
  // 3.5rem button + gap.
  useFloatingSlot('fab', '4.5rem');
  /** Closes the sheet first, so a form never opens on top of it (P3.6). */
  const act = (action: () => void) => { setOpen(false); action(); };
  return (
    <>
      {!otherDialog && <button
        ref={trigger}
        type="button"
        className="fu-corner float-corner-fab"
        aria-label={L('المواعيد والزيارات', 'Appointments & visits')}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={L('حجز موعد أو تسجيل زيارة', 'Book an appointment or record a visit')}
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden="true" />
      </button>}
      <Overlay open={open} onClose={() => setOpen(false)} title={L('المواعيد والزيارات', 'Appointments & visits')}>
        <div className="fu-sheet-actions">
          <Button tone="secondary" fullWidth icon={<CalendarPlus aria-hidden="true" />} onClick={() => act(onBookAppointment)}>{L('حجز موعد', 'Book an appointment')}</Button>
          <Button tone="secondary" fullWidth icon={<MapPin aria-hidden="true" />} onClick={() => act(onRecordVisit)}>{L('تسجيل زيارة', 'Record a visit')}</Button>
        </div>
      </Overlay>
    </>
  );
}
