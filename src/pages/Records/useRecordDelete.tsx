import { useMemo, useState, type ReactNode } from 'react';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useAccessStore } from '@/lib/access/useAccess';
import { canEditRecord } from '@/lib/permissions';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord } from '@/types';
import { LinkedDeleteHold, type HeldDelete } from './components/LinkedDeleteHold';
import { recordPageTitle } from './recordTitles';
import {
  DELETE_TEXT,
  deleteFailureText,
  deleteRecordConfirmed,
  findLinkedRecord,
  knownLinkCheck,
  linkedRecordIndex,
  retireStateOf,
  salesRouted,
  type KnownLinks,
  type RetireState,
} from './salesRouted';

/** What a row's held «حذف» needs from the list (DHI-BW-4): linked or not, and its words, worked out once per row. */
export interface RowLinkHold {
  /** Whether a record in the browser links to this one. */
  isLinked: (record: AppRecord) => boolean;
  /** The held reason for a linked row (naming the first linked record), or null. */
  reasonFor: (record: AppRecord) => string | null;
  /** The one line under the table. */
  line: string;
}

/** Per record: what retire can do here (BW4-UI-1), from the person's edit permission on that record. */
export function useRetireStateFor(model: AppModel | null | undefined): (record: AppRecord | null | undefined) => RetireState {
  const { currentUserId, users, profiles, roles, previewProfileId } = useAppStore();
  // Re-drawn when workspace access loads (permissions follow workspace roles).
  useAccessStore((s) => s.me);
  return (record) => (model
    ? retireStateOf(model, record, !!record && canEditRecord(currentUserId, users, profiles, roles, model, record, previewProfileId))
    : 'none');
}

/**
 * The records list's and a project's Units tab's delete (DHI-BW-4): «حذف» asks first whether other records link to
 * the record (its icon busy meanwhile). None: the delete question, then the server; only a confirmed delete leaves.
 * Linked or not checked: the held explanation instead, where a client someone may change is offered retire. A row
 * the browser already knows is linked opens the held explanation at once (BW4-BW-1), and the server's count follows.
 */
export function useRecordDelete(model: AppModel | null | undefined, words: { title: string; action: string }, onDeleted?: (record: AppRecord) => void) {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const addToast = useAppStore((s) => s.addToast);
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const retireStateFor = useRetireStateFor(model);
  const linkIndex = useMemo(() => (model ? linkedRecordIndex(model, models, records) : new Map<string, KnownLinks>()), [model, models, records]);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [asking, setAsking] = useState<AppRecord | null>(null);
  const [held, setHeld] = useState<HeldDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const text = DELETE_TEXT[lang];
  const nameOf = (record: AppRecord) => (model ? recordPageTitle(model, record, isAr, { models, records }) : '');

  const request = async (record: AppRecord) => {
    if (!model || salesRouted(model, record)) return;
    const known = linkIndex.get(record.id);
    if (known) {
      // A row known to be linked explains at once; the server's count replaces the browser's while it stays open.
      setHeld({ record, check: knownLinkCheck(known, models, records, isAr) });
      const check = await findLinkedRecord(model, record.id, models, records, isAr, linkIndex);
      if (check.kind === 'linked') setHeld((current) => (current?.record.id === record.id ? { record, check } : current));
      return;
    }
    if (checkingId) return;
    setCheckingId(record.id);
    try {
      const check = await findLinkedRecord(model, record.id, models, records, isAr, linkIndex);
      if (check.kind === 'none') setAsking(record);
      else setHeld({ record, check });
    } finally {
      setCheckingId(null);
    }
  };

  const confirm = async () => {
    if (!model || !asking) return;
    const record = asking;
    setDeleting(true);
    try {
      const outcome = await deleteRecordConfirmed(model, record, { models, records, isAr, index: linkIndex });
      if (outcome.kind !== 'deleted') {
        throw new UserFacingError(deleteFailureText(outcome, nameOf(record), isAr, null, { state: retireStateFor(record), modelName: model.name }));
      }
      addToast(text.deleted(nameOf(record)), 'success');
      onDeleted?.(record);
    } finally {
      setDeleting(false);
    }
  };

  // BW4-RV-2: a row is linked by a lookup in the index; its words are worked out once, when the row is drawn.
  const hold: RowLinkHold | null = model ? {
    isLinked: (record) => linkIndex.has(record.id),
    reasonFor: (record) => {
      const known = linkIndex.get(record.id);
      if (!known) return null;
      const check = knownLinkCheck(known, models, records, isAr);
      return text.linkedHeld(check.first, retireStateFor(record), model.name, check.links);
    },
    line: text.linkedLine(model.name, (records[model.id] ?? []).some((r) => linkIndex.has(r.id) && retireStateFor(r) === 'offer')),
  } : null;

  const elements: ReactNode = model ? (
    <>
      {/* Deleting cannot be undone. It is asked only after the linked-record check found none (DHI-BW-4); a record
        * found linked meanwhile is held when confirmed, and the question says so, naming it. */}
      <ConfirmAction
        open={!!asking}
        onClose={() => setAsking(null)}
        title={words.title}
        consequence={text.consequence}
        actionLabel={deleting ? text.deleting : words.action}
        onConfirm={confirm}
      />
      <LinkedDeleteHold held={held} model={model} name={held ? nameOf(held.record) : ''} onClose={() => setHeld(null)} />
    </>
  ) : null;

  return { request, checkingId, hold, elements, linkIndex, retireStateFor };
}
