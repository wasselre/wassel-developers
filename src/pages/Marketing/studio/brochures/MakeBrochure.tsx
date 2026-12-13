/**
 * Make a brochure: one task with today's choices, beside an earlier brochure in the chosen style and page shape. The
 * page keeps what was chosen, so closing the task loses nothing, and the page starts the work after its cost question.
 */
import type { ReactNode } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { TextField } from '@/components/ui/standard/Field';
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import type { ProfileRow } from '@/lib/studioBrochures/client';
import { Status, useStudio } from '../../StudioWorkspace';
import { StudioCard, StudioColumns } from '../pieces';
import { deviceFor } from './BrochurePages';
import { Cover, useBrochureName } from './common';
import { PROFILE_STATUS, styleExample, type Listed } from './rows';

export interface BrochureChoices { project: string; profile: string; language: 'ar' | 'ar_en'; orientation: 'portrait' | 'landscape'; note: string }

export function ProjectPicker({ label, value, onChange }: { label: string; value: string; onChange: (id: string) => void }) {
  const s = useStudio();
  return <SearchPicker label={label} value={value} onChange={onChange} recentKey="marketing-brochure-project" placeholder={s.text('اختر المشروع', 'Choose the project')}
    searchPlaceholder={s.text('ابحث عن المشروع', 'Find the project')} options={s.data.projects.map((p) => ({ value: p.id, label: p.project_name }))} />;
}

/** Cards that each show what they choose; native radios, so the arrow keys move between them. */
function PictureChoice<T extends string>({ label, name, value, options, onChange }: {
  label: string; name: string; value: T; options: { value: T; title: string; text?: ReactNode; art: ReactNode }[]; onChange: (value: T) => void;
}) {
  return (
    <div className="broch-choices" data-choice={name} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className="broch-choice">
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span className="broch-choice__art" aria-hidden="true">{o.art}</span>
          <span className="broch-choice__words"><strong>{o.title}</strong>{o.text}</span>
        </label>
      ))}
    </div>
  );
}

export function MakeBrochure({ value, onChange, profiles, list, reason, busy, onMake, onClose }: {
  value: BrochureChoices;
  onChange: (patch: Partial<BrochureChoices>) => void;
  profiles: ProfileRow[];
  list: Listed[];
  reason?: string;
  busy: boolean;
  onMake: () => void;
  onClose: () => void;
}) {
  const s = useStudio(), { name } = useBrochureName();
  const standard = s.text('البروشور القياسي', 'The standard brochure');
  const styles = [
    { value: 'standard', title: standard, text: <small>{s.text('متاح دائمًا.', 'Always there.')}</small>, art: <Cover item={styleExample(list, null)} alt="" /> },
    ...profiles.map((p) => ({
      value: p.id, title: s.ar ? p.name_ar : p.name_en, art: <Cover item={styleExample(list, p.id)} alt="" />,
      text: <>{(s.ar ? p.summary_ar : p.summary_en) && <small>{s.ar ? p.summary_ar : p.summary_en}</small>}{p.status === 'draft' && <Status tone={PROFILE_STATUS.draft.tone}>{s.ar ? PROFILE_STATUS.draft.ar : PROFILE_STATUS.draft.en}</Status>}</>,
    })),
  ];
  const example = styleExample(list, value.profile === 'standard' ? null : value.profile, value.orientation);
  const step = (n: number, text: string) => <><span className="broch-step" aria-hidden="true">{n}</span>{text}</>;
  return (
    <TaskPage layout="form" title={s.text('اصنع بروشورًا', 'Make a brochure')} onClose={onClose}
      secondary={{ label: s.text('رجوع إلى البروشورات', 'Back to Brochures'), onClick: onClose }}
      primary={{ label: s.text('اصنع البروشور', 'Make the brochure'), onClick: onMake, busy, disabledReason: reason }}>
      <StudioColumns stickySide
        main={(
          <>
            <StudioCard level={2} title={step(1, s.text('المشروع واللغة', 'Project and language'))}>
              <div className="broch-pair">
                <ProjectPicker label={s.text('المشروع', 'The project')} value={value.project} onChange={(project) => onChange({ project })} />
                <div className="broch-field"><span className="broch-label" aria-hidden="true">{s.text('اللغة', 'Language')}</span>
                  <ChoiceButtons label={s.text('اللغة', 'Language')} value={value.language} onChange={(v) => onChange({ language: v === 'ar_en' ? 'ar_en' : 'ar' })}
                    options={[{ value: 'ar', label: s.text('عربي', 'Arabic') }, { value: 'ar_en', label: s.text('عربي وإنجليزي', 'Arabic and English') }]} /></div>
              </div>
            </StudioCard>
            <StudioCard level={2} title={step(2, s.text('الملف', 'The profile'))} help={{ topic: s.text('الملف', 'The profile'), text: <p>{s.text('الملف أسلوب كتابة وتصميم تعلّمه المصمم من مكتبتك. البروشور القياسي متاح دائمًا. ويطبع الغلاف الأخير بيانات تواصل الشركة، ولا يُرسل بروشور بدونها.', 'A profile is a way of writing and designing that the designer learned from your library. The standard brochure is always there. The back cover prints the company’s contact details, and no brochure is sent without them.')}</p> }}>
              <PictureChoice label={s.text('الملف', 'The profile')} name="broch-profile" value={value.profile} options={styles} onChange={(profile) => onChange({ profile })} />
            </StudioCard>
            <StudioCard level={2} title={step(3, s.text('شكل الصفحة والملاحظة', 'Page shape and note'))}>
              <div className="broch-pair">
                <div className="broch-field"><span className="broch-label" aria-hidden="true">{s.text('شكل الصفحة', 'Page shape')}</span>
                  <PictureChoice label={s.text('شكل الصفحة', 'Page shape')} name="broch-shape" value={value.orientation} onChange={(orientation) => onChange({ orientation })} options={[
                    { value: 'portrait', title: s.text('طولي', 'Portrait'), art: <span className="broch-shape" data-shape="portrait" /> },
                    { value: 'landscape', title: s.text('عرضي', 'Landscape'), art: <span className="broch-shape" data-shape="landscape" /> },
                  ]} /></div>
                <TextField textarea rows={4} maxLength={600} label={s.text('ملاحظة للكاتب (اختيارية)', 'A note for the writer (optional)')} value={value.note} onChange={(note) => onChange({ note })} />
              </div>
            </StudioCard>
          </>
        )}
        side={(
          <StudioCard level={2} title={s.text('مثال على الشكل', 'What it looks like')}>
            <p className="broch-quiet">{example
              ? s.text(`${name(example.row)}، صُنع بهذا الملف.`, `${name(example.row)}, made with this profile.`)
              : s.text('لم يُصنع بهذا الملف بروشور بهذا الشكل بعد.', 'No brochure in this shape was made with this profile yet.')}</p>
            <DevicePreview size="small" device={deviceFor(value.orientation)} label={s.text('مثال من بروشور سابق', 'An example from an earlier brochure')}>
              <PostPreview kind="document" account={{ name: example ? name(example.row) : s.text('بروشور', 'Brochure') }} emptyText={s.text('لا مثال بعد', 'No example yet')}
                media={example?.cover ? [{ type: 'image', url: example.cover, alt: s.text(`غلاف ${name(example.row)}`, `The cover of ${name(example.row)}`) }] : []} />
            </DevicePreview>
          </StudioCard>
        )}
      />
    </TaskPage>
  );
}
