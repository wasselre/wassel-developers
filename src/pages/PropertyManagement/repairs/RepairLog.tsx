/**
 * Change 12: one log for the repair — its changes, photos and notes in time order — and one note box with the
 * audience chosen first (Internal / For tenant / For owner). Nothing is sent: a note is kept on the repair only.
 */
import { useContext, useState } from 'react';
import { PmApiContext, requestKey, type Row } from '@/lib/propertyManagement/api';
import { HISTORY_ACTIONS, word } from '@/lib/propertyManagement/labels';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { type StatusTone } from '@/components/ui/standard/Chips';
import { DataList } from '@/components/ui/standard/DataList';
import { TextField } from '@/components/ui/standard/Field';
import { ScreenState } from '@/components/ui/standard/States';
import { RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { usePmMemoryDraft } from '../designScope';
import { useAct, usePmLoad } from '../parts';
import { PmCard, pmMoment, usePmText } from '../standardPm';
import { repairsApi, type NoteAudience, type RepairNote } from './repairsApi';

type Kind = 'change' | 'photo' | NoteAudience;
type Line = { id: string; at: string; kind: Kind; text: string; by: string } & Record<string, unknown>;
const KIND_WORDS: Record<Kind, [string, string]> = {
  change: ['تغيير', 'Change'], photo: ['صورة', 'Photo'], internal: ['داخلي', 'Internal'], tenant: ['للمستأجر', 'For tenant'], owner: ['للمالك', 'For owner'],
};
const KIND_TONE: Record<Kind, StatusTone> = { change: 'quiet', photo: 'quiet', internal: 'quiet', tenant: 'sand', owner: 'sand' };
const AUDIENCE_HINT: Record<NoteAudience, [string, string]> = {
  internal: ['يراها فريق المكتب فقط.', 'Visible to the team only.'],
  tenant: ['تُحفظ في الطلب موجّهة للمستأجر. لا يراها المستأجر في التطبيق بعد ولا تُرسل له رسالة؛ أبلغه بنفسك.', 'Kept on the repair, addressed to the tenant. The tenant does not see it in the app yet and no message is sent; tell them yourself.'],
  owner: ['تُحفظ في الطلب موجّهة للمالك. لا يراها المالك في التطبيق بعد ولا تُرسل له رسالة؛ أبلغه بنفسك.', 'Kept on the repair, addressed to the owner. The owner does not see it in the app yet and no message is sent; tell them yourself.'],
};
interface Draft { audience: NoteAudience; body: string; key: string }

export function RepairLog({ id, row, historyAllowed = true, history, historyError, historyRetry }: { id: string; row: Row; historyAllowed?: boolean; history: Row[] | null; historyError: string; historyRetry: () => Promise<void> }) {
  const { t, isAr, language } = usePmText(), api = useContext(PmApiContext), notes = usePmLoad((client) => repairsApi(client).requestNotes(id), [id]),
    [draft, setDraft, clearDraft] = usePmMemoryDraft<Draft>('pm-repair-note:' + id, () => ({ audience: 'internal', body: '', key: requestKey() })),
    add = useAct(), [problem, setProblem] = useState(''), canNote = !!notes.data?.can.note;
  const actor = (value: unknown) => { const person = value as Row | null; return String((isAr ? person?.name : person?.name_en ?? person?.name) ?? '—'); };
  const lines: Line[] = [
    ...(history ?? []).map((e): Line => ({ id: 'h' + String(e.id), at: String(e.at ?? ''), kind: 'change', text: (HISTORY_ACTIONS[String(e.action)] ? word(HISTORY_ACTIONS, String(e.action), isAr) : t('تغيير مسجّل', 'Recorded change')) + (e.reason ? ' · ' + String(e.reason) : ''), by: actor(e.actor) })),
    ...((row.photos ?? []) as Row[]).map((p): Line => ({ id: 'p' + String(p.id), at: String(p.added_at ?? ''), kind: 'photo', text: String(p.name ?? '') + ' · ' + (p.item_key === 'after' ? t('بعد العمل', 'After work') : p.item_key === 'before' ? t('قبل العمل', 'Before work') : t('إثبات', 'Evidence')), by: '—' })),
    ...(notes.data?.notes ?? []).map((n: RepairNote): Line => ({ id: 'n' + n.id, at: n.at, kind: n.audience, text: n.body, by: actor(n.author) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const submit = async () => {
    const body = draft.body.trim();
    if (body.length < 1) { setProblem(t('اكتب الملاحظة أولاً.', 'Write the note first.')); return; }
    setProblem('');
    // The key changes only when the note is edited, so a retry after a dropped connection never adds it twice.
    await add.act(() => repairsApi(api).noteAdd(id, draft.audience, body, draft.key), () => { clearDraft(); void notes.reload(); });
  };
  const failure = [notes.error, historyError].filter(Boolean).join(' '), retryReads = async () => { await Promise.all([notes.error ? notes.retry() : undefined, historyError ? historyRetry() : undefined]); };
  return <PmCard title={t('سجل الطلب', 'Repair log')}>
    {canNote && <section className="pm-repairs__note-box" aria-label={t('كتابة ملاحظة', 'Write a note')}>
      <ChoiceButtons label={t('لمن الملاحظة', 'Who the note is for')} value={draft.audience} onChange={(audience) => setDraft((old) => ({ ...old, audience: audience as NoteAudience, key: requestKey() }))}
        options={(['internal', 'tenant', 'owner'] as NoteAudience[]).map((value) => ({ value, label: t(...KIND_WORDS[value]), disabled: add.busy }))} />
      <p className="pm-standard__note">{t(...AUDIENCE_HINT[draft.audience])}</p>
      <TextField label={t('الملاحظة', 'Note')} value={draft.body} onChange={(body) => { setProblem(''); setDraft((old) => ({ ...old, body, key: requestKey() })); }} textarea maxLength={2000} disabled={add.busy} error={problem || undefined} />
      {add.error && <RevealedFailureBanner placement="in-place" message={add.error} attempt={add.attempt} onRetry={submit} />}
      <div className="pm-standard__actions"><Button tone="secondary" busy={add.busy} result={add.saved ? 'saved' : undefined} onClick={() => { void submit(); }}>{t('إضافة إلى السجل', 'Add to log')}</Button></div>
    </section>}
    {!historyAllowed && <p className="pm-standard__note">{t('تغييرات الحالة لا تظهر هنا إلا لمن يملك صلاحية «عرض السجل».', 'Status changes show here only to whoever may view the history.')}</p>}
    {!notes.data && notes.error && <p className="pm-standard__note" role="status">{t('تعذرت قراءة الملاحظات؛ أعد المحاولة لتكتب ملاحظة.', 'The notes could not be read; try again to write a note.')}</p>}
    {failure && (history || notes.data) && <RevealedFailureBanner placement="in-place" message={failure + t(' ما قُرئ ظاهر.', ' What was read is shown.')} attempt={1} onRetry={retryReads} />}
    <ScreenState status={!history && !notes.data ? notes.loading || !historyError ? 'loading' : 'failed' : 'ready'} loading={{ variant: 'list' }} failed={{ message: failure, onRetry: retryReads }}>
      <DataList<Line> rows={lines} empty={{ text: failure ? t('لم يُقرأ جزء من السجل؛ أعد المحاولة أعلاه.', 'Part of the log could not be read; try again above.') : t('لا شيء في السجل بعد.', 'Nothing in the log yet.') }} columns={[
        { key: 'at', label: t('الوقت', 'Time'), kind: 'date', primary: true, phone: 'title', render: (l) => <span className="pm-repairs-log__one-line">{pmMoment(l.at, language)}</span> },
        { key: 'kind', label: t('النوع', 'Kind'), kind: 'status', phone: 'chip', value: (l) => ({ label: t(...KIND_WORDS[l.kind]), tone: KIND_TONE[l.kind] }) },
        { key: 'text', label: t('ما حدث', 'What happened'), kind: 'text', phone: 'fact', render: (l) => <span className="pm-standard__text">{l.text}</span> },
        { key: 'by', label: t('بواسطة', 'By'), kind: 'text', phone: 'fact', render: (l) => <span className="pm-repairs-log__one-line pm-repairs-log__by" title={l.by}>{l.by}</span> },
      ]} />
    </ScreenState>
  </PmCard>;
}
