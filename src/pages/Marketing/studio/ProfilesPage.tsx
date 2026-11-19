import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { MarketingSaveBar } from '../StandardControls';
import { useMarketingAction as useAct } from '../MarketingFeedback';
import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { useMarketingDraft, useMarketingFence, marketingFailure } from '../MarketingFeedback';
import { useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../MarketingFeedback';
import { MarketingSelect } from '../StandardControls';
import { MarketingButton } from '../StandardControls';
import { MarketingPageTitle } from '../StandardControls';
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Plus, X } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useWriterLive, writerAttentionText, type ProfileRow, type ProfileStatus, type ProfileVersion } from "@/lib/studioWriter/client";
import {
  POST_GOALS, WRITER_RULES, cleanProfileSpec, fillCompany, profilePiecesToLines, profileProblems,
  type ProfilePiece, type ProfileSample, type ProfileSpec,
} from "@/lib/studioWriter/core";
import { Status, StudioEmpty, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { PROFILES, StudioFilters, WriterViews, useLoad } from "./common";

const STATUS: Record<ProfileStatus, { ar: string; en: string; tone: string }> = {
  building: { ar: "يُبنى الآن", en: "Being drafted", tone: "purple" },
  draft: { ar: "ينتظر موافقتك", en: "Waiting for approval", tone: "attention" },
  approved: { ar: "معتمد", en: "Approved", tone: "success" },
  archived: { ar: "مؤرشف", en: "Archived", tone: "neutral" },
  failed: { ar: "تعثّر", en: "Failed", tone: "danger" },
};
type Section = "waiting" | "approved" | "archived";
const SECTION_OF: Record<ProfileStatus, Section> = { draft: "waiting", building: "waiting", failed: "waiting", approved: "approved", archived: "archived" };

const goalLabel = (g: string, ar: boolean) => { const x = POST_GOALS.find((p) => p.key === g); return x ? (ar ? x.label_ar : x.label_en) : g; };

/** Every writing profile, by what it needs from you. */
export function ProfilesPage() {
  const s = useStudio();
  const api = useWriterApi();
  const canMake = useHas("marketing", "studio.make");
  const profiles = useLoad(() => api.profiles());
  const versions = useLoad(async () => {
    const rows = await api.profiles();
    return api.currentVersions(rows.filter((p) => p.current_version > 0).map((p) => p.id));
  });
  useWriterLive(["mos_writing_profiles", "mos_writing_profile_versions"], () => { void profiles.reload(); void versions.reload(); });
  const list = profiles.data ?? [];
  const inSection = (k: Section) => list.filter((p) => SECTION_OF[p.status] === k);
  // Chips toggle as on the cards; until someone presses one, «تنتظر موافقتك» is on while anything waits.
  // None on shows every profile but the archived ones.
  const [asked, setAsked] = useState<Section[] | null>(null);
  const on: Section[] = asked ?? (inSection("waiting").length ? ["waiting"] : []);
  const shown = list.filter((p) => (on.length ? on.includes(SECTION_OF[p.status]) : SECTION_OF[p.status] !== "archived"));
  const labels: Record<Section, string> = { waiting: s.text("تنتظر موافقتك", "Waiting for you"), approved: s.text("معتمدة", "Approved"), archived: s.text("مؤرشفة", "Archived") };
  return (
    <>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("ملفات الكتابة", "Writing profiles")}</MarketingPageTitle>
          <p>{s.text("الملف طريقة كتابة واحدة. لا يكتب ملف بطاقة حتى يعتمده شخص.", "A profile is one way of writing. It writes no card until a person approves it.")}</p>
        </div>
        {canMake && <Link className="app-btn primary" to="/m/studio/learn"><Plus size={17} />{s.text("تعلّم من منشوراتنا", "Learn from our posts")}</Link>}
      </div>
      <WriterViews />
      <MarketingReadFeedback reads={[profiles, versions]} />
      {/* No status row over an empty list, as on the cards. */}
      {list.length > 0 && (
        <StudioFilters label={s.text("حالة الملفات", "The profiles' status")} on={on} onChange={setAsked} noun={PROFILES}
          filters={(["waiting", "approved", "archived"] as Section[]).map((k) => ({ key: k, label: labels[k], count: inSection(k).length }))}
          shown={shown.length} total={list.length} />
      )}
      {profiles.data && !shown.length && <StudioEmpty title={s.text("لا ملفات هنا", "No profiles here")} description={s.text("تعلّم ملفاً من منشورات الشركة، أو عدّل أحد الملفات الجاهزة.", "Learn a profile from the company's posts, or edit one of the starter profiles.")} />}
      <div className="app-grid cards">
        {shown.map((p) => <ProfileTile key={p.id} p={p} version={(versions.data ?? []).find((v) => v.profile_id === p.id && v.version === p.current_version)} />)}
      </div>
    </>
  );
}

function ProfileTile({ p, version: v }: { p: ProfileRow; version?: ProfileVersion }) {
  const s = useStudio();
  const passed = (v?.samples ?? []).filter((x) => !x.fact_issues.length && !x.shape_issues.length).length;
  return (
    <Link className="app-card clickable" to={`/m/studio/profiles/${p.id}`}>
      <div className="app-card-top">
        <span className="app-ref">{p.profile_no}</span>
        <Status tone={STATUS[p.status].tone}>{s.ar ? STATUS[p.status].ar : STATUS[p.status].en}</Status>
      </div>
      <strong className="app-card-title">{s.ar ? p.name_ar : p.name_en}</strong>
      <p className="app-muted">{v ? (s.ar ? v.spec.description_ar : v.spec.description_en) : p.error ?? s.text("يقرأ المنشورات ويكتب الملف…", "Reading the posts and drafting…")}</p>
      {v && <div className="sec-chips">{v.spec.job.goals_suited.slice(0, 3).map((g) => <span key={g}>{goalLabel(g, s.ar)}</span>)}</div>}
      <div className="app-card-footer">
        <span>{p.origin === "starter" ? s.text("ملف جاهز", "Starter") : s.text("من منشوراتنا", "From our posts")}</span>
        {v && v.samples.length > 0 && <span>{s.text(`${passed} من ${v.samples.length} عينات نجحت`, `${passed} of ${v.samples.length} samples passed`)}</span>}
      </div>
    </Link>
  );
}

/** One profile: what it writes, how it writes, and the decision. Every save is a new version. */
export function ProfilePage() {
  const s = useStudio();
  const api = useWriterApi();
  const { profileId = "" } = useParams();
  const q = useLoad(() => api.profile(profileId), [profileId]);
  const brand = useLoad(() => api.brand());
  useWriterLive(["mos_writing_profiles", "mos_writing_profile_versions"], () => void q.reload());
  const canMake = useHas("marketing", "studio.make");
  const canApprove = useHas("marketing", "studio.approve");
  const { busy, run, bind, feedback, notice, resultFor } = useAct();
  const undo = useOptionalUndo(), fence = useMarketingFence();
  const currentPermission = useRef(canMake); currentPermission.current = canMake;
  const profile = q.data?.profile;
  const current = q.data?.versions.find((v) => v.version === profile?.current_version) ?? null;
  const stored = current ? JSON.stringify(current.spec) : '';
  const version = `${profileId}:${profile?.current_version ?? ''}`;
  const [draft, setDraft, clearDraft] = useMarketingDraft<ProfileSpec | null>(`writing-profile:${profileId}`, current ? cleanProfileSpec(current.spec) : null, {
    ready: Boolean(current), canEdit: canMake && profile?.status !== 'building', version, clean: (value) => cleanProfileSpec(value),
  });
  const [project, setProject, clearProject] = useMarketingDraft(`writing-profile-project:${profileId}`, profile?.sample_project_id ?? '', {
    ready: Boolean(profile), canEdit: canMake, version, clean: (value) => typeof value === 'string' && s.data.projects.some((project) => project.id === value) ? value : '',
  });
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  useEffect(() => { setAcknowledged(null); }, [stored]);
  const problems = useMemo(() => (draft ? profileProblems(draft) : []), [draft]);
  const dirty = Boolean(draft && stored && JSON.stringify(draft) !== (acknowledged ?? JSON.stringify(cleanProfileSpec(JSON.parse(stored)))));
  const live = current?.samples_status === "queued" || current?.samples_status === "running" || profile?.status === "building";
  const company = brand.data?.name_ar || brand.data?.name_en || s.text("الشركة", "the company");
  return (
    <>{feedback}{notice}
      {!profile && <MarketingPageTitle>{s.text('ملف كتابة', 'Writing profile')}</MarketingPageTitle>}
      <Link className="app-back" to="/m/studio/profiles">
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />} {s.text("كل الملفات", "All profiles")}
      </Link>
      <MarketingReadFeedback reads={[q, brand]} />
      {profile && (
        <>
          <div className="app-section-head">
            <div>
              <span className="app-eyebrow">{profile.profile_no} · v{profile.current_version}{profile.approved_version ? ` · ${s.text("المعتمدة", "approved")} v${profile.approved_version}` : ""}</span>
              <MarketingPageTitle>{s.ar ? profile.name_ar : profile.name_en}</MarketingPageTitle>
              <div style={{ marginTop: 8 }}><Status tone={STATUS[profile.status].tone}>{s.ar ? STATUS[profile.status].ar : STATUS[profile.status].en}</Status></div>
            </div>
            <div className="app-actions">
              {canApprove && (profile.status === "draft" || (profile.status === "approved" && profile.approved_version !== profile.current_version)) && (
                <MarketingButton className={`app-btn${dirty || resultFor("studio/ProfilesPage.tsx:12819") ? "" : " primary"}`} disabled={busy || dirty || live || problems.length > 0} onClick={bind("studio/ProfilesPage.tsx:8559", async () => { await api.act("profile_approve", { profile_id: profile.id }); await q.reload(); }, s.text("اعتُمد الملف.", "Profile approved."), Boolean(busy || dirty || live || problems.length > 0))} busy={Boolean(busy)}>{s.text("اعتماد", "Approve")}</MarketingButton>
              )}
              {canMake && profile.status === "failed" && !profile.current_version && <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/ProfilesPage.tsx:8951", async () => { await api.act("profile_lifecycle", { profile_id: profile.id, op: "retry" }); await q.reload(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("أعد المحاولة", "Try again")}</MarketingButton>}
              {canMake && profile.status !== "archived" && profile.status !== "building" && <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/ProfilesPage.tsx:9311", async () => { await api.act("profile_lifecycle", { profile_id: profile.id, op: "archive" });
                undo?.show({ message: s.text('أُرشف ملف الكتابة.', 'Writing profile archived.'), duration: 5000, undo: async () => { if (!fence.current() || !currentPermission.current) throw new Error(marketingFailure(s.ar, true)); if (!await run(async () => { const latest = await api.profile(profile.id); if (latest?.profile.status !== 'archived' || !currentPermission.current) throw new Error('profile_changed'); await api.act('profile_lifecycle', { profile_id: profile.id, op: 'restore' }); await q.reload(); })) throw new Error('profile_restore_refused'); } }); await q.reload(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("أرشفة", "Archive")}</MarketingButton>}
              {canMake && profile.status === "archived" && <MarketingButton className="app-btn" disabled={busy} onClick={bind("studio/ProfilesPage.tsx:9631", async () => { await api.act("profile_lifecycle", { profile_id: profile.id, op: "restore" }); await q.reload(); }, undefined, Boolean(busy))} busy={Boolean(busy)}>{s.text("استعادة", "Restore")}</MarketingButton>}
            </div>
          </div>
          {profile.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{writerAttentionText(profile.error, s.ar)}</span></div>}
          {profile.status === "approved" && profile.approved_version !== profile.current_version && (
            <div className="app-notice">{s.text(`البطاقات تكتب بالنسخة ${profile.approved_version} حتى تعتمد هذه النسخة.`, `Cards write with version ${profile.approved_version} until you approve this one.`)}</div>
          )}
          {current && (
            <section className="app-card">
              <div className="app-card-top">
                <h3 className="app-panel-title">{s.text("ما كتبه هذا الملف", "What this profile wrote")}</h3>
                {current.samples_status === "failed" && <Status tone="danger">{s.text("تعثرت العينات", "The samples failed")}</Status>}
                {live && <Status tone="purple">{s.text("تُكتب العينات", "Writing the samples")}</Status>}
              </div>
              {current.samples_error && <p className="pa-issue">{writerAttentionText(current.samples_error, s.ar)}</p>}
              {current.samples.length > 0
                ? <div className="sec-samples">{current.samples.map((x, i) => <Sample key={i} s2={x} pieces={current.spec.design.pieces} />)}</div>
                : <p className="app-muted">{s.text("لا عينات بعد. اختر مشروعاً واكتب ثلاث عينات قبل الاعتماد.", "No samples yet. Choose a project and write three samples before approving.")}</p>}
              {canMake && (
                <div className="app-meta-row">
                  <MarketingSelect disabled={busy} label={s.text("مشروع العينات", "Sample project")} value={project} onChange={(e) => setProject(e.target.value)}><option value="">{s.text("اختر مشروعاً", "Choose a project")}</option>{s.data.projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}</MarketingSelect>
                  <MarketingButton className="app-btn" disabled={busy || !project || live} onClick={bind("studio/ProfilesPage.tsx:11849", async () => { await api.act("profile_samples", { profile_id: profile.id, project_id: project }); await q.reload(); }, undefined, Boolean(busy || !project || live))} busy={Boolean(busy)}>{s.text("اكتب العينات", "Write the samples")}</MarketingButton>
                </div>
              )}
            </section>
          )}
          {draft && <Editor revision={`${version}:${acknowledged ?? ""}`} spec={draft} canEdit={canMake && !busy && profile.status !== "building"} onEdit={setDraft} />}
          {canMake && (dirty || resultFor("studio/ProfilesPage.tsx:12819")) && draft && (
            <MarketingSaveBar>
              {problems.length > 0 && <span className="pa-issue">{s.text("أكمل الاسم والتعليمات قبل الحفظ.", "Finish the name and the guides before saving.")}</span>}
              <MarketingButton className="app-btn" disabled={busy} onClick={() => { if (current) { clearDraft(cleanProfileSpec(current.spec)); clearProject(profile?.sample_project_id ?? ''); } }} busy={Boolean(busy)}>{s.text("تراجع", "Discard")}</MarketingButton>
              <MarketingButton className="app-btn primary" disabled={busy || !dirty || problems.length > 0} result={resultFor("studio/ProfilesPage.tsx:12819")} onClick={bind("studio/ProfilesPage.tsx:12819", async () => { await api.act("profile_save", { profile_id: profile.id, spec: draft, sample_project_id: project || undefined }); clearDraft(draft); clearProject(project); setAcknowledged(JSON.stringify(draft)); await q.reload(); }, s.text("حُفظت نسخة جديدة.", "A new version was saved."), Boolean(busy || !dirty || problems.length > 0))} busy={Boolean(busy)}>{s.text("حفظ نسخة جديدة", "Save a new version")}</MarketingButton>
            </MarketingSaveBar>
          )}
          <section className="app-card">
            <h3 className="app-panel-title">{s.text("قواعد يكتب بها كل ملف", "The rules every profile writes under")}</h3>
            <p className="app-sidebar-note">{s.text("هذه تعليمات الكاتب نفسها. يضيف الملف قواعده ولا يلغي شيئاً منها.", "These are the writer's own instructions. A profile adds its rules and can drop none of these.")}</p>
            <ul className="sec-rules">{WRITER_RULES.map((r, i) => <li key={i}>{fillCompany(s.ar ? r.ar : r.en, company)}</li>)}</ul>
          </section>
        </>
      )}
    </>
  );
}

function Sample({ s2: x, pieces }: { s2: ProfileSample; pieces: { key: string; count_max: number }[] }) {
  const s = useStudio();
  const lines = profilePiecesToLines(pieces, x.words);
  const ok = !x.fact_issues.length && !x.shape_issues.length;
  return (
    <article className="sec-sample">
      <div className="app-card-top"><strong>{goalLabel(x.goal, s.ar)}</strong><Status tone={ok ? "success" : "attention"}>{ok ? s.text("نجحت", "Passed") : s.text("فيها ملاحظات", "Has issues")}</Status></div>
      <div className="sec-preview-art">
        <strong>{lines.headline}</strong>
        {lines.sub && <span>{lines.sub}</span>}
        {lines.benefits.length > 0 && <ul>{lines.benefits.map((b, i) => <li key={i}>{b}</li>)}</ul>}
      </div>
      <p className="sec-example">{x.words.caption}</p>
      {(s.ar ? x.fact_issues_ar ?? x.fact_issues : x.fact_issues).map((t, i) => <p key={i} className="pa-issue">{t}</p>)}
      {(s.ar ? x.shape_issues_ar ?? x.shape_issues : x.shape_issues).map((t, i) => <p key={i} className="app-muted">{t}</p>)}
      {(s.ar ? x.gap_ar || x.gap : x.gap) && <p className="app-muted">{s.ar ? x.gap_ar || x.gap : x.gap}</p>}
    </article>
  );
}

/** The profile as plain fields. English is what the writer reads; the Arabic is for the team and comes back after a save. */
function Editor({ spec, canEdit, onEdit, revision }: { spec: ProfileSpec; canEdit: boolean; onEdit: (s: ProfileSpec) => void; revision: string }) {
  const s = useStudio();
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
  const addPiece = () => set({ design: { ...spec.design, pieces: [...spec.design.pieces, { key: `piece_${spec.design.pieces.length + 1}`, label_en: "New piece", what: "", count_min: 0, count_max: 1, words_max: 8, required: false, patterns: [] }] } });
  return (
    <section className="app-card">
      <h3 className="app-panel-title">{s.text("الملف", "The profile")}</h3>
      <div className="app-fields">
        <Field label={s.text("الاسم بالعربية", "Name in Arabic")}><input readOnly={!canEdit} value={spec.name_ar} onChange={(e) => set({ name_ar: e.target.value })} /></Field>
        <Field label={s.text("الاسم بالإنجليزية", "Name in English")}><input readOnly={!canEdit} dir="ltr" value={spec.name_en} onChange={(e) => set({ name_en: e.target.value })} /></Field>
        <Field full label={s.text("الوصف بالعربية", "Description in Arabic")}><textarea rows={2} readOnly={!canEdit} value={spec.description_ar} onChange={(e) => set({ description_ar: e.target.value })} /></Field>
        <Field full label={s.text("الوصف بالإنجليزية", "Description in English")}><textarea rows={2} readOnly={!canEdit} dir="ltr" value={spec.description_en} onChange={(e) => set({ description_en: e.target.value })} /></Field>
        <div className="marketing-standard-field full"><MultiSelectField label={s.text('الأهداف التي يناسبها', 'Goals it suits')} value={spec.job.goals_suited} disabled={!canEdit} options={POST_GOALS.map((goal) => ({ value: goal.key, label: s.ar ? goal.label_ar : goal.label_en }))} onChange={(selected) => set({ job: { ...spec.job, goals_suited: selected as ProfileSpec['job']['goals_suited'] } })} /></div>
        <Field label={s.text("الدعوة الافتراضية", "Default call to action")}><input readOnly={!canEdit} maxLength={30} value={spec.job.default_cta} onChange={(e) => set({ job: { ...spec.job, default_cta: e.target.value } })} /></Field>
      </div>
      <h4>{s.text("قطع التصميم", "Pieces on the design")}</h4>
      {spec.design.pieces.map((p, i) => (
        <div className="sec-piece" key={i}>
          <div className="app-fields">
            <Field label={s.text("الاسم", "Label")}><input readOnly={!canEdit} value={s.ar ? p.label_ar ?? p.label_en : p.label_en} onChange={(e) => setPiece(i, s.ar ? { label_ar: e.target.value } : { label_en: e.target.value, label_ar: undefined })} /></Field>
            <Field label={s.text("أقصى عدد للأسطر", "Most lines")}><input readOnly={!canEdit} type="number" min={1} max={12} value={p.count_max} onChange={(e) => setPiece(i, { count_max: Number(e.target.value) })} /></Field>
            <Field label={s.text("كلمات في السطر", "Words per line")}><input readOnly={!canEdit} type="number" min={1} max={80} value={p.words_max} onChange={(e) => setPiece(i, { words_max: Number(e.target.value) })} /></Field>
            <Field full label={s.text("ماذا تفعل", "What it does")}><input readOnly={!canEdit} dir="ltr" value={p.what} onChange={(e) => setPiece(i, { what: e.target.value, what_ar: undefined })} /></Field>
          </div>
          {canEdit && <MarketingButton type="button" className="app-btn icon" aria-label={s.text("حذف القطعة", "Remove the piece")} onClick={() => removePiece(i)}><X size={15} /></MarketingButton>}
        </div>
      ))}
      {canEdit && <MarketingButton type="button" className="app-btn" onClick={addPiece}><Plus size={14} />{s.text("قطعة جديدة", "New piece")}</MarketingButton>}
      <details className="sec-advanced">
        <summary>{s.text("تعليمات الكاتب كاملة (بالإنجليزية)", "The writer's full instructions")}</summary>
        {s.ar && spec.design.guide_ar && <p className="sec-example">{spec.design.guide_ar}</p>}
        <Field full label={s.text("تعليمات التصميم", "Design guide")}><textarea rows={8} dir="ltr" readOnly={!canEdit} value={spec.design.guide} onChange={(e) => set({ design: { ...spec.design, guide: e.target.value, guide_ar: undefined } })} /></Field>
        {s.ar && spec.caption.guide_ar && <p className="sec-example">{spec.caption.guide_ar}</p>}
        <Field full label={s.text("تعليمات الكابشن", "Caption guide")}><textarea rows={6} dir="ltr" readOnly={!canEdit} value={spec.caption.guide} onChange={(e) => set({ caption: { ...spec.caption, guide: e.target.value, guide_ar: undefined } })} /></Field>
      </details>
    </section>
  );
}
