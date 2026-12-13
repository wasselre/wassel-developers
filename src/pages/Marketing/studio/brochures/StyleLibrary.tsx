/**
 * The Style library: the uploaded brochures the designer learns from, the latest reading with the types it found, and
 * the brochure profiles made from them. Uploading, reading and drafting keep today's questions, limits and reasons.
 */
import { withRiyal } from '@/components/ui/standard/format';
import { useRef } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { TextField, Tick } from '@/components/ui/standard/Field';
import type { BrochureOverview, RunRow, TypeRow } from '@/lib/studioBrochures/client';
import { Status, useStudio } from '../../StudioWorkspace';
import { StudioCard, StudioColumns, StudioGrid } from '../pieces';
import { Cover, Note, useBrochureName, type BrochureDesk } from './common';
import { ProjectPicker } from './MakeBrochure';
import { brochuresText, pagesText, reasonText } from './reasons';
import { PROFILE_STATUS, RUN_STATUS, SOURCE_STATUS, styleExample, type Listed } from './rows';

export interface LibraryState {
  label: string; setLabel: (v: string) => void;
  picked: string[]; setPicked: (next: (cur: string[]) => string[]) => void;
  budget: string; setBudget: (v: string) => void;
  project: string; setProject: (id: string) => void;
}
export interface LibraryActions {
  upload: (files: FileList | null) => void;
  read: () => void;
  removeSource: (id: string) => void;
  cancelRun: (id: string) => void;
  draftProfile: (run: RunRow, type: TypeRow) => void;
  approveProfile: (id: string) => void;
  archiveProfile: (id: string) => void;
}

export function StyleLibrary({ overview: o, types, list, desk, state, act, blockedText, readReason, draftReason }: {
  overview: BrochureOverview; types: TypeRow[]; list: Listed[]; desk: BrochureDesk; state: LibraryState; act: LibraryActions;
  blockedText?: string; readReason?: string; draftReason?: string;
}) {
  return (
    <div className="broch-library">
      <StudioColumns
        main={<Sources overview={o} desk={desk} state={state} act={act} blockedText={blockedText} readReason={readReason} />}
        side={<LatestReading run={o.runs[0] ?? null} types={types.filter((t) => t.kind === 'writing')} desk={desk} state={state} act={act} draftReason={draftReason} />} />
      <Profiles overview={o} list={list} desk={desk} act={act} />
    </div>
  );
}

function Sources({ overview: o, desk, state, act, blockedText, readReason }: {
  overview: BrochureOverview; desk: BrochureDesk; state: LibraryState; act: LibraryActions; blockedText?: string; readReason?: string;
}) {
  const s = useStudio(), file = useRef<HTMLInputElement | null>(null);
  const { picked } = state;
  const topic = s.text('مكتبة البروشورات', 'The brochure library');
  return (
    <StudioCard level={2} title={topic} tools={o.sources.length > 0 && <bdi className="broch-count">{o.sources.length}</bdi>}
      help={{ topic, text: <p>{s.text('بروشورات شركات أخرى يتعلم منها المصمم طريقة الكتابة والتصميم فقط، لا كلماتها ولا هويتها.', "Other companies' brochures the designer learns from: the way they are written and designed only, never their words or brand.")}</p> }}>
      <div className="broch-line">
        <TextField id="broch-label" label={s.text('اسم الشركة صاحبة البروشور (اختياري)', "The brochure's company (optional)")} value={state.label} onChange={state.setLabel} />
        <input ref={file} type="file" accept="application/pdf" multiple hidden tabIndex={-1} aria-hidden="true" aria-label={s.text('ارفع ملفات PDF', 'Upload PDFs')}
          onChange={(e) => { act.upload(e.target.files); e.target.value = ''; }} />
        <Button tone="secondary" icon={<Upload aria-hidden="true" />} disabled={desk.busy} disabledReason={blockedText} onClick={() => file.current?.click()}>{s.text('ارفع ملفات PDF', 'Upload PDFs')}</Button>
      </div>
      {o.sources.length === 0
        ? <p className="broch-quiet">{s.text('المكتبة فارغة. ارفع بروشورين أو أكثر بصيغة PDF ليتعلم منها المصمم.', 'The library is empty. Upload two or more brochure PDFs for the designer to learn from.')}</p>
        : (
          <ul className="broch-sources">
            {o.sources.map((x) => {
              const who = `${x.company_label || s.text('بلا اسم', 'Unnamed')}${x.project_name ? ` · ${x.project_name}` : ''}`, st = SOURCE_STATUS[x.status];
              return (
                <li key={x.id}>
                  <Tick id={`broch-src-${x.id}`} label={<bdi>{who}</bdi>} description={pagesText(x.pages, s.ar)} disabled={x.status !== 'ready'} checked={picked.includes(x.id)}
                    onChange={(checked) => state.setPicked((cur) => (checked ? [...cur, x.id] : cur.filter((y) => y !== x.id)))} />
                  <Status tone={st.tone}>{s.ar ? st.ar : st.en}</Status>
                  <Button tone="quiet" disabled={desk.busy} aria-label={s.text(`أزل ${who} من المكتبة`, `Remove ${who} from the library`)}
                    onClick={() => desk.ask({
                      title: s.text('إزالة بروشور من المكتبة', 'Remove a brochure from the library'),
                      message: s.text(`لن يتعلم المصمم من «${who}» بعد الآن. ملفه يبقى في الملفات، وما تعلّمته القراءات السابقة يبقى.`, `The designer will no longer learn from "${who}". Its file stays in Files, and what earlier readings learned stays.`),
                      label: s.text('أزل من المكتبة', 'Remove from the library'),
                      run: () => act.removeSource(x.id),
                    })}>{s.text('إزالة', 'Remove')}</Button>
                  {x.status === 'failed' && <p className="broch-sources__why">{reasonText(x.error_kind, s.ar)}</p>}
                </li>
              );
            })}
          </ul>
        )}
      <div className="broch-line broch-line--read">
        <TextField id="broch-budget" inputMode="decimal" label={s.text('ميزانية القراءة بالريال', "The reading's budget in riyals")} value={state.budget} onChange={(v) => state.setBudget(v.replace(/[^0-9.]/g, ''))}
          hint={o.budget_max_sar != null ? <>{s.text('حتى ', 'Up to ')}<bdi>{withRiyal(o.budget_max_sar.toLocaleString('en-US'), s.ar ? 'ar' : 'en')}</bdi></> : undefined} />
        <Button tone="secondary" disabled={desk.busy} disabledReason={readReason} onClick={act.read}>{s.text('اقرأ ', 'Read ')}<bdi>{brochuresText(picked.length, s.ar)}</bdi></Button>
      </div>
    </StudioCard>
  );
}

function LatestReading({ run, types, desk, state, act, draftReason }: {
  run: RunRow | null; types: TypeRow[]; desk: BrochureDesk; state: LibraryState; act: LibraryActions; draftReason?: string;
}) {
  const s = useStudio();
  const st = run && RUN_STATUS[run.status];
  return (
    <StudioCard level={2} title={s.text('آخر قراءة', 'The latest reading')} tools={st && <Status tone={st.tone}>{s.ar ? st.ar : st.en}</Status>}>
      {!run && <p className="broch-quiet">{s.text('لا قراءة بعد. اختر بروشورين أو أكثر واقرأها، فتظهر أنواعها هنا.', 'No reading yet. Choose two or more brochures and read them; their types show here.')}</p>}
      {run?.status === 'failed' && <Note danger>{reasonText(run.error_kind, s.ar)}</Note>}
      {run && (run.status === 'queued' || run.status === 'reading') && <Button tone="secondary" disabled={desk.busy} onClick={() => act.cancelRun(run.id)}>{s.text('ألغِ القراءة', 'Cancel the reading')}</Button>}
      {run && types.length > 0 && (
        <>
          <ProjectPicker label={s.text('مشروع العينة', "The sample's project")} value={state.project} onChange={state.setProject} />
          {/* Every type waits for the same thing, so the reason is said once and each button points to it. */}
          {draftReason && <p id="broch-draft-why" className="broch-quiet">{draftReason}</p>}
          <ul className="broch-types">
            {types.map((t) => (
              <li key={t.id}>
                <div><strong>{s.ar ? t.name_ar : t.name_en}</strong><p>{s.ar ? t.definition_ar : t.definition_en}</p></div>
                <Button tone="secondary" disabled={desk.busy || Boolean(draftReason)} aria-describedby={draftReason ? 'broch-draft-why' : undefined}
                  aria-label={s.text(`أنشئ ملفًا من نوع ${t.name_ar}`, `Draft a profile of the type ${t.name_en}`)} onClick={() => act.draftProfile(run, t)}>{s.text('أنشئ ملفًا', 'Draft a profile')}</Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </StudioCard>
  );
}

function Profiles({ overview: o, list, desk, act }: { overview: BrochureOverview; list: Listed[]; desk: BrochureDesk; act: LibraryActions }) {
  const s = useStudio(), { name } = useBrochureName();
  return (
    <section aria-labelledby="broch-profiles" className="broch-profiles">
      <h2 id="broch-profiles">{s.text('ملفات البروشورات', 'Brochure profiles')}</h2>
      {o.profiles.length === 0 && <p className="broch-quiet">{s.text('لا ملفات بعد. البروشور القياسي متاح دائمًا، وتُنشأ الملفات من قراءة المكتبة.', 'No profiles yet. The standard brochure is always there; profiles come from reading the library.')}</p>}
      <StudioGrid>
        {o.profiles.map((p) => {
          const pname = s.ar ? p.name_ar : p.name_en, st = PROFILE_STATUS[p.status], example = styleExample(list, p.id);
          return (
            <StudioCard key={p.id} title={pname} tools={<Status tone={st.tone}>{s.ar ? st.ar : st.en}</Status>}
              foot={(
                <>
                  {desk.canRelease && p.status === 'draft' && <Button tone="secondary" disabled={desk.busy} aria-label={s.text(`اعتمد ملف ${pname}`, `Approve the profile ${pname}`)} onClick={() => act.approveProfile(p.id)}>{s.text('اعتمد الملف', 'Approve the profile')}</Button>}
                  <Button tone="quiet" disabled={desk.busy} disabledReason={p.status === 'building' ? s.text('يُؤرشف بعد أن يكتمل بناؤه.', 'It can be archived once it is drafted.') : undefined} aria-label={s.text(`أرشف ملف ${pname}`, `Archive the profile ${pname}`)}
                    onClick={() => desk.ask({
                      title: s.text('أرشفة ملف البروشور', 'Archive the brochure profile'),
                      message: s.text(`لن يظهر «${pname}» بين الملفات عند صنع بروشور. البروشورات التي صُنعت به تبقى.`, `"${pname}" will no longer be offered when making a brochure. Brochures made with it stay.`),
                      label: s.text('أرشف', 'Archive'),
                      run: () => act.archiveProfile(p.id),
                    })}>{s.text('أرشف', 'Archive')}</Button>
                </>
              )}>
              <div className="broch-profile">
                <span className="broch-profile__art"><Cover item={example} alt={example ? s.text(`غلاف ${name(example.row)}، صُنع بهذا الملف`, `The cover of ${name(example.row)}, made with this profile`) : undefined} /></span>
                {(p.summary_ar || p.summary_en) && <p>{s.ar ? p.summary_ar : p.summary_en}</p>}
              </div>
              {(p.status === 'failed' || (p.error_kind && p.status === 'draft')) && <Note danger>{reasonText(p.error_kind, s.ar)}</Note>}
            </StudioCard>
          );
        })}
      </StudioGrid>
    </section>
  );
}
