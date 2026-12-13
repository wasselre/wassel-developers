/**
 * «تقاعد» Retire a client (docs/client-retire.md): why, and optionally the day they return. The one window for the client's
 * page, the full form and the delete warning, which passes its own title and why the client isn't deleted (`lead`).
 */
import { useEffect, useRef, useState } from 'react';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { addDays, toDateValue } from '@/components/ui/standard/dates';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { standardText, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useAppStore } from '@/stores/appStore';
import { cancelledOnRetire, RETIRE_TEXT, retireFailureText } from '../../lib/retire';
import './retire.css';

export const RETIRE_REASON_MAX = 500;

export interface RetireWindowProps {
  clientId: string;
  onClose: () => void;
  /** After it is saved; the window closes itself first. */
  onRetired: () => void;
  title?: string;
  lead?: string;
}

export default function RetireWindow({ clientId, onClose, onRetired, title, lead }: RetireWindowProps) {
  const language = useStandardLanguage();
  const t = RETIRE_TEXT[language];
  const retireClient = useAppStore((s) => s.retireClient);
  const followupsId = useAppStore((s) => s.models.find((m) => m.name === 'followups')?.id);
  // Counted from what this browser holds; the database cancels every open one.
  const openFollowups = useAppStore((s) => (followupsId ? (s.records[followupsId] ?? []).filter((r) => cancelledOnRetire(r.data ?? {}, clientId)).length : 0));
  const [note, setNote] = useState('');
  const [returnOn, setReturnOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const noteBox = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  useEffect(() => { noteBox.current?.setAttribute('data-overlay-initial-focus', ''); }, []);

  const retire = async () => {
    if (busy || !note.trim()) return;
    setBusy(true);
    const result = await retireClient(clientId, { note: note.trim(), returnOn: returnOn || null });
    setBusy(false);
    if (result?.status !== 'saved') {
      setFailure((old) => ({ message: retireFailureText(result, language), attempt: (old?.attempt ?? 0) + 1 }));
      return;
    }
    onClose();
    onRetired();
  };
  const close = () => { if (!busy) onClose(); };

  return (
    <Overlay
      open
      onClose={close}
      title={title ?? t.retireTitle}
      closeBlocked={busy}
      closeDisabledReason={busy ? standardText[language].running : undefined}
      primary={{ label: t.retireAction, tone: 'danger', busy, onClick: retire, disabledReason: note.trim() ? undefined : t.reasonFirst }}
      secondary={{ label: standardText[language].cancel, onClick: close, disabledReason: busy ? standardText[language].running : undefined }}
    >
      <div className="client-retire" data-client-retire={clientId}>
        {lead && <p data-linked-held={clientId}>{lead}</p>}
        <p data-retire-consequence>{t.retireConsequence(openFollowups)}</p>
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <TextField label={t.reason} value={note} onChange={setNote} textarea rows={2} maxLength={RETIRE_REASON_MAX} disabled={busy} required inputRef={noteBox} />
        <div>
          <DatePicker label={t.returnOn} value={returnOn} onChange={setReturnOn} placeholder={t.optional} min={addDays(toDateValue(new Date()), 1)} clearable disabled={busy} />
          <p className="client-retire__hint">{t.returnHint}</p>
        </div>
      </div>
    </Overlay>
  );
}
