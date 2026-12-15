/**
 * «الموافقة على التسويق» for one conversation (docs/whatsapp/workspace.md "Consent", owner decision 2): whether the
 * customer agreed to marketing, how and in what words, and, with Consent's manage key, recording or withdrawing it.
 * Marketing broadcasts and flow steps reach only customers who agreed; service messages are not affected. A customer
 * who asked to stop is brought back only by their START word or the stop line's way back, never from here.
 */
import { useEffect, useRef, useState } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { standardText, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useHas } from '@/lib/access/useAccess';
import { howLabel, loadConsent, recordConsent, RECORDABLE_HOWS, withdrawConsent, type ConsentHow, type ConsentState } from '@/lib/whatsappCloud/consent';
import { loadMarketingOff, loadStopEntry } from '@/lib/whatsappCloud/stopList';
import { whenText } from './chatFormat';
import { failureWords } from './failureWords';

const TEXT = {
  ar: {
    title: 'الموافقة على التسويق',
    loading: 'جارٍ التحميل…',
    loadFailed: 'تعذّر تحميل الموافقة.',
    agreed: 'وافق العميل على الرسائل التسويقية',
    none: 'لا توجد موافقة مسجّلة، فلا تصله الرسائل التسويقية. رسائل الخدمة تصله كالمعتاد.',
    noneOptional: 'لا توجد موافقة مسجّلة. تصله الرسائل التسويقية الآن لأن الشركة لا تشترط موافقة مسجّلة، وتتوقف عنه إن اشترطتها.',
    withdrawn: 'سُحبت موافقته على الرسائل التسويقية',
    stopped: 'طلب العميل إيقاف الرسائل. لا تُسجَّل موافقة حتى يرسل كلمة البدء أو تُعاد رسائله من سطر الإيقاف.',
    marketingOff: 'أوقف العميل الرسائل التسويقية من واتساب، فلا تصله حتى يعيد تفعيلها.',
    agreedTo: 'وافق على',
    how: 'كيف وافق',
    wording: 'على ماذا وافق',
    wordingHint: 'اكتب ما قيل للعميل كما قيل له. يُحفظ مع اسمك والوقت.',
    wordingDefault: 'عروض ومشاريع جديدة عبر واتساب',
    record: 'تسجيل الموافقة',
    withdraw: 'سحب الموافقة',
    withdrawHint: 'إذا طلب العميل ألا تصله رسائل تسويقية. تصله رسائل الخدمة كالمعتاد.',
    close: 'إغلاق',
    viewOnly: 'تسجيل الموافقة يحتاج صلاحية خاصة لا تملكها.',
  },
  en: {
    title: 'Marketing consent',
    loading: 'Loading…',
    loadFailed: 'The consent could not be loaded.',
    agreed: 'The customer agreed to marketing messages',
    none: 'No agreement is recorded, so marketing messages do not reach them. Service messages do as usual.',
    noneOptional: 'No agreement is recorded. Marketing messages reach them now because the company does not require one, and would stop if it did.',
    withdrawn: 'Their agreement to marketing messages was withdrawn',
    stopped: 'The customer asked to stop messages. No agreement can be recorded until they send the start word or their messages are started again from the stop line.',
    marketingOff: 'The customer turned marketing messages off in WhatsApp, so they do not reach them until they turn them back on.',
    agreedTo: 'Agreed to',
    how: 'How they agreed',
    wording: 'What they agreed to',
    wordingHint: 'Write what the customer was told, as they were told it. Kept with your name and the time.',
    wordingDefault: 'Offers and new projects by WhatsApp',
    record: 'Record the agreement',
    withdraw: 'Withdraw the agreement',
    withdrawHint: 'If the customer asked not to receive marketing messages. Service messages still reach them.',
    close: 'Close',
    viewOnly: 'Recording an agreement needs its own permission, which you do not have.',
  },
} as const;

interface Loaded { consent: ConsentState; stopped: boolean; marketingOff: boolean }

export default function MarketingConsent({ open, chatWid, onClose }: { open: boolean; chatWid: string; onClose: () => void }) {
  const language = useStandardLanguage();
  const ar = language === 'ar';
  const t = TEXT[language];
  const canManage = useHas('whatsapp', 'whatsapp.consent.manage');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [how, setHow] = useState<ConsentHow>('chat');
  const [wording, setWording] = useState<string>(t.wordingDefault);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [failure, setFailure] = useState<{ attempt: number; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoadFailed(false);
    void Promise.all([loadConsent(chatWid), loadStopEntry(chatWid), loadMarketingOff(chatWid)])
      .then(([consent, stop, off]) => { if (alive) setLoaded({ consent, stopped: !!stop, marketingOff: !!off }); })
      .catch((error: unknown) => { console.error('[consent] load:', error); if (alive) setLoadFailed(true); });
    return () => { alive = false; };
  }, [open, chatWid, attempt]);

  const close = () => { if (!running.current) { setFailure(null); onClose(); } };
  // A recorded agreement, active, that a stop or WhatsApp's marketing-off does not override. Not `consent.agreed`:
  // while the company requires no agreement that is true for everyone who has not stopped.
  const opted = loaded?.consent.opt_in ?? null;
  const agreed = !!loaded && !!opted && !opted.withdrawn_at && !loaded.stopped && !loaded.marketingOff;
  const canRecord = canManage && !!loaded && !agreed && !loaded.stopped && !loaded.marketingOff;
  const canWithdraw = canManage && agreed;

  const act = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    let problem: string | null = null;
    try {
      if (canWithdraw) await withdrawConsent(chatWid);
      else await recordConsent(chatWid, how, wording.trim());
    } catch (error) {
      problem = failureWords(error, ar);
    }
    running.current = false;
    setBusy(false);
    if (problem) {
      const message = problem;
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, message }));
      return;
    }
    setFailure(null);
    setAttempt((value) => value + 1);
  };

  const optIn = loaded?.consent.opt_in ?? null;
  const wordingTooShort = wording.trim().length < 3;
  const runningText = standardText[language].running;
  return (
    <Overlay
      open={open}
      onClose={close}
      title={t.title}
      closeBlocked={busy}
      closeDisabledReason={busy ? runningText : undefined}
      primary={canRecord ? { label: t.record, onClick: act, busy, disabledReason: wordingTooShort ? t.wordingHint : undefined }
        : canWithdraw ? { label: t.withdraw, onClick: act, busy } : undefined}
      secondary={{ label: canRecord || canWithdraw ? standardText[language].cancel : t.close, onClick: close, disabledReason: busy ? runningText : undefined, initialFocus: true }}
    >
      <div className="flex flex-col gap-3" data-marketing-consent>
        {loadFailed ? <FailureBanner placement="in-place" message={t.loadFailed} attempt={attempt + 1} onRetry={() => setAttempt((value) => value + 1)} />
          : !loaded ? <p className="chats-stop-line__ask" role="status">{t.loading}</p>
          : loaded.stopped ? <p className="chats-stop-line__ask">{t.stopped}</p>
          : loaded.marketingOff ? <p className="chats-stop-line__ask">{t.marketingOff}</p>
          : agreed && optIn ? <>
            <p className="chats-stop-line__ask">{t.agreed} <span aria-hidden="true">·</span> <bdi>{howLabel(optIn.how, ar)}</bdi> <span aria-hidden="true">·</span> <bdi>{whenText(optIn.opted_in_at, language)}</bdi></p>
            {optIn.wording && <p className="chats-stop-line__ask">{t.agreedTo}: «<bdi>{optIn.wording}</bdi>»</p>}
            {canWithdraw && <p className="chats-stop-line__ask">{t.withdrawHint}</p>}
          </>
          : <>
            <p className="chats-stop-line__ask">{optIn?.withdrawn_at ? <>{t.withdrawn} <span aria-hidden="true">·</span> <bdi>{whenText(optIn.withdrawn_at, language)}</bdi></> : loaded.consent.required === false ? t.noneOptional : t.none}</p>
            {canRecord && <>
              <ChoiceButtons label={t.how} options={RECORDABLE_HOWS.map((value) => ({ value, label: howLabel(value, ar) }))} value={how} onChange={(value) => setHow(value as ConsentHow)} />
              <TextField label={t.wording} value={wording} onChange={setWording} textarea rows={2} maxLength={500} hint={t.wordingHint} required />
            </>}
            {!canManage && <p className="chats-stop-line__ask">{t.viewOnly}</p>}
          </>}
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      </div>
    </Overlay>
  );
}
