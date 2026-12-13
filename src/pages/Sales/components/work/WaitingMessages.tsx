/**
 * Level Zero on My Work: customer messages waiting for a reply (PARITY E1–E17). Each card counts down to its deadline
 * and has one action, «فتح المحادثة»; «لا يحتاج رداً» and «سأعود للعميل بحلول…» open a short sheet (P3.5, L5) instead
 * of a form inside the card. Deadlines, routing and escalation are decided by the database (docs/level-zero.md); this
 * screen only shows and acts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageCircle, MessageSquareOff, Timer } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DateTimePicker } from '@/components/ui/standard/DateTimePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField } from '@/components/ui/standard/Field';
import { RIYADH_TIME_ZONE } from '@/components/ui/standard/dates';
import { latinDigits, phone as formatPhone } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { isoToZoned, zonedToIso } from '@/lib/access/zonedTime';
import { openChatPopup } from '@/lib/chatPopup';
import {
  NO_REPLY_REASONS, byUrgency, countdown, isLate, loadResponseBoard, markNoReplyNeeded, noReplyError, promiseAnswer, promiseError,
  type NoReplyReason, type Obligation, type ResponseBoard,
} from '@/lib/levelZero/responses';
import { normalizePhone } from '@/lib/phone';
import { useAppStore } from '@/stores/appStore';
import { isPhoneQuery, matchesNameOrPhone, normalizeName } from '../../lib/salesClientFilters';
import { fullWhen } from './workRules';
import { workText } from './workText';

const REFRESH_MS = 30_000;

/** The response board for My Work: loaded on open and every 30 s; `all` is the manager's team view (E1). */
export function useResponseBoard(all: boolean) {
  const [board, setBoard] = useState<ResponseBoard | null>(null);
  const [failures, setFailures] = useState(0);
  const [settled, setSettled] = useState(false);
  const reload = useCallback(async () => {
    try {
      setBoard(await loadResponseBoard(all));
      setFailures(0);
    } catch (error) {
      console.error('[response board] could not load the waiting messages', error);
      setFailures((n) => n + 1);
      throw error;
    } finally {
      setSettled(true);
    }
  }, [all]);
  useEffect(() => {
    void reload().catch(() => undefined);
    const timer = setInterval(() => { void reload().catch(() => undefined); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);
  return { board, failures, settled, reload };
}

/** The messages a search keeps: name or phone, or words in the message preview (B3). */
export function matchingObligations(board: ResponseBoard | null, search: string): Obligation[] {
  return (board?.obligations ?? []).filter((o) => matchesNameOrPhone(o.client_name ?? null, o.customer_phone, search)
    || (!isPhoneQuery(search) && normalizeName(o.preview).includes(normalizeName(search.trim()))));
}

/** Nothing captured yet (capture is an activation switch): the section stays away, as before (E3). */
export function showsWaitingMessages(board: ResponseBoard | null, listed: number, failures: number): boolean {
  if (failures > 0) return true;
  return Boolean(board && (board.capture_enabled || listed > 0));
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const shownPhone = (raw: string | null | undefined) => {
  if (!raw) return '';
  const latin = latinDigits(raw);
  return normalizePhone(latin) ? formatPhone(latin) : latin;
};

interface SheetState {
  mode: 'no_reply' | 'promise';
  obligation: Obligation;
}

/** The next 30-minute step at least an hour from now, in the board's zone ("YYYY-MM-DDTHH:mm"). */
function defaultDue(timeZone: string): string {
  const at = new Date(Date.now() + 3600_000);
  const minutes = at.getUTCMinutes();
  at.setUTCMinutes(minutes === 0 || minutes === 30 ? minutes : minutes < 30 ? 30 : 60, 0, 0);
  return isoToZoned(at.toISOString(), timeZone);
}

export function WaitingMessages({ language, board, failures, reload, all, search, mainFirst, onWhatsApp }: {
  language: StandardLanguage;
  board: ResponseBoard | null;
  failures: number;
  reload: () => Promise<void>;
  /** Managers' team view: every open and late obligation; shows who is responsible. */
  all: boolean;
  search: string;
  /** The first card's action is the screen state's main button. */
  mainFirst: boolean;
  onWhatsApp: (clientId: string, phone: string | null) => void;
}) {
  const t = workText(language);
  const isAr = language === 'ar';
  const users = useAppStore((s) => s.users);
  const now = useNow();
  const list = useMemo(() => matchingObligations(board, search).sort(byUrgency(now)), [board, search, now]);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [reason, setReason] = useState<NoReplyReason | ''>('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState('');
  const [failure, setFailure] = useState<{ attempt: number; detail: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [closedFailure, setClosedFailure] = useState(0);
  const timeZone = board?.timezone || RIYADH_TIME_ZONE;

  if (!showsWaitingMessages(board, list.length, failures)) return null;
  if (failures > 0 && !board) {
    return (
      <section className="my-work-section" aria-label={t.messages}>
        <FailureBanner placement="in-place" message={t.messagesFailed} attempt={failures} onRetry={reload} />
      </section>
    );
  }
  const lateCount = list.filter((o) => isLate(o, now)).length;
  // BW-4: the main button goes to the first message that has a conversation to open.
  const mainId = list.find((o) => o.chat_record_id || o.client_id)?.id ?? null;
  const person = (id: string | null) => {
    const user = users.find((u) => u.id === id);
    return user ? (isAr ? user.name_ar || user.name_en : user.name_en || user.name_ar) : t.unassigned;
  };

  const open = (mode: SheetState['mode'], obligation: Obligation) => {
    setSheet({ mode, obligation });
    setReason('');
    setNote('');
    setDue(defaultDue(timeZone));
    setError('');
    setFailure(null);
  };
  const close = () => { if (!busy) setSheet(null); };
  /** Saves; true when saved. A failure keeps the sheet with the reason and reloads the board (BW-3, RV-MW-1). */
  const submit = async (): Promise<boolean> => {
    if (!sheet) return false;
    const dueIso = zonedToIso(due, timeZone);
    const problem = sheet.mode === 'no_reply' ? noReplyError(reason, note, isAr) : promiseError(dueIso, note, Date.now(), isAr);
    if (problem) { setError(problem); return false; }
    setError('');
    setBusy(true);
    try {
      if (sheet.mode === 'no_reply') await markNoReplyNeeded(sheet.obligation.id, reason as NoReplyReason, note.trim() || null);
      else await promiseAnswer(sheet.obligation.id, dueIso!, note.trim());
      setFailure(null);
      setSheet(null);
      await reload().catch(() => undefined);
      return true;
    } catch (reasonForFailure) {
      console.error('[response board] could not save', reasonForFailure);
      const detail = reasonForFailure instanceof Error ? reasonForFailure.message : String(reasonForFailure);
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, detail }));
      // A message a colleague already closed leaves the list behind the sheet.
      await reload().catch(() => undefined);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="my-work-section" aria-labelledby="my-work-messages">
      <div className="my-work-section__head">
        <h2 id="my-work-messages"><MessageCircle aria-hidden="true" />{t.messages} <Num className="my-work-section__count">{list.length}</Num></h2>
        {lateCount > 0 && <StatusChip tone="danger"><Num>{t.lateCount(lateCount)}</Num></StatusChip>}
      </div>
      {failures > 0 && failures !== closedFailure && (
        <FailureBanner message={t.messagesFailed} attempt={failures} onRetry={reload} onClose={() => setClosedFailure(failures)} />
      )}
      {!list.length ? <p className="my-work-section__empty">{t.messagesEmpty}</p> : (
        <ul className="my-work-list">
          {list.map((o) => {
            const late = isLate(o, now);
            const left = countdown(o.due_at, now);
            const conversation = o.chat_record_id
              ? () => openChatPopup(o.chat_record_id!, o.company_number.replace(/^waha:/, ''))
              : o.client_id ? () => onWhatsApp(o.client_id!, o.customer_phone) : null;
            const first = fullWhen(o.first_arrival_at, now, language, timeZone);
            const dueAt = fullWhen(o.due_at, now, language, timeZone);
            return (
              <li key={o.id} className={`my-work-card${late ? ' my-work-card--late' : ''}`} data-obligation={o.id}>
                <div className="my-work-card__text">
                  <div className="my-work-card__who">
                    <span className="my-work-card__name my-work-card__name--plain">{o.client_name || t.newContact}</span>
                    {o.customer_phone && <bdi dir="ltr" className="my-work-card__phone">{shownPhone(o.customer_phone)}</bdi>}
                  </div>
                  {o.preview && <p className="my-work-card__quote">“{o.preview}”</p>}
                  <div className="my-work-card__chips">
                    {left && (
                      <StatusChip tone={late ? 'danger' : 'sand'}>
                        <span className="my-work-chip-line"><Timer aria-hidden="true" /><Num>{late ? t.lateBy(left.label) : left.label}</Num></span>
                      </StatusChip>
                    )}
                    {o.outside_hours && <StatusChip tone="quiet">{t.outsideHours}</StatusChip>}
                    {o.messages > 1 && <StatusChip tone="quiet"><Num>{t.messageCount(o.messages)}</Num></StatusChip>}
                    {o.exception && <StatusChip tone="sand">{t.needsLink}</StatusChip>}
                    {o.coverage && t.coverage[o.coverage] && <StatusChip tone="quiet">{t.coverage[o.coverage]}</StatusChip>}
                  </div>
                  <p className="my-work-card__meta">
                    {first && <span>{t.firstMessage}<Num>{first}</Num></span>}
                    {dueAt && <span>{t.due}<Num>{dueAt}</Num></span>}
                    {(all || !o.mine) && (
                      <span>{t.responsible}{person(o.assigned_user_id)}{o.backup_user_id ? ` · ${t.backup}: ${person(o.backup_user_id)}` : ''}</span>
                    )}
                  </p>
                </div>
                <div className="my-work-card__actions">
                  {conversation && (
                    <Button tone={mainFirst && o.id === mainId ? 'main' : 'secondary'} icon={<icons.whatsapp />} onClick={conversation}>{t.openConversation}</Button>
                  )}
                  <Button tone="quiet" icon={<MessageSquareOff aria-hidden="true" />} aria-haspopup="dialog" onClick={() => open('no_reply', o)}>{t.noReply}</Button>
                  <Button
                    tone="quiet"
                    icon={<Timer aria-hidden="true" />}
                    aria-haspopup="dialog"
                    disabledReason={o.client_id ? undefined : t.linkFirst}
                    onClick={() => open('promise', o)}
                  >
                    {t.promise}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Overlay
        open={sheet !== null}
        onClose={close}
        title={sheet ? `${sheet.mode === 'no_reply' ? t.noReply : t.promiseTitle} · ${sheet.obligation.client_name || t.newContact}` : t.noReply}
        primary={{ label: t.save, onClick: async () => { await submit(); }, busy }}
        secondary={{ label: t.cancel, onClick: close }}
        closeBlocked={busy}
      >
        {sheet && (
          <div className="my-work-sheet">
            {failure && (
              <div className="my-work-sheet__part">
                <FailureBanner
                  message={t.saveFailed}
                  attempt={failure.attempt}
                  onRetry={async () => { if (!(await submit())) throw new Error(t.saveFailed); }}
                  onClose={() => setFailure(null)}
                />
                {failure.detail && <p className="my-work-sheet__error" data-testid="save-failure-detail">{failure.detail}</p>}
              </div>
            )}
            {sheet.mode === 'no_reply' ? (
              <div className="my-work-sheet__part">
                <h3>{t.reason}</h3>
                <ChoiceButtons
                  label={t.reason}
                  options={NO_REPLY_REASONS.map(([key, en, ar]) => ({ value: key, label: isAr ? ar : en }))}
                  value={reason}
                  onChange={(value) => { setReason(value as NoReplyReason); setError(''); }}
                />
              </div>
            ) : (
              <DateTimePicker
                label={timeZone === RIYADH_TIME_ZONE ? t.promiseBy : `${t.promiseBy} (${timeZone})`}
                value={due}
                onChange={(value) => { setDue(value); setError(''); }}
                from="00:00"
                to="23:30"
                step={30}
                confirmLabel={t.confirmTime}
              />
            )}
            <TextField
              label={sheet.mode === 'promise' ? t.promiseNote : t.note}
              value={note}
              maxLength={1000}
              onChange={(value) => { setNote(value); setError(''); }}
            />
            {error && <p className="my-work-sheet__error" role="alert">{error}</p>}
          </div>
        )}
      </Overlay>
    </section>
  );
}
