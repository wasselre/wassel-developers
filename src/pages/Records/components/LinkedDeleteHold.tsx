import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useCanEditRecord } from '@/hooks/usePermission';
import { useAppStore } from '@/stores/appStore';
import { cancelledOnRetire, RETIRE_TEXT, retireFailureText } from '@/pages/Clients/lib/retire';
import type { AppModel, AppRecord } from '@/types';
import { DELETE_TEXT, retireOffered, type LinkCheck } from '../salesRouted';

export interface LinkedDeleteHoldProps {
  /** The record whose delete is held, with what the linked-record check found (linked, or could not check). */
  held: { record: AppRecord; check: Exclude<LinkCheck, { kind: 'none' }> } | null;
  model: AppModel;
  name: string;
  onClose: () => void;
  /** After a retire is saved (the record page leaves; the list stays). */
  onRetired?: () => void;
}

/**
 * DHI-BW-4: what «حذف» says when the app finds a record linked to this one (or cannot check): it is not deleted, and
 * why, naming the first linked record. A client someone may change is offered retire here instead, as the client
 * page's «تقاعد» does it (same words, the store's retireClient); nothing else is invented for other record types.
 */
export function LinkedDeleteHold({ held, model, name, onClose, onRetired }: LinkedDeleteHoldProps) {
  const lang = useStandardLanguage();
  const text = DELETE_TEXT[lang];
  const retireText = RETIRE_TEXT[lang];
  const retireClient = useAppStore((s) => s.retireClient);
  const addToast = useAppStore((s) => s.addToast);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const canEdit = useCanEditRecord(model, held?.record);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    setBusy(false);
    setFailure('');
  }, [held?.record.id]);

  if (!held) return null;
  const retire = retireOffered(model);
  const isRetired = held.record.data?.is_retired === true;
  // Retire is offered only where a link was found: an unchecked record is tried again, not retired on a guess.
  const offerRetire = retire && held.check.kind === 'linked' && canEdit && !isRetired;
  const reason = held.check.kind === 'linked' ? text.linkedHeld(held.check.first, retire) : text.linkedUnknown;
  const followupsId = models.find((m) => m.name === 'followups')?.id;
  const openFollowups = followupsId
    ? (records[followupsId] ?? []).filter((r) => cancelledOnRetire(r.data ?? {}, held.record.id)).length
    : 0;

  const doRetire = async () => {
    if (busy) return;
    setBusy(true);
    setFailure('');
    const result = await retireClient(held.record.id);
    setBusy(false);
    if (result?.status !== 'saved') {
      setFailure(retireFailureText(result, lang));
      return;
    }
    addToast(retireText.retiredDone(name), 'success');
    onClose();
    onRetired?.();
  };

  return (
    <Overlay
      open
      onClose={() => { if (!busy) onClose(); }}
      title={text.heldTitle(name)}
      closeBlocked={busy}
      primary={offerRetire ? { label: retireText.retireAction, tone: 'danger', busy, onClick: doRetire } : undefined}
      secondary={{ label: text.close, onClick: () => { if (!busy) onClose(); }, initialFocus: true }}
    >
      <p className="standard-confirm__consequence" data-linked-held={held.record.id}>{reason}</p>
      {offerRetire && <p className="records-note" data-retire-consequence>{retireText.retireConsequence(openFollowups)}</p>}
      {failure && <p className="records-table__error" role="alert">{failure}</p>}
    </Overlay>
  );
}
