/** The brief's fields and the phone beside the words, shared by New card and the card's page. */
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { PenLine } from 'lucide-react';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { TextField } from '@/components/ui/standard/Field';
import { StandardLink } from '@/components/ui/standard/Link';
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import type { ProfileRow, ProfileVersion } from '@/lib/studioWriter/client';
import { profilePiecesToLines, type BrandCta, type CardBrief, type PostGoal, type ProfileSample } from '@/lib/studioWriter/core';
import { useStudio } from '../StudioWorkspace';
import type { CardPurpose } from './NewCardSave';
import { StudioCard, WordsArt, type StudioAccount } from './pieces';
import { typedDir } from './typedDir';
import './writer.css';

/**
 * What an action answered, in a block that is always there. Put straight before StudioColumns, a message that comes and
 * goes makes Chrome 159 rebuild the page's blocks and lose the size of everything in a container query.
 */
export const Said = ({ children }: { children: ReactNode }) => <div className="wr-said">{children}</div>;

interface Choice { value: string; title: string; text?: string }
/** One choice out of a few, as cards of equal size (P7.3): arrows move between them, as in the standard choice buttons. */
export function WriterChoiceCards({ label, value, options, onChange, disabled = false, large = false }: {
  label: string; value: string; options: Choice[]; onChange: (value: string) => void; disabled?: boolean; large?: boolean;
}) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const at = Math.max(options.findIndex((option) => option.value === value), 0);
  const move = (event: KeyboardEvent, index: number) => {
    const step = ['ArrowLeft', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowRight', 'ArrowUp'].includes(event.key) ? -1 : 0;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : index + step;
    const option = options[next];
    if (next === index || !option) return;
    event.preventDefault();
    buttons.current[next]?.focus();
    onChange(option.value);
  };
  return (
    <div className="wr-field">
      <span className="wr-label" aria-hidden="true">{label}</span>
      <div className={`wr-choices${large ? ' wr-choices--large' : ''}`} role="radiogroup" aria-label={label}>
        {options.map((option, index) => (
          <button key={option.value} ref={(element) => { buttons.current[index] = element; }} type="button" role="radio" aria-checked={option.value === value}
            disabled={disabled} tabIndex={index === at ? 0 : -1} className="wr-choice" onKeyDown={(event) => move(event, index)} onClick={() => onChange(option.value)}>
            <strong>{option.title}</strong>
            {option.text && <span>{option.text}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The version of a profile that writes cards: the approved one. */
const approvedVersion = (profile: ProfileRow | undefined, versions: readonly ProfileVersion[]) =>
  (profile ? versions.find((v) => v.profile_id === profile.id && v.version === profile.approved_version) : undefined);

/** The profile's own approved sample closest to this card: for its first goal, then without findings, then of its kind. */
export function approvedSample(profile: ProfileRow | undefined, versions: readonly ProfileVersion[], goal: string | undefined, purpose: CardPurpose): ProfileSample | null {
  const score = (x: ProfileSample) => (x.goal === goal ? 4 : 0) + (x.fact_issues.length + x.shape_issues.length ? 0 : 2) + (x.purpose === purpose ? 1 : 0);
  return [...approvedVersion(profile, versions)?.samples ?? []].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Where a card's words will be, while there are none. */
export function NoWords() {
  const s = useStudio();
  return <span className="wr-none"><PenLine aria-hidden="true" />{s.text('لا كلمات بعد', 'No words yet')}</span>;
}

export interface PhoneWords { headline?: string; sub?: string; benefits?: string[]; caption?: string }
/** One post in the phone, drawn as an Instagram post (Saad, 13 Dec 2026: Instagram first; a card names no platform): the company, the words as a picture, the caption and, on an ad, the card's own call to action: an organic post has no button. */
export function WriterPhone({ account, purpose, cta, words, label, caption, note }: {
  account: StudioAccount; purpose: CardPurpose; cta: string | null; words: PhoneWords; label: string; caption?: string; note: ReactNode;
}) {
  const s = useStudio();
  const any = Boolean(words.headline || words.sub || words.benefits?.length);
  return (
    <div className="wr-phone">
      <DevicePreview label={label} caption={caption}>
        <PostPreview platform="instagram" kind={purpose === 'paid' ? 'ad' : 'feed'} sponsored={purpose === 'paid'} format="4:5" account={account.account} caption={words.caption?.trim() || undefined} cta={purpose === 'paid' ? cta ?? undefined : undefined}
          emptyText={s.text('لا كلمات بعد', 'No words yet')}
          mediaSlot={any ? <WordsArt format="4:5" headline={words.headline} subline={words.sub} lines={words.benefits} logoUrl={account.account.avatarUrl} color={account.color} /> : undefined} />
      </DevicePreview>
      <p className="wr-phone__note">{note}</p>
    </div>
  );
}

/** The phone beside a brief: the post taking shape, with the chosen profile's own sample, always marked as a sample. */
export function BriefPhone({ account, brief, purpose, profiles, versions, versionsFailed }: {
  account: StudioAccount; brief: CardBrief; purpose: CardPurpose; profiles: ProfileRow[]; versions: ProfileVersion[] | null; versionsFailed: boolean;
}) {
  const s = useStudio();
  const profile = profiles.find((p) => p.id === brief.writing_profile_id);
  const sample = versions ? approvedSample(profile, versions, brief.goals[0], purpose) : null;
  const name = profile && (s.ar ? profile.name_ar : profile.name_en);
  const note = sample ? (s.ar ? <>نموذج معتمد من «<bdi>{name}</bdi>» كُتب لـ<bdi>{sample.project_name}</bdi>، وليس كلمات هذه البطاقة.</>
    : <>An approved sample of “<bdi>{name}</bdi>”, written for <bdi>{sample.project_name}</bdi>. These are not this card's words.</>)
    : !profile ? s.text('اختر ملف كتابة لترى نموذجاً من كلماته.', 'Choose a writing profile to see a sample of its words.')
    : versionsFailed ? s.text('تعذرت قراءة نموذج هذا الملف. لا يؤثر ذلك في البطاقة.', "This profile's sample could not be read. The card is not affected.")
    : !versions ? s.text('جارٍ قراءة النموذج…', 'Reading the sample…')
    : s.text('لا يوجد نموذج لهذا الملف بعد.', 'This profile has no sample yet.');
  return <WriterPhone account={account} purpose={purpose} cta={brief.cta} note={note} label={s.text('كيف سيظهر المنشور', 'How the post will look')}
    caption={sample ? s.text('معاينة · نموذج', 'Preview · Sample') : undefined}
    words={sample ? { ...profilePiecesToLines(approvedVersion(profile, versions ?? [])?.spec.design.pieces ?? [], sample.words), caption: sample.words.caption } : {}} />;
}

/** The brief's fields. New card puts its project field first; the card's page has its project in the head. */
export function BriefFields({ brief, purpose, set, setPurpose, goals, ctas, profiles, versions, ready, disabled, project }: {
  brief: CardBrief; purpose: CardPurpose; set: (patch: Partial<CardBrief>) => void; setPurpose: (purpose: CardPurpose) => void;
  goals: PostGoal[]; ctas: BrandCta[]; profiles: ProfileRow[]; versions: ProfileVersion[]; ready: boolean; disabled: boolean; project?: ReactNode;
}) {
  const s = useStudio();
  const usable = profiles.filter((p) => p.status === 'approved');
  const lost = ready && Boolean(brief.writing_profile_id) && !usable.some((p) => p.id === brief.writing_profile_id);
  const when = (p: ProfileRow) => { const spec = approvedVersion(p, versions)?.spec; return (s.ar ? spec?.description_ar || spec?.description_en : spec?.description_en || spec?.description_ar) || undefined; };
  const profileLabel = s.text('ملف الكتابة', 'Writing profile');
  const title = (p: ProfileRow) => `${p.profile_no} · ${s.ar ? p.name_ar : p.name_en}`;
  return (
    <fieldset className="wr-fieldset" disabled={disabled}>
      <StudioCard roomy level={2} title={s.text('المنشور', 'The post')}>
        {project}
        <WriterChoiceCards large label={s.text('النوع', 'Kind')} value={purpose} disabled={disabled} onChange={(value) => setPurpose(value === 'organic' ? 'organic' : 'paid')} options={[
          { value: 'paid', title: s.text('إعلان مدفوع', 'Paid ad') }, { value: 'organic', title: s.text('منشور عضوي', 'Organic post') },
        ]} />
        <MultiSelectField label={s.text('الأهداف (الأول يتقدم)', 'Goals (the first leads)')} value={brief.goals} disabled={disabled}
          options={goals.map((goal) => ({ value: goal.key, label: s.ar ? goal.label_ar : goal.label_en }))} onChange={(selected) => set({ goals: selected })} />
        {usable.length > 7
          ? <SelectField label={profileLabel} value={brief.writing_profile_id} disabled={disabled} options={usable.map((p) => ({ value: p.id, label: title(p) }))} onChange={(id) => set({ writing_profile_id: id })} />
          : usable.length > 0 && <WriterChoiceCards label={profileLabel} value={brief.writing_profile_id ?? ''} disabled={disabled} onChange={(id) => set({ writing_profile_id: id })}
            options={usable.map((p) => ({ value: p.id, title: title(p), text: when(p) }))} />}
        {lost && usable.length > 0 && <p className="wr-warn">{s.text('الملف المختار لم يعد معتمداً؛ اختر غيره.', 'The chosen profile is no longer approved; choose another.')}</p>}
        {ready && !usable.length && <p className="wr-line">{s.text('لا يوجد ملف معتمد بعد.', 'There is no approved profile yet.')} <StandardLink tap to="/m/studio/profiles">{s.text('اعتمد ملفاً من «ملفات الكتابة»', 'Approve one in Writing profiles')}</StandardLink></p>}
      </StudioCard>
      <StudioCard roomy level={2} title={s.text('تفاصيل للكاتب', 'Details for the writer')}>
        <SelectField label={s.text('الدعوة إلى الإجراء', 'Call to action')} value={brief.cta ?? ''} disabled={disabled} onChange={(cta) => set({ cta: cta || null })} options={[
          { value: '', label: s.text('بلا دعوة', 'None') },
          ...(brief.cta && !ctas.some((c) => (c.ar || c.en) === brief.cta) ? [{ value: brief.cta, label: brief.cta }] : []),
          ...ctas.map((c) => ({ value: c.ar || c.en, label: s.ar ? c.ar || c.en : c.en || c.ar })),
        ]} />
        <div className="wr-pair">
          <TextField textarea rows={2} dir={typedDir(brief.focus)} label={s.text('التركيز (اختياري)', 'Focus (optional)')} value={brief.focus ?? ''} maxLength={600} disabled={disabled} onChange={(focus) => set({ focus: focus || null })} />
          <TextField textarea rows={2} dir={typedDir(brief.writer_note)} label={s.text('ملاحظة للكاتب (اختياري)', 'A note for the writer (optional)')} value={brief.writer_note ?? ''} maxLength={600} disabled={disabled} onChange={(note) => set({ writer_note: note || null })} />
        </div>
      </StudioCard>
    </fieldset>
  );
}
