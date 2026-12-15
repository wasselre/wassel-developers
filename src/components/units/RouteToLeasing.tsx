/**
 * «تحويل لفريق التأجير»: the pop-up a chat or a client's record opens to send a renting enquiry to Property
 * Management «التأجير والعقود» (docs/shared-unit.md, Inquiries). The action shows only to holders of Sales
 * `clients.route_rent` in a company with Property Management; the database checks both again, and the chat or client.
 */
import { useEffect, useState } from 'react';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useHas } from '@/lib/access/useAccess';
import { useModules } from '@/lib/modules/useModules';
import { routeRefusalWords, useRouteToLeasingApi, type RouteFrom } from '@/lib/units/routeToLeasing';
import './RouteToLeasing.css';

/** Whether to offer the action: the key, and a company that has Property Management. */
export function useCanRouteToLeasing(): boolean {
  const allowed = useHas('sales', 'clients.route_rent');
  const { on } = useModules();
  return allowed && on('property');
}

export const routeToLeasingLabel = (language: 'ar' | 'en') => (language === 'ar' ? 'تحويل لفريق التأجير' : 'Send to the leasing team');
export const routeToLeasingHint = (language: 'ar' | 'en') => (language === 'ar'
  ? 'يبحث عن عقار للإيجار: يصل طلبه إلى «التأجير والعقود» في إدارة الأملاك'
  : 'Looking for a place to rent: the request goes to Leasing & Contracts in Property Management');

export function RouteToLeasingOverlay({ open, from, refId, name, askName, onClose, onSent }: {
  open: boolean;
  from: RouteFrom;
  /** The chat record's id, or the client's. */
  refId: string;
  /** The name the chat or record shows, to start from. */
  name?: string | null;
  /** A chat with no client: the leasing team needs a name to call the person by. */
  askName?: boolean;
  onClose: () => void;
  onSent?: () => void;
}) {
  const api = useRouteToLeasingApi();
  const language = useStandardLanguage();
  const t = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [person, setPerson] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<{ attempt: number; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPerson(name?.trim() ?? ''); setNote(''); setBusy(false); setSent(false); setFailure(null);
  }, [open, name]);

  const send = async () => {
    setBusy(true);
    try {
      await api.route(from, refId, askName ? person : null, note);
      setBusy(false); setFailure(null); setSent(true);
    } catch (error) {
      setBusy(false);
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, message: routeRefusalWords(error, language) }));
    }
  };

  return (
    <Overlay
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title={routeToLeasingLabel(language)}
      closeBlocked={busy}
      primary={{
        label: t('أرسل الطلب لفريق التأجير', 'Send to the leasing team'), onClick: send, busy,
        result: sent ? 'saved' : undefined,
        onResultEnd: () => { onClose(); onSent?.(); },
        disabledReason: askName && !person.trim() ? t('اكتب اسم الشخص أولاً', 'Write the person’s name first') : undefined,
      }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}
    >
      <div className="route-leasing">
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <p className="route-leasing__hint">{t(
          'يصل الطلب إلى «التأجير والعقود» في إدارة الأملاك باسم الشخص ورقمه، ويتواصل معه فريق التأجير. وإن كان له طلب مفتوح هناك فلا يُفتح له طلب ثانٍ.',
          'The request reaches Leasing & Contracts in Property Management with the person’s name and number, and the leasing team contacts them. If they already have an open request there, no second one is opened.',
        )}</p>
        {askName && (
          <TextField label={t('اسم الشخص', 'Person’s name')} value={person} onChange={setPerson} maxLength={160} required />
        )}
        <TextField
          label={t('ما الذي يبحث عنه؟ (اختياري)', 'What are they looking for? (optional)')}
          value={note}
          onChange={setNote}
          textarea
          rows={3}
          maxLength={2000}
        />
      </div>
    </Overlay>
  );
}
