/** What the two views and the task of Brochures share: one brochure's words, its notes and its buttons. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, FileText, Info } from 'lucide-react';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { StandardLink } from '@/components/ui/standard/Link';
import type { BrochureOverview, BrochureRow } from '@/lib/studioBrochures/client';
import { Status, dateText, useStudio } from '../../StudioWorkspace';
import type { CountNoun } from '../common';
import { reasonText } from './reasons';
import { brochureActions, brochureStatus, ISSUE, type ActionKey, type Listed, type Rights } from './rows';

export const BROCHURES: CountNoun = { one: 'بروشور واحد', two: 'بروشوران', plural: 'بروشورات', none: 'لا بروشورات', en: ['brochure', 'brochures'] };

/** What the page gives its parts: who is looking, whether something runs, and the page's own handlers. */
export interface BrochureDesk extends Rights {
  busy: boolean;
  overview: BrochureOverview | null;
  /** Runs an action the person may use now, with the page's own question where it asks one. */
  run: (key: ActionKey, item: Listed) => void;
  ask: (ask: Ask) => void;
}
export interface Ask { title: string; message: ReactNode; label: string; run: () => void }

/** «بروشور مشروع الواحة رقم 1», as text for labels and as a title with its number kept in order. */
export function useBrochureName() {
  const s = useStudio();
  const name = (b: BrochureRow) => s.text(`بروشور ${s.projectName(b.project_id)} رقم ${b.brochure_no}`, `Brochure ${b.brochure_no} of ${s.projectName(b.project_id)}`);
  const title = (b: BrochureRow) => (
    <>{s.text('بروشور ', 'Brochure ')}{s.ar ? <>{s.projectName(b.project_id)} {'رقم\u00a0'}<bdi>{b.brochure_no}</bdi></> : <><bdi>{b.brochure_no}</bdi> of <bdi>{s.projectName(b.project_id)}</bdi></>}</>
  );
  return { name, title };
}

export function Note({ danger, children }: { danger?: boolean; children: ReactNode }) {
  const Icon = danger ? AlertCircle : Info;
  return <div className="broch-note" data-danger={danger || undefined} role={danger ? 'alert' : 'status'}><Icon aria-hidden="true" /><span>{children}</span></div>;
}

export function BrochureChip({ row }: { row: BrochureRow }) {
  const s = useStudio(), st = brochureStatus(row);
  return <Status tone={st.tone}>{s.ar ? st.ar : st.en}</Status>;
}

export function BrochureDate({ row }: { row: BrochureRow }) {
  const s = useStudio();
  return <p className="broch-quiet">{dateText(row.finished_at ?? row.created_at, s.ar, true).replace(/ (am|pm|ص|م)$/, '\u00a0$1')}{row.is_sample ? ` · ${s.text('نموذج ملف', 'Profile sample')}` : ''}</p>;
}

/** Why it failed, what was left out, why it is not sent, and where a released one went. Nothing when all is well. */
export function BrochureNotes({ row: b }: { row: BrochureRow }) {
  const s = useStudio();
  return (
    <>
      {/* A job being retried shows no error; a give-up shows what to do, never the worker's words. */}
      {b.status === 'failed' && <Note danger>{reasonText(b.error_kind, s.ar)}</Note>}
      {b.issues.length > 0 && (
        <ul className="broch-issues">
          {b.issues.map((i, k) => <li key={k}>{(ISSUE[i.kind] ?? [i.kind, i.kind])[s.ar ? 0 : 1]}{i.name_ar || i.name_en ? `: ${s.ar ? i.name_ar : i.name_en}` : ''}{i.note ? ` (${i.note})` : ''}</li>)}
        </ul>
      )}
      {b.blocked === 'no_contact' && <Note>{s.text('لا يُرسل: أضف بيانات التواصل في ملف الشركة ثم اصنعه من جديد.', 'Not sent: add the contact details in the company profile, then make it again.')}</Note>}
      {b.blocked === 'old_maker' && <Note>{s.text('صُنع بنسخة قديمة من المصمم، اصنعه من جديد', 'Made by an older designer; make it again')}</Note>}
      {b.released_at && <StandardLink tap className="broch-files" to={`/model/all_projects/${b.project_id}`}>{s.text(`صار ضمن ملفات ${s.projectName(b.project_id)}`, `Now in ${s.projectName(b.project_id)}'s files`)}</StandardLink>}
    </>
  );
}

/** An action's words, and its full name for a screen reader. */
export function useActionWords() {
  const s = useStudio(), { name } = useBrochureName();
  return (key: ActionKey, b: BrochureRow): { label: string; full: string } => {
    switch (key) {
      case 'release': return { label: s.text('اعتمد للإرسال', 'Release to send'), full: s.text(`اعتمد ${name(b)} للإرسال`, `Release ${name(b)} to send`) };
      case 'unrelease': return { label: s.text('أوقف الإرسال', 'Stop sending'), full: s.text(`أوقف إرسال ${name(b)}`, `Stop sending ${name(b)}`) };
      case 'again': return { label: s.text('اصنعه من جديد', 'Make it again'), full: s.text(`اصنع ${name(b)} من جديد`, `Make ${name(b)} again`) };
      case 'cancel': return { label: s.text('إلغاء', 'Cancel'), full: s.text(`ألغِ ${name(b)}`, `Cancel ${name(b)}`) };
      case 'pdf': return { label: s.text('افتح الملف', 'Open the PDF'), full: s.text(`افتح ملف ${name(b)}`, `Open the PDF of ${name(b)}`) };
    }
  };
}

export function ActionButton({ action, item, desk }: { action: ActionKey; item: Listed; desk: BrochureDesk }) {
  const words = useActionWords()(action, item.row);
  return (
    <Button tone="secondary" disabled={desk.busy} aria-label={words.full} icon={action === 'pdf' ? <FileText aria-hidden="true" /> : undefined} onClick={() => desk.run(action, item)}>
      {words.label}
    </Button>
  );
}

/** A card's one next step and the menu of everything else. */
export function BrochureButtons({ item, desk }: { item: Listed; desk: BrochureDesk }) {
  const s = useStudio(), words = useActionWords(), { name } = useBrochureName();
  const { next, rest } = brochureActions(item.row, desk);
  return (
    <>
      {next && <ActionButton action={next} item={item} desk={desk} />}
      {/* Two buttons share a narrow card, so the menu is its icon alone, named in full. */}
      <ActionsMenu compact ariaLabel={s.text(`إجراءات أخرى على ${name(item.row)}`, `More actions for ${name(item.row)}`)}
        items={rest.map(({ key, why }) => ({ key, label: words(key, item.row).label, onClick: () => desk.run(key, item), disabledReason: desk.busy ? s.text('انتظر اكتمال الإجراء الجاري.', 'Wait for the current action to finish.') : why?.[s.ar ? 0 : 1] }))} />
    </>
  );
}

/** A cover, or the page's own shape with the words that there is none yet. */
export function Cover({ item, alt }: { item: Listed | undefined; alt?: string }) {
  const s = useStudio(), { name } = useBrochureName();
  if (item?.cover) return <img src={item.cover} loading="lazy" alt={alt ?? s.text(`غلاف ${name(item.row)}`, `The cover of ${name(item.row)}`)} />;
  return <span className="broch-blank" data-shape={item?.row.orientation ?? 'portrait'}><FileText aria-hidden="true" /><span>{item && (item.row.status === 'failed' || item.row.status === 'cancelled') ? s.text('لا غلاف', 'No cover') : s.text('لا غلاف بعد', 'No cover yet')}</span></span>;
}

/** A link drawn as the standard button, for a step that is done on another page. */
export function LinkButton({ to, main, children }: { to: string; main?: boolean; children: ReactNode }) {
  return <Link to={to} className={`standard-button standard-button--${main ? 'main' : 'secondary'} broch-link-button`}><span className="standard-button__content"><span>{children}</span></span></Link>;
}
