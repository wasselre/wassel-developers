import { MessageCircle, Phone } from 'lucide-react';
import MaqsamCallButton from '@/components/MaqsamCallButton';
import { telUrl } from '@/lib/phone';
import { Button } from '@/components/ui/standard/Button';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { FuCard } from '../standard';

interface PrimaryActionProps {
  phones: string[];
  clientId: string | null;
  /** Opens the client's WhatsApp conversation in the app. */
  onWhatsApp: () => void;
  /** The follow-up: tapping Call is logged on it before the phone app opens. */
  taskId?: string | null;
}

/** The phone call link drawn as the standard's secondary button (P1.1); it stays a real tel: link. */
const CALL_CLASS = 'standard-button standard-button--secondary fu-call-link';

/**
 * Outreach on every task: Call opens the device's phone app (the tap is logged on the task first) and WhatsApp opens
 * the client's conversation in the app. The copy-number, open-appointment and in-app dialer branches were never shown
 * (the workspace always used the native call) and are removed (BW-4); «عرض العميل» is in the task's header.
 */
export default function PrimaryAction({ phones, clientId, onWhatsApp, taskId = null }: PrimaryActionProps) {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const phone = phones[0] ?? '';
  const callHref = telUrl(phone);
  const noContact = isAr ? 'لا يوجد رقم جوال لهذا العميل.' : 'This client has no mobile number.';

  return (
    <FuCard title={isAr ? 'ابدأ بالتواصل' : 'Start outreach'} actions={phone ? <span className="fu-text fu-strong"><Num>{formatPhone(phone)}</Num></span> : undefined}>
      <div className="fu-row" data-outreach>
        {callHref
          ? <MaqsamCallButton phone={phone} isAr={isAr} className={CALL_CLASS} taskId={taskId} />
          : <Button tone="secondary" icon={<Phone aria-hidden="true" />} disabledReason={noContact}>{isAr ? 'اتصال' : 'Call'}</Button>}
        <Button tone="secondary" icon={<MessageCircle aria-hidden="true" />} onClick={onWhatsApp} disabledReason={!clientId && !phone ? noContact : undefined}>
          {isAr ? 'واتساب' : 'WhatsApp'}
        </Button>
      </div>
      <p className="fu-hint">
        {isAr ? 'يفتح زر الاتصال تطبيق الهاتف على جهازك، ويفتح زر واتساب محادثة العميل هنا.' : 'Call opens the phone app on your device; WhatsApp opens the client’s conversation here.'}
      </p>
    </FuCard>
  );
}
