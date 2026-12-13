import { useRef } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useCanEditRecord } from '@/hooks/usePermission';
import { useAppStore } from '@/stores/appStore';
import RetireWindow from '@/pages/Clients/components/retire/RetireWindow';
import { RETIRE_TEXT } from '@/pages/Clients/lib/retire';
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
 * retire here instead, in the client page's own window (RetireWindow); one already retired, or one this person may not
 * change, is told so, with no retire advice it cannot follow (BW4-UI-1). Other record types get their own advice; nothing
 * else is invented.
 */
export function LinkedDeleteHold({ held, model, name, onClose, onRetired }: LinkedDeleteHoldProps) {
  const lang = useStandardLanguage();
  const text = DELETE_TEXT[lang];
  const addToast = useAppStore((s) => s.addToast);
  const records = useAppStore((s) => s.records);
  // The record as the store holds it now, so a retire just saved changes the words at once.
  const live = held ? (records[model.id] ?? []).find((r) => r.id === held.record.id) ?? held.record : null;
  const canEdit = useCanEditRecord(model, live);
  // The store marks the client retired at once and takes it back when the save is refused: the window that asked stays
  // meanwhile, with what was typed.
  const asking = useRef<{ held: HeldDelete; reason: string } | null>(null);

  if (!held || !live) return null;
  const state = retireStateOf(model, live, canEdit);
  // Retire is offered only where a link was found: an unchecked record is tried again, not retired on a guess.
  const offerRetire = state === 'offer' && held.check.kind === 'linked';
  const reason = held.check.kind === 'linked' ? text.linkedHeld(held.check.first, state, model.name, held.check.links) : text.linkedUnknown;
  if (offerRetire && asking.current?.held !== held) asking.current = { held, reason };
  if (asking.current?.held === held) {
    return (
      <RetireWindow
        key={live.id}
        clientId={live.id}
        title={text.heldTitle(name)}
        lead={asking.current.reason}
        onClose={onClose}
        onRetired={() => {
          addToast(RETIRE_TEXT[lang].retiredDone(name), 'success');
          onRetired?.();
        }}
      />
    );
  }
  return (
    // The header's «إغلاق» closes it.
    <Overlay open onClose={onClose} title={text.heldTitle(name)}>
      <p className="standard-confirm__consequence" data-linked-held={live.id}>{reason}</p>
    </Overlay>
  );
}
