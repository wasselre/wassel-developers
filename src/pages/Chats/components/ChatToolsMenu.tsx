/**
 * «أدوات» — the chat header's Tools: log an interaction, book an appointment, record a visit, and «تحويل لفريق التأجير»
 * where the person may and the company rents. The first three used to be separate header pills; they are grouped so the
 * header keeps only the actions reps reach for every time.
 *
 * Design standard (P3.5, P3.6): on a computer the button opens a pop-up with the tools; inside the phone's
 * actions sheet (`inline`) the tools are listed in place, so no second pop-up opens on top of the sheet.
 * Choosing a tool closes the pop-up first, then opens that tool's own pop-up.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Wrench, NotebookPen, CalendarPlus, MapPin, KeyRound, BadgeCheck, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { routeToLeasingHint, routeToLeasingLabel } from '@/components/units/RouteToLeasing';
import { afterOverlayClose } from './afterClose';
import './chats.css';

export interface ChatToolsMenuProps {
  onLogInteraction: () => void;
  onBookAppointment: () => void;
  onRecordVisit: () => void;
  /** «تحويل لفريق التأجير» (shared unit, docs/shared-unit.md): only for a holder of the key in a company that rents. */
  onRouteToLeasing?: () => void;
  /** «الموافقة على التسويق» (docs/whatsapp/workspace.md "Consent"): only for a holder of a WhatsApp consent key. */
  onMarketingConsent?: () => void;
  /** List the tools in place (inside the phone's actions sheet) instead of a button that opens them. */
  inline?: boolean;
}

interface Item {
  key: string;
  icon: LucideIcon;
  label: string;
  hint: string;
  onSelect: () => void;
}

/** The consent tool's words, shared with the chat's actions when no client is linked. */
export const consentLabel = (language: 'ar' | 'en') => (language === 'ar' ? 'الموافقة على التسويق' : 'Marketing consent');
export const consentHint = (language: 'ar' | 'en') => (language === 'ar'
  ? 'هل وافق العميل على الرسائل التسويقية، وتسجيل موافقته'
  : 'Whether the customer agreed to marketing messages, and recording it');

export default function ChatToolsMenu({ onLogInteraction, onBookAppointment, onRecordVisit, onRouteToLeasing, onMarketingConsent, inline = false }: ChatToolsMenuProps) {
  const { t } = useTranslation();
  const language = useStandardLanguage();
  const [open, setOpen] = useState(false);

  const items: Item[] = [
    { key: 'log', icon: NotebookPen, label: t('chats.tools.log_interaction'), hint: t('chats.tools.log_interaction_hint'), onSelect: onLogInteraction },
    { key: 'appt', icon: CalendarPlus, label: t('chats.tools.book_appointment'), hint: t('chats.tools.book_appointment_hint'), onSelect: onBookAppointment },
    { key: 'visit', icon: MapPin, label: t('chats.tools.record_visit'), hint: t('chats.tools.record_visit_hint'), onSelect: onRecordVisit },
    ...(onRouteToLeasing ? [{ key: 'leasing', icon: KeyRound, label: routeToLeasingLabel(language), hint: routeToLeasingHint(language), onSelect: onRouteToLeasing }] : []),
    ...(onMarketingConsent ? [{ key: 'consent', icon: BadgeCheck, label: consentLabel(language), hint: consentHint(language), onSelect: onMarketingConsent }] : []),
  ];

  const list = (
    <ul className="chats-tools" aria-label={t('chats.tools.title')}>
      {items.map(({ key, icon: Icon, label, hint, onSelect }) => (
        <li key={key}>
          <button
            type="button"
            className="chats-tools__item"
            onClick={() => {
              if (inline) { onSelect(); return; }
              setOpen(false);
              afterOverlayClose(onSelect);
            }}
          >
            <Icon aria-hidden="true" className="chats-tools__icon" />
            <span className="chats-tools__copy">
              <span className="chats-tools__label">{label}</span>
              <span className="chats-tools__hint">{hint}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  if (inline) return list;

  return (
    <>
      <Button tone="secondary" icon={<Wrench />} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        {t('chats.tools.button')}
      </Button>
      <Overlay open={open} onClose={() => setOpen(false)} title={t('chats.tools.button')}>
        {list}
      </Overlay>
    </>
  );
}
