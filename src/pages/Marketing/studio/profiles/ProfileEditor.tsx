/** The profile's own fields, as compact cards. English is what the writer reads; the Arabic is for the team and comes back after a save. */
import { useRef } from 'react';
import { FileText, ListOrdered, Plus, Rows3, Type, X } from 'lucide-react';
import { IconButton } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { POST_GOALS, type PostGoalKey, type ProfilePiece, type ProfileSpec } from '@/lib/studioWriter/core';
import { marketingFailure, useMarketingFence } from '../../MarketingFeedback';
import { MarketingButton } from '../../StandardControls';
import { useStudio } from '../../StudioWorkspace';
import { StudioCard } from '../pieces';
import { goalLabel } from './shared';
import { OpenLine } from './OpenLine';
import { typedDir } from '../typedDir';

export function ProfileEditor({ spec, mayEdit, canEdit, onEdit, revision }: {
  spec: ProfileSpec;
  /** The person may change this profile; without it the fields only read and nothing to press shows. */
  mayEdit: boolean;
  /** Changes are taken now: false while an action runs, so the buttons stay in place, greyed. */
  canEdit: boolean;
  onEdit: (s: ProfileSpec) => void;
  revision: string;
}) {
  const s = useStudio();
  const set = (patch: Partial<ProfileSpec>) => onEdit({ ...spec, ...patch });
  return (
    <>
      <StudioCard title={s.text('الأساسيات', 'Basics')} icon={<Type />}>
        <div className="wp-pair">
          <TextField label={s.text('الاسم بالعربية', 'Name in Arabic')} dir="rtl" readOnly={!canEdit} value={spec.name_ar} onChange={(v) => set({ name_ar: v })} />
          <TextField label={s.text('الاسم بالإنجليزية', 'Name in English')} dir="ltr" readOnly={!canEdit} value={spec.name_en} onChange={(v) => set({ name_en: v })} />
          <TextField label={s.text('الوصف بالعربية', 'Description in Arabic')} dir="rtl" textarea rows={3} readOnly={!canEdit} value={spec.description_ar} onChange={(v) => set({ description_ar: v })} />
          <TextField label={s.text('الوصف بالإنجليزية', 'Description in English')} dir="ltr" textarea rows={3} readOnly={!canEdit} value={spec.description_en} onChange={(v) => set({ description_en: v })} />
        </div>
      </StudioCard>
      <GoalsCard spec={spec} mayEdit={mayEdit} canEdit={canEdit} onEdit={set} />
      <PiecesCard spec={spec} mayEdit={mayEdit} canEdit={canEdit} onEdit={onEdit} revision={revision} />
      <OpenLine icon={<FileText />} title={s.text('تعليمات الكاتب كاملة (بالإنجليزية)', "The writer's full instructions")}
        startOpen={canEdit && ((spec.design.pieces.length > 0 && !spec.design.guide) || !spec.caption.guide)}>
        <div className="wp-pair">
          <div>
            {s.ar && spec.design.guide_ar && <p className="wp-guide">{spec.design.guide_ar}</p>}
            <TextField label={s.text('تعليمات التصميم', 'Design guide')} textarea rows={10} dir="ltr" readOnly={!canEdit} value={spec.design.guide} onChange={(v) => set({ design: { ...spec.design, guide: v, guide_ar: undefined } })} />
          </div>
          <div>
            {s.ar && spec.caption.guide_ar && <p className="wp-guide">{spec.caption.guide_ar}</p>}
            <TextField label={s.text('تعليمات الكابشن', 'Caption guide')} textarea rows={10} dir="ltr" readOnly={!canEdit} value={spec.caption.guide} onChange={(v) => set({ caption: { ...spec.caption, guide: v, guide_ar: undefined } })} />
          </div>
        </div>
      </OpenLine>
    </>
  );
}

/** The goals in the order they were chosen (the first leads), beside the call to action a paid post starts with. */
function GoalsCard({ spec, mayEdit, canEdit, onEdit }: { spec: ProfileSpec; mayEdit: boolean; canEdit: boolean; onEdit: (patch: Partial<ProfileSpec>) => void }) {
  const s = useStudio();
  const goals = spec.job.goals_suited;
  const left = POST_GOALS.filter((g) => !goals.includes(g.key));
  const setGoals = (next: PostGoalKey[]) => onEdit({ job: { ...spec.job, goals_suited: next } });
  return (
    <StudioCard title={s.text('الأهداف والدعوة', 'Goals and call to action')} icon={<ListOrdered />}>
      <div className="wp-pair">
        {mayEdit && <SearchPicker label={s.text('الأهداف التي يناسبها', 'Goals it suits')} value="" noRecent disabled={!canEdit || !left.length}
          placeholder={left.length ? s.text('إضافة هدف', 'Add a goal') : s.text('كل الأهداف مختارة', 'Every goal is chosen')}
          options={left.map((g) => ({ value: g.key, label: s.ar ? g.label_ar : g.label_en }))}
          onChange={(next) => { const goal = left.find((g) => g.key === next); if (canEdit && goal) setGoals([...goals, goal.key]); }} />}
        <TextField label={s.text('الدعوة الافتراضية', 'Default call to action')} dir={typedDir(spec.job.default_cta)} readOnly={!canEdit} maxLength={30} value={spec.job.default_cta} onChange={(v) => onEdit({ job: { ...spec.job, default_cta: v } })} />
      </div>
      {goals.length > 0 ? (
        <ol className="wp-goals" aria-label={s.text('الأهداف بالترتيب', 'Goals in order')}>
          {goals.map((g, i) => (
            <li key={g}>
              <span className="wp-mark" aria-hidden="true">{i + 1}</span>
              <span className="wp-goals__name">{goalLabel(g, s.ar)}</span>
              {mayEdit && <IconButton disabled={!canEdit} label={s.text(`إزالة ${goalLabel(g, true)}`, `Remove ${goalLabel(g, false)}`)} icon={<X />} onClick={() => setGoals(goals.filter((k) => k !== g))} />}
            </li>
          ))}
        </ol>
      ) : <p className="wp-line">{s.text('لا أهداف بعد.', 'No goals yet.')}</p>}
    </StudioCard>
  );
}

/** The pieces as one table: the column names once above, every piece a row. On a phone each piece is a card with its labels. */
function PiecesCard({ spec, mayEdit, canEdit, onEdit, revision }: { spec: ProfileSpec; mayEdit: boolean; canEdit: boolean; onEdit: (s: ProfileSpec) => void; revision: string }) {
  const s = useStudio();
  const phone = useNarrowScreen();
  const set = (patch: Partial<ProfileSpec>) => onEdit({ ...spec, ...patch });
  const setPiece = (i: number, patch: Partial<ProfilePiece>) => set({ design: { ...spec.design, pieces: spec.design.pieces.map((p, k) => (k === i ? { ...p, ...patch } : p)) } });
  const undo = useOptionalUndo(), fence = useMarketingFence();
  const current = useRef({ spec, canEdit, onEdit, revision }); current.current = { spec, canEdit, onEdit, revision };
  const removePiece = (i: number) => {
    if (!fence.current() || !canEdit) return;
    const pieces = spec.design.pieces, next = pieces.filter((_, k) => k !== i);
    set({ design: { ...spec.design, pieces: next } });
    undo?.show({ message: s.text('أُزيلت القطعة من التغييرات.', 'Piece removed from your changes.'), duration: 5000, undo: () => {
      const latest = current.current;
      if (!fence.current() || !latest.canEdit || latest.revision !== revision || JSON.stringify(latest.spec.design.pieces) !== JSON.stringify(next)) throw new Error(marketingFailure(s.ar, true));
      latest.onEdit({ ...latest.spec, design: { ...latest.spec.design, pieces } });
    } });
  };
  const addPiece = () => set({ design: { ...spec.design, pieces: [...spec.design.pieces, { key: `piece_${spec.design.pieces.length + 1}`, label_en: 'New piece', what: '', count_min: 0, count_max: 1, words_max: 8, required: false, patterns: [] }] } });
  const label = s.text('الاسم', 'Label'), most = s.text('أقصى عدد للأسطر', 'Most lines'), words = s.text('كلمات في السطر', 'Words per line'), what = s.text('ماذا تفعل', 'What it does');
  return (
    <StudioCard title={s.text('قطع التصميم', 'Pieces on the design')} icon={<Rows3 />}
      tools={mayEdit && <MarketingButton type="button" disabled={!canEdit} onClick={addPiece}><Plus size={20} />{s.text('قطعة جديدة', 'New piece')}</MarketingButton>}>
      {spec.design.pieces.length > 0 ? (
        <div className="wp-pieces" data-tools={mayEdit || undefined}>
          {!phone && <div className="wp-pieces__head" aria-hidden="true"><span>{label}</span><span>{most}</span><span>{words}</span><span>{what}</span></div>}
          {spec.design.pieces.map((p, i) => (
            // `sec-piece` stays as the name the rendered checks find a piece by.
            <div className="sec-piece wp-piece" key={i} role="group" aria-label={(s.ar ? p.label_ar ?? p.label_en : p.label_en) || label}>
              <TextField hideLabel={!phone} label={label} dir={typedDir(s.ar ? p.label_ar ?? p.label_en : p.label_en)} readOnly={!canEdit} value={s.ar ? p.label_ar ?? p.label_en : p.label_en} onChange={(v) => setPiece(i, s.ar ? { label_ar: v } : { label_en: v, label_ar: undefined })} />
              <TextField hideLabel={!phone} label={most} type="number" min={1} max={12} readOnly={!canEdit} value={String(p.count_max)} onChange={(v) => setPiece(i, { count_max: Number(v) })} />
              <TextField hideLabel={!phone} label={words} type="number" min={1} max={80} readOnly={!canEdit} value={String(p.words_max)} onChange={(v) => setPiece(i, { words_max: Number(v) })} />
              {/* A long sentence ends in «…»; the whole of it shows on hover and while it is edited (P13.S5.7). */}
              <div className="wp-piece__what" title={p.what || undefined}>
                <TextField hideLabel={!phone} label={what} dir="ltr" readOnly={!canEdit} value={p.what} onChange={(v) => setPiece(i, { what: v, what_ar: undefined })} />
              </div>
              {mayEdit && <IconButton className="wp-piece__remove" disabled={!canEdit} label={s.text('حذف القطعة', 'Remove the piece')} icon={<X />} onClick={() => removePiece(i)} />}
            </div>
          ))}
        </div>
      ) : <p className="wp-line">{s.text('لا قطع بعد.', 'No pieces yet.')}</p>}
    </StudioCard>
  );
}
