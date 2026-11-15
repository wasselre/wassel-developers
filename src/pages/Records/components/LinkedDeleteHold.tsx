import { useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { standardText, useStandardLanguage } from '@/components/ui/standard/language';
import { useCanEditRecord } from '@/hooks/usePermission';
import { useAppStore } from '@/stores/appStore';
import { cancelledOnRetire, RETIRE_TEXT, retireFailureText } from '@/pages/Clients/lib/retire';
import type { AppModel, AppRecord } from '@/types';
import { DELETE_TEXT, retireStateOf, type LinkCheck } from '../salesRouted';

/** A delete held because other records link to the record, or because that could not be checked. */
export interface HeldDelete { record: AppRecord; check: Exclude<LinkCheck, { kind: 'none' }> }

export interface LinkedDeleteHoldProps {
  held: HeldDelete | null;
  model: AppModel;
  name: string;
  onClose: () => void;
  /** After a retire is saved. */
  onRetired?: () => void;
}

/**
 * DHI-BW-4: what «حذف» says when other records link to this one (or that cannot be checked): it is not deleted, and
 * why, naming the first linked record and how many of each type link to it. A client someone may change is offered
 * retire here instead, as the client page's «تقاعد» does it (same words, the store's retireClient); one already
 * retired, or one this person may not change, is told so, with no retire advice it cannot follow (BW4-UI-1). Other
 * record types get their own advice; nothing else is invented.
 */
export function LinkedDeleteHold({ held, model, name, onClose, onRetired }: LinkedDeleteHoldProps) {
  const lang = useStandardLanguage();
  const text = DELETE_TEXT[lang];
  const retireText = RETIRE_TEXT[lang];
  const retireClient = useAppStore((s) => s.retireClient);
  const addToast = useAppStore((s) => s.addToast);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  // The record as the store holds it now, so a retire just saved changes the words at once.
  const live = held ? (records[model.id] ?? []).find((r) => r.id === held.record.id) ?? held.record : null;
  const canEdit = useCanEditRecord(model, live);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    setBusy(false);
    setFailure('');
  }, [held?.record.id]);

  if (!held || !live) return null;
  const state = retireStateOf(model, live, canEdit);
  // Retire is offered only where a link was found: an unchecked record is tried again, not retired on a guess.
  const offerRetire = state === 'offer' && held.check.kind === 'linked';
  const reason = held.check.kind === 'linked' ? text.linkedHeld(held.check.first, state, model.name, held.check.links) : text.linkedUnknown;
  const followupsId = models.find((m) => m.name === 'followups')?.id;
  const openFollowups = followupsId
    ? (records[followupsId] ?? []).filter((r) => cancelledOnRetire(r.data ?? {}, live.id)).length
    : 0;

  const doRetire = async () => {
    if (busy) return;
    setBusy(true);
    setFailure('');
    const result = await retireClient(live.id);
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
      // The header's «إغلاق» closes it; with retire offered, «إلغاء» beside it (as the standard question has).
      secondary={offerRetire ? { label: standardText[lang].cancel, onClick: () => { if (!busy) onClose(); }, initialFocus: true, disabledReason: busy ? standardText[lang].running : undefined } : undefined}
    >
      <p className="standard-confirm__consequence" data-linked-held={live.id}>{reason}</p>
      {offerRetire && <p className="records-note" data-retire-consequence>{retireText.retireConsequence(openFollowups)}</p>}
      {failure && <p className="records-table__error" role="alert">{failure}</p>}
    </Overlay>
  );
}
