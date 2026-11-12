import { useState } from 'react';
import { Copy, Check, MessageCircle, User, Calendar, Phone } from 'lucide-react';
import MaqsamCallButton from '@/components/MaqsamCallButton';
import { maqsamEnabled } from '@/lib/maqsam/client';
import { useNavigate } from 'react-router-dom';
import type { PrimaryChannel } from '@/lib/salesProcess';
import { telUrl } from '@/lib/phone';
import { Button } from '@/components/ui/standard/Button';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { FuCard } from '../standard';

interface PrimaryActionProps {
  channel: PrimaryChannel;
  phones: string[];
  clientId: string | null;
  appointmentId: string | null;
  /** Opens the client's WhatsApp conversation in the app. */
  onWhatsApp: () => void;
  /** Open the client preview modal (which carries an "open full page" button). */
  onViewClient: () => void;
  /** Booking calls offer only WhatsApp and the device's native phone app. */
  nativeCall?: boolean;
  /** The follow-up: tapping Call is logged on it before the phone app opens. */
  taskId?: string | null;
}

/** The phone call link drawn as the standard's secondary button (P1.1); it stays a real tel: link. */
const CALL_CLASS = 'standard-button standard-button--secondary fu-call-link';

/** Outreach uses the task's dialer mode; WhatsApp opens the client's conversation in the app. */
export default function PrimaryAction({ channel, phones, clientId, appointmentId, onWhatsApp, onViewClient, nativeCall = false, taskId = null }: PrimaryActionProps) {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const phone = phones[0] ?? '';
  const callHref = telUrl(phone);
  const noContact = isAr ? 'لا يوجد رقم جوال لهذا العميل.' : 'This client has no mobile number.';

  const copyNumber = async () => {
    if (!phone) return;
    try {
      await navigator.clipboard.writeText(phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked — the number stays visible to copy manually */ }
  };

  const whatsappButton = (label: string) => (
    <Button tone="secondary" icon={<MessageCircle aria-hidden="true" />} onClick={onWhatsApp} disabledReason={!clientId && !phone ? noContact : undefined}>
      {label}
    </Button>
  );
  const copyButton = () => (
    <Button tone="secondary" icon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} onClick={() => void copyNumber()} disabledReason={phone ? undefined : noContact}>
      {copied ? (isAr ? 'تم نسخ الرقم' : 'Number copied') : (isAr ? 'نسخ رقم العميل' : 'Copy number')}
    </Button>
  );
  const callButton = () => (callHref
    ? <MaqsamCallButton phone={phone} isAr={isAr} className={CALL_CLASS} taskId={taskId} />
    : <Button tone="secondary" icon={<Phone aria-hidden="true" />} disabledReason={noContact}>{isAr ? 'اتصال' : 'Call'}</Button>);

  return (
    <FuCard title={isAr ? 'ابدأ بالتواصل' : 'Start outreach'} actions={phone ? <span className="fu-text fu-strong"><Num>{formatPhone(phone)}</Num></span> : undefined}>
      <div className="fu-row" data-outreach>
        {nativeCall ? (
          <>
            {callButton()}
            {whatsappButton(isAr ? 'واتساب' : 'WhatsApp')}
          </>
        ) : channel === 'whatsapp' ? (
          <>
            {whatsappButton(isAr ? 'فتح محادثة واتساب' : 'Open WhatsApp')}
            {callButton()}
            {copyButton()}
          </>
        ) : (
          <>
            {callButton()}
            {copyButton()}
            {whatsappButton(isAr ? 'واتساب' : 'WhatsApp')}
          </>
        )}
      </div>
      <p className="fu-hint">
        {nativeCall
          ? (isAr ? 'يفتح زر الاتصال تطبيق الهاتف على جهازك، ويفتح زر واتساب محادثة العميل هنا.' : 'Call opens the phone app on your device; WhatsApp opens the client’s conversation here.')
          : !maqsamEnabled()
            ? (isAr ? 'يفتح زر الاتصال مقسم في نافذة جديدة برقم العميل. ابقَ هنا لتعبئة التفضيلات وتسجيل النتيجة.' : 'The call button opens Maqsam in a new tab with the client number. Use this page for preferences and the call result.')
            : (isAr ? 'تفتح لوحة مقسم داخل التطبيق. تقدر تصغّرها وتكمل تسجيل نتيجة المتابعة أثناء المكالمة.' : 'Maqsam opens inside the app. Minimize the dialer and record the follow-up outcome while calling.')}
      </p>
      {!nativeCall && (appointmentId || clientId) && (
        <div className="fu-row">
          {appointmentId && (
            <Button tone="quiet" icon={<Calendar aria-hidden="true" />} onClick={() => navigate(`/model/appointments/${appointmentId}`)}>
              {isAr ? 'فتح الموعد' : 'Open Appointment'}
            </Button>
          )}
          {clientId && (
            <Button tone="quiet" icon={<User aria-hidden="true" />} onClick={onViewClient}>
              {isAr ? 'عرض العميل' : 'View Client'}
            </Button>
          )}
        </div>
      )}
    </FuCard>
  );
}
