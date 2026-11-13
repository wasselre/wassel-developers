import { useState } from 'react';
import { CalendarPlus, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useAnyDialogOpen } from '../standard';
import '../followups.css';

/**
 * Appointments and visits: a labelled secondary button in the page, under the task's title, that opens a short sheet
 * (P3.5) with the two actions. It used to float in the corner as «+», where it covered «محادثة الواتساب» (DB-UI-7, P5.4,
 * A4). It keeps the `fu-corner` hook, so it still steps aside while another pop-up is open.
 */
export default function BookingQuickActions({ isAr, onBookAppointment, onRecordVisit }: {
  isAr: boolean; onBookAppointment: () => void; onRecordVisit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const L = (ar: string, en: string) => isAr ? ar : en;
  // UI-FU-1: hidden while another pop-up is open (its own sheet does not count).
  const otherDialog = useAnyDialogOpen() && !open;
  /** Closes the sheet first, so a form never opens on top of it (P3.6). */
  const act = (action: () => void) => { setOpen(false); action(); };
  return (
    <>
      {!otherDialog && <div className="fu-corner fu-corner--inline">
        <Button
          tone="secondary"
          icon={<CalendarPlus aria-hidden="true" />}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          {L('المواعيد والزيارات', 'Appointments & visits')}
        </Button>
      </div>}
      <Overlay open={open} onClose={() => setOpen(false)} title={L('المواعيد والزيارات', 'Appointments & visits')}>
        <div className="fu-sheet-actions">
          <Button tone="secondary" fullWidth icon={<CalendarPlus aria-hidden="true" />} onClick={() => act(onBookAppointment)}>{L('حجز موعد', 'Book an appointment')}</Button>
          <Button tone="secondary" fullWidth icon={<MapPin aria-hidden="true" />} onClick={() => act(onRecordVisit)}>{L('تسجيل زيارة', 'Record a visit')}</Button>
        </div>
      </Overlay>
    </>
  );
}
