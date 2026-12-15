import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, MessageSquareText, ShieldCheck } from 'lucide-react';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import type { OverlayAction } from '@/components/ui/standard/Overlay';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { useHas } from '@/lib/access/useAccess';
import { useWriterLive, writerAttentionText, type ProfileStatus } from '@/lib/studioWriter/client';
import { WRITER_RULES, cleanProfileSpec, fillCompany, profileProblems, type ProfileSpec } from '@/lib/studioWriter/core';
import {
  marketingFailure, MarketingReadFeedback, useMarketingAction as useAct, useMarketingDraft, useMarketingFence, useMarketingWriterApi as useWriterApi,
} from '../MarketingFeedback';
import { MarketingPageHead } from '../MarketingPageHead';
import { MarketingButton, MarketingSaveBar } from '../StandardControls';
import { Status, StudioEmpty, useStudio } from '../StudioWorkspace';
import { countText, PROFILES, StudioFilters, WriterViewSwitch, useLoad, type CountNoun } from './common';
import { StudioCard, StudioColumns, useStudioAccount } from './pieces';
import { OpenLine } from './profiles/OpenLine';
import { ProfileEditor } from './profiles/ProfileEditor';
import { ProfileTile } from './profiles/ProfileTile';
import { SampleViewer } from './profiles/SampleViewer';
import { samplesText, STATUS } from './profiles/shared';
import './profiles.css';
import { useMarketingClient } from '@/lib/marketingClients';

type Section = 'waiting' | 'approved' | 'archived';
const SECTION_OF: Record<ProfileStatus, Section> = { draft: 'waiting', building: 'waiting', failed: 'waiting', approved: 'approved', archived: 'archived' };
const RULES: CountNoun = { one: 'قاعدة واحدة', two: 'قاعدتان', plural: 'قواعد', none: 'لا قواعد', en: ['rule', 'rules'] };

/** Every writing profile, by what it needs from you. */
export function ProfilesPage() {
  const s = useStudio();
  const api = useWriterApi();
  const account = useStudioAccount();
  const navigate = useNavigate();
  const canMake = useHas("marketing", "studio.make");
  const { clientId } = useMarketingClient();
  const profiles = useLoad(() => api.profiles(clientId), [clientId]);
  const versions = useLoad(async () => {
    const rows = await api.profiles(clientId);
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
  const versionOf = (id: string, version: number) => (versions.data ?? []).find((v) => v.profile_id === id && v.version === version);
  const tiles = (
    // `app-grid cards` stay as the names the rendered checks count the tiles by; the layout is .wp-tiles.
    <div className="app-grid cards wp-tiles">
      {shown.map((p) => <ProfileTile key={p.id} p={p} version={versionOf(p.id, p.current_version)} color={account.color} />)}
    </div>
  );
  // The first profile on the list that waits for a decision, with its samples open beside it (P13.S6.1).
  const waiting = shown.find((p) => p.status === 'draft' && versionOf(p.id, p.current_version)?.samples.length);
  const open = waiting && versionOf(waiting.id, waiting.current_version);
  return (
    <>
      <div className="wp-top"><MarketingPageHead title={s.text('ملفات الكتابة', 'Writing profiles')} views={<WriterViewSwitch />}
        help={s.text('الملف طريقة كتابة واحدة. لا يكتب ملف بطاقة حتى يعتمده شخص.', 'A profile is one way of writing. It writes no card until a person approves it.')}
        primary={canMake ? { label: s.text('تعلّم من منشوراتنا', 'Learn from our posts'), onClick: () => navigate('/m/studio/learn') } : undefined} /></div>
      <MarketingReadFeedback reads={[profiles, versions]} />
      {/* No status row over an empty list, as on the cards. */}
      {list.length > 0 && (
        <StudioFilters label={s.text('حالة الملفات', "The profiles' status")} on={on} onChange={setAsked} noun={PROFILES}
          filters={(['waiting', 'approved', 'archived'] as Section[]).map((k) => ({ key: k, label: labels[k], count: inSection(k).length }))}
          shown={shown.length} total={list.length} />
      )}
      {profiles.data && !shown.length && <StudioEmpty title={s.text('لا ملفات هنا', 'No profiles here')} description={s.text('تعلّم ملفاً من منشورات الشركة، أو عدّل أحد الملفات الجاهزة.', "Learn a profile from the company's posts, or edit one of the starter profiles.")} />}
      {waiting && open ? (
        <StudioColumns className="wp-cols" main={tiles} side={(
          <StudioCard className="wp-side" title={s.text(`ما كتبه «${waiting.name_ar}»`, `What ${waiting.name_en} wrote`)} icon={<MessageSquareText />}
            foot={<Link className="app-btn wp-wide" to={`/m/studio/profiles/${waiting.id}`}>{s.text('راجع الملف وقرّر', 'Review the profile')}</Link>}>
            <SampleViewer key={`${waiting.id}:${open.version}:${open.created_at}`} samples={open.samples} pieces={open.spec.design.pieces} cta={open.spec.job.default_cta} account={account} emptyText="" />
          </StudioCard>
        )} />
      ) : tiles}
    </>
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
  const account = useStudioAccount(), phone = useNarrowScreen();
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
  const wrote = resultFor("studio/ProfilesPage.tsx:12819");
  const canDecide = canApprove && profile && (profile.status === "draft" || (profile.status === "approved" && profile.approved_version !== profile.current_version));
  // Why Approve waits, said under it (W7).
  const approveWaits = live ? s.text("تُكتب العينات الآن.", "The samples are being written.") : dirty ? s.text("احفظ تغييراتك أولاً.", "Save your changes first.")
    : problems.length ? s.text("أكمل الاسم والتعليمات أولاً.", "Finish the name and the guides first.") : undefined;
  const approve = bind("studio/ProfilesPage.tsx:8559", async () => { await api.act("profile_approve", { profile_id: profile!.id }); await q.reload(); }, s.text("اعتُمد الملف.", "Profile approved."), Boolean(!canDecide || busy || dirty || live || problems.length > 0));
  const canRetry = Boolean(canMake && profile?.status === "failed" && !profile.current_version);
  const retry = bind("studio/ProfilesPage.tsx:8951", async () => { await api.act("profile_lifecycle", { profile_id: profile!.id, op: "retry" }); await q.reload(); }, undefined, Boolean(busy || !canRetry));
  const canArchive = Boolean(canMake && profile && profile.status !== "archived" && profile.status !== "building");
  const archive = bind("studio/ProfilesPage.tsx:9311", async () => { await api.act("profile_lifecycle", { profile_id: profile!.id, op: "archive" });
    undo?.show({ message: s.text('أُرشف ملف الكتابة.', 'Writing profile archived.'), duration: 5000, undo: async () => { if (!fence.current() || !currentPermission.current) throw new Error(marketingFailure(s.ar, true)); if (!await run(async () => { const latest = await api.profile(profile!.id); if (latest?.profile.status !== 'archived' || !currentPermission.current) throw new Error('profile_changed'); await api.act('profile_lifecycle', { profile_id: profile!.id, op: 'restore' }); await q.reload(); })) throw new Error('profile_restore_refused'); } }); await q.reload(); }, undefined, Boolean(busy || !canArchive));
  const canRestore = Boolean(canMake && profile?.status === "archived");
  const restore = bind("studio/ProfilesPage.tsx:9631", async () => { await api.act("profile_lifecycle", { profile_id: profile!.id, op: "restore" }); await q.reload(); }, undefined, Boolean(busy || !canRestore));
  const waits = busy ? s.text("انتظر حتى يكتمل ما بدأته.", "Wait for what you started to finish.") : undefined;
  // Without studio.make there is no menu at all; an action that can't be used yet stays listed with its reason (P1.5).
  const actions: ActionsMenuItem[] = !canMake || !profile ? [] : [
    ...(profile.status === "archived" ? [{ key: "restore", label: s.text("استعادة", "Restore"), onClick: () => void restore(), disabledReason: waits }]
      : [{ key: "archive", label: s.text("أرشفة", "Archive"), onClick: () => void archive(), disabledReason: profile.status === "building" ? s.text("يُبنى الملف الآن.", "The profile is being drafted.") : waits }]),
  ];
  const save = bind("studio/ProfilesPage.tsx:12819", async () => { await api.act("profile_save", { profile_id: profile!.id, spec: draft, sample_project_id: project || undefined }); clearDraft(draft); clearProject(project); setAcknowledged(JSON.stringify(draft)); await q.reload(); }, s.text("حُفظت نسخة جديدة.", "A new version was saved."), Boolean(busy || !dirty || problems.length > 0));
  const discard = () => { if (!busy && current) { clearDraft(cleanProfileSpec(current.spec)); clearProject(profile?.sample_project_id ?? ''); } };
  const saveWaits = problems.length ? s.text("أكمل الاسم والتعليمات قبل الحفظ.", "Finish the name and the guides before saving.") : undefined;
  const saving = Boolean(canMake && (dirty || wrote) && draft);
  const decide: OverlayAction | undefined = canDecide ? { label: s.text("اعتماد", "Approve"), onClick: async () => { await approve(); }, busy, disabledReason: approveWaits } : undefined;
  // A draft that failed has one useful next step, so it leads the page instead of waiting in the menu (P13.S1).
  const again: OverlayAction | undefined = canRetry ? { label: s.text("أعد المحاولة", "Try again"), onClick: async () => { await retry(); }, busy } : undefined;
  // A phone has one bottom bar (P13.S9.2): while there are changes it holds Save, and the rest waits in its menu.
  const phoneSaves = phone && saving;
  const head: { primary?: OverlayAction; secondary?: OverlayAction; menu: ActionsMenuItem[] } = phoneSaves
    ? { primary: { label: s.text("حفظ نسخة جديدة", "Save a new version"), onClick: async () => { await save(); }, busy, result: wrote, disabledReason: saveWaits },
      menu: [{ key: "discard", label: s.text("تراجع عن التغييرات", "Discard the changes"), onClick: discard, disabledReason: waits },
        ...(decide ? [{ key: "approve", label: decide.label, onClick: () => void approve(), disabledReason: approveWaits ?? waits }] : []), ...actions] }
    : { ...(saving ? { secondary: decide } : { primary: decide ?? again }), menu: actions };
  // The version the cards write with stays in view beside the name, on a phone too.
  const versionText = profile ? [s.text(`ملف ${profile.profile_no}`, `Profile ${profile.profile_no}`),
    ...(profile.current_version ? [s.text(`النسخة ${profile.current_version}`, `Version ${profile.current_version}`)] : []),
    ...(profile.approved_version ? [s.text(`المعتمدة ${profile.approved_version}`, `Approved version ${profile.approved_version}`)] : [])].join(" · ") : undefined;
  // An approved profile opened at a newer version says what that version waits for; the line beside it names the approved one.
  const said = profile && (profile.status === "approved" && profile.approved_version !== profile.current_version ? STATUS.draft : STATUS[profile.status]);
  const projects = s.data.projects.map((p) => ({ value: p.id, label: p.project_name }));
  const rules = countText(WRITER_RULES.length, RULES, s.ar);
  // The way back, at the start of the head's row (P13.F4).
  const back = (
    <Link className="app-back wp-back" to="/m/studio/profiles" aria-label={s.text("كل الملفات", "All profiles")} title={s.text("كل الملفات", "All profiles")}>
      {s.ar ? <ArrowRight size={20} aria-hidden="true" /> : <ArrowLeft size={20} aria-hidden="true" />}
    </Link>
  );
  return (
    <>
      {/* Always there, so a message never lands as a loose chip before the columns (see .wp-said). */}
      <div className="wp-said">{feedback}{notice}</div>
      <div className="wp-top">
        {profile
          ? <MarketingPageHead back={back} title={s.ar ? profile.name_ar : profile.name_en} kind={versionText} {...head}
              tags={[{ key: "status", label: s.ar ? said!.ar : said!.en, tone: said!.tone === "success" ? "success" : said!.tone === "danger" ? "danger" : said!.tone === "neutral" ? "quiet" : "sand" }]} />
          : <MarketingPageHead back={back} title={s.text('ملف كتابة', 'Writing profile')} />}
      </div>
      <MarketingReadFeedback reads={[q, brand]} />
      {profile && (
        <div className="wp-page">
          {profile.error && <p className="wp-note wp-note--danger" role="alert"><AlertCircle aria-hidden="true" /><span>{writerAttentionText(profile.error, s.ar)}</span></p>}
          {profile.status === "approved" && profile.approved_version !== profile.current_version && (
            <p className="wp-note">{s.text(`البطاقات تكتب بالنسخة ${profile.approved_version} حتى تعتمد هذه النسخة.`, `Cards write with version ${profile.approved_version} until you approve this one.`)}</p>
          )}
          {!current && profile.status === "building" && <StudioCard><EmptyLine message={s.text("يقرأ المنشورات ويكتب الملف…", "Reading the posts and drafting…")} /></StudioCard>}
          {current && (
            <StudioColumns className="wp-cols"
              main={draft && <ProfileEditor key={profile.id} revision={`${version}:${acknowledged ?? ""}`} spec={draft} mayEdit={canMake && profile.status !== "building"} canEdit={canMake && !busy && profile.status !== "building"} onEdit={setDraft} />}
              side={(
                <StudioCard className="wp-side" title={s.text("ما كتبه هذا الملف", "What this profile wrote")}
                  tools={live ? <Status tone="purple">{s.text("تُكتب العينات", "Writing the samples")}</Status>
                    : current.samples_status === "failed" ? <Status tone="danger">{s.text("تعثرت العينات", "The samples failed")}</Status>
                    : current.samples.length > 0 ? <Status>{samplesText(current.samples, s.ar)}</Status> : undefined}>
                  {current.samples_error && <p className="wp-note wp-note--danger">{writerAttentionText(current.samples_error, s.ar)}</p>}
                  {!current.samples.length && !live && <p className="wp-line">{profile.status === "approved" ? s.text("لا عينات بعد.", "No samples yet.") : s.text("لا عينات بعد. اختر مشروعاً واكتب ثلاث عينات قبل الاعتماد.", "No samples yet. Choose a project and write three samples before approving.")}</p>}
                  <SampleViewer key={`${current.version}:${current.samples.length}:${current.samples_status}`} samples={current.samples} pieces={current.spec.design.pieces} cta={current.spec.job.default_cta} account={account}
                    emptyText={live ? s.text("تُكتب العينات الآن", "The samples are being written") : s.text("لا عينة بعد", "No sample yet")} />
                  {canMake && (
                    <div className="wp-write">
                      <SearchPicker label={s.text("مشروع العينات", "Sample project")} value={project} noRecent disabled={busy} options={projects} placeholder={s.text("اختر مشروعاً", "Choose a project")}
                        valueLabel={projects.find((p) => p.value === project)?.label} onChange={(next) => setProject(next)} />
                      <MarketingButton fullWidth disabled={busy || !project || live} disabledReason={live ? s.text("تُكتب العينات الآن.", "The samples are being written.") : !project ? s.text("اختر مشروعاً أولاً.", "Choose a project first.") : undefined}
                        onClick={bind("studio/ProfilesPage.tsx:11849", async () => { await api.act("profile_samples", { profile_id: profile.id, project_id: project }); await q.reload(); }, undefined, Boolean(busy || !project || live))} busy={Boolean(busy)}>{s.text("اكتب العينات", "Write the samples")}</MarketingButton>
                    </div>
                  )}
                </StudioCard>
              )} />
          )}
          <OpenLine icon={<ShieldCheck />} title={s.text(`${rules} يكتب بها كل ملف`, `${rules} every profile writes under`)}>
            <p className="wp-line">{s.text("هذه تعليمات الكاتب نفسها. يضيف الملف قواعده ولا يلغي شيئاً منها.", "These are the writer's own instructions. A profile adds its rules and can drop none of these.")}</p>
            <ol className="wp-rules">{WRITER_RULES.map((r, i) => <li key={i}>{fillCompany(s.ar ? r.ar : r.en, company)}</li>)}</ol>
          </OpenLine>
          {saving && !phone && (
            <div className="wp-save">
              <MarketingSaveBar>
                {saveWaits && <span className="wp-save__issue">{saveWaits}</span>}
                <MarketingButton className="app-btn" disabled={busy} onClick={discard} busy={Boolean(busy)}>{s.text("تراجع", "Discard")}</MarketingButton>
                <MarketingButton className="app-btn primary" disabled={busy || !dirty || problems.length > 0} result={wrote} onClick={save} busy={Boolean(busy)}>{s.text("حفظ نسخة جديدة", "Save a new version")}</MarketingButton>
              </MarketingSaveBar>
            </div>
          )}
        </div>
      )}
    </>
  );
}
