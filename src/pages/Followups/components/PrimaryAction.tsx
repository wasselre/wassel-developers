import { useState } from 'react';
import { Copy, Check, MessageCircle, User, Calendar, Phone, Loader2 } from 'lucide-react';
import MaqsamCallButton from '@/components/MaqsamCallButton';
import { maqsamEnabled } from '@/lib/maqsam/client';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import type { PrimaryChannel } from '@/lib/salesProcess';
import { telUrl } from '@/lib/phone';
import type { ManyChatConversation } from '../hooks/useManyChatConversation';

interface PrimaryActionProps {
  channel: PrimaryChannel;
  phones: string[];
  clientId: string | null;
  appointmentId: string | null;
  /** The client's conversation in ManyChat — WhatsApp opens it there, since
   *  replies are sent from ManyChat, not from the app. */
  manychat: ManyChatConversation;
  /** Open the client preview modal (which carries an "open full page" button). */
  onViewClient: () => void;
  /** Booking calls offer only WhatsApp and the device's native phone app. */
  nativeCall?: boolean;
  /** The follow-up: tapping Call is logged on it before the phone app opens. */
  taskId?: string | null;
}

/** Outreach uses the task's dialer mode; WhatsApp opens the client in ManyChat. */
export default function PrimaryAction({ channel, phones, clientId, appointmentId, manychat, onViewClient, nativeCall = false, taskId = null }: PrimaryActionProps) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const phone = phones[0] ?? '';
  const callHref = telUrl(phone);

  const copyNumber = async () => {
    if (!phone) return;
    try {
      await navigator.clipboard.writeText(phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked — the number stays visible to copy manually */ }
  };

  const copyBtn = 'flex flex-1 items-center justify-center gap-2 rounded-xl bg-copper px-4 py-3 text-base font-bold text-white transition hover:bg-terracotta disabled:opacity-40';
  const waBtn = 'flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-3 text-base font-bold text-white transition hover:opacity-90 disabled:opacity-40';
  const ghost = 'inline-flex items-center gap-2 rounded-xl border border-sand px-4 py-2.5 text-sm font-semibold text-charcoal transition hover:bg-cream';

  const whatsappButton = (label: string) => manychat.status === 'ready' ? (
    <a href={manychat.url} target="_blank" rel="noopener noreferrer" className={waBtn}>
      <MessageCircle size={18} /> {label}
    </a>
  ) : (
    <button type="button" disabled className={`${waBtn} cursor-not-allowed`}
      title={manychat.status === 'loading' ? undefined : isAr ? 'لا توجد محادثة لهذا العميل في ManyChat' : 'This client has no ManyChat conversation'}>
      {manychat.status === 'loading' ? <Loader2 size={18} className="animate-spin" /> : <MessageCircle size={18} />} {label}
    </button>
  );
  const copyButton = () => (
    <button type="button" onClick={() => void copyNumber()} disabled={!phone} className={copyBtn}>
      {copied ? <Check size={18} /> : <Copy size={18} />}
      {copied ? (isAr ? 'تم نسخ الرقم' : 'Number copied') : (isAr ? 'نسخ رقم العميل' : 'Copy number')}
    </button>
  );

  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold text-chocolate">{isAr ? 'ابدأ بالتواصل' : 'Start outreach'}</h2>
        {phone ? <span dir="ltr" className="text-sm font-semibold text-charcoal/70">{phone}</span> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {nativeCall ? (
          <>
            {callHref ? <MaqsamCallButton phone={phone} isAr={isAr} className={copyBtn} taskId={taskId} />
              : <button type="button" disabled className={copyBtn}><Phone size={18} />{isAr ? 'اتصال' : 'Call'}</button>}
            {whatsappButton(isAr ? 'واتساب' : 'WhatsApp')}
          </>
        ) : channel === 'whatsapp' ? (
          <>
            {whatsappButton(isAr ? 'فتح محادثة واتساب' : 'Open WhatsApp')}
            <MaqsamCallButton phone={phone} isAr={isAr} className={copyBtn} taskId={taskId}/>
            {copyButton()}
          </>
        ) : (
          <>
            <MaqsamCallButton phone={phone} isAr={isAr} className={copyBtn} taskId={taskId}/>
            {copyButton()}
            {whatsappButton(isAr ? 'واتساب' : 'WhatsApp')}
          </>
        )}
      </div>
      {manychat.status === 'none' || manychat.status === 'error' ? (
        <p className="mt-2 text-xs text-terracotta">{manychat.status === 'none'
          ? (isAr ? 'لا توجد محادثة لهذا العميل في ManyChat بعد.' : 'This client has no ManyChat conversation yet.')
          : (isAr ? 'تعذّر جلب رابط المحادثة في ManyChat.' : 'The ManyChat conversation link could not be loaded.')}</p>
      ) : null}
      {nativeCall ? (
        <p className="mt-2 text-xs text-charcoal/50">{isAr ? 'يفتح زر الاتصال تطبيق الهاتف على جهازك، ويفتح زر واتساب محادثة العميل في ManyChat.' : 'Call opens the phone app on your device; WhatsApp opens the client in ManyChat.'}</p>
      ) : !maqsamEnabled() ? (
        <p className="mt-2 text-xs text-charcoal/50">
          {isAr ? 'يفتح زر الاتصال مقسم في نافذة جديدة برقم العميل. ابقَ هنا لتعبئة التفضيلات وتسجيل النتيجة.' : 'The call button opens Maqsam in a new tab with the client number. Use this page for preferences and the call result.'}
        </p>
      ) : isAr ? (
        <p className="mt-2 text-xs text-charcoal/50">تفتح لوحة مقسم داخل التطبيق. تقدر تصغّرها وتكمل تسجيل نتيجة المتابعة أثناء المكالمة.</p>
      ) : (
        <p className="mt-2 text-xs text-charcoal/50">Maqsam opens inside the app. Minimize the dialer and record the follow-up outcome while calling.</p>
      )}
      {!nativeCall && (appointmentId || clientId) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {appointmentId && (
            <button type="button" className={ghost} onClick={() => navigate(`/model/appointments/${appointmentId}`)}>
              <Calendar size={18} /> {isAr ? 'فتح الموعد' : 'Open Appointment'}
            </button>
          )}
          {clientId && (
            <button type="button" className={ghost} onClick={onViewClient}>
              <User size={18} /> {isAr ? 'عرض العميل' : 'View Client'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
