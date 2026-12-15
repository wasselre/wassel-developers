import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertCircle } from "lucide-react";
import { ActionsMenu, type ActionsMenuItem } from "@/components/ui/standard/ActionsMenu";
import { Button } from "@/components/ui/standard/Button";
import { EmptyLine } from "@/components/ui/standard/EmptyLine";
import { SearchPicker } from "@/components/ui/standard/SearchPicker";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { EmptyState } from "@/components/ui/standard/States";
import { Tabs } from "@/components/ui/standard/Tabs";
import { useOptionalUndo } from "@/components/ui/standard/UndoProvider";
import { useHas } from "@/lib/access/useAccess";
import { useDesignerLive, type DesignProfileVersion, type ProfileStatus } from "@/lib/studioDesigner/client";
import type { DesignSettings } from "@/lib/studioDesigner/core";
import {
  marketingFailure, marketingSafeError, MarketingReadFeedback, useMarketingAction as useAct, useMarketingDesignerApi as useDesignerApi, useMarketingFence, useMarketingSignedUrls,
} from "../../MarketingFeedback";
import { Status, dateText, useStudio } from "../../StudioWorkspace";
import { DesignerViewSwitch, PROFILES, StudioFilters, useLoad } from "../common";
import { StudioCard, StudioColumns, StudioFacts, StudioGrid, useStudioAccount } from "../pieces";
import { chipTone, DesignerHead, DrawnTile, PROFILE_STATUS, SignedPicture, Messages } from "./common";
import { SettingsEditor } from "./ProfileSettings";
import { useMarketingClient } from '@/lib/marketingClients';

type Section = "waiting" | "approved" | "archived";
const SECTION_OF: Record<ProfileStatus, Section> = { draft: "waiting", building: "waiting", failed: "waiting", approved: "approved", archived: "archived" };

/** Every design profile, by what it needs from you. */
export function DesignProfilesPage() {
  const s = useStudio();
  const api = useDesignerApi();
  const navigate = useNavigate();
  const canMake = useHas("marketing", "designer.make");
  const { clientId } = useMarketingClient();
  const profiles = useLoad(() => api.profiles(clientId), [clientId]);
  const versions = useLoad(async () => api.currentVersions(await api.profiles(clientId)), [clientId]);
  useDesignerLive(["mos_design_profiles", "mos_design_profile_versions"], () => { void profiles.reload(); void versions.reload(); });
  const list = profiles.data ?? [];
  const inSection = (k: Section) => list.filter((p) => SECTION_OF[p.status] === k);
  // Chips toggle as on the writer's cards; until someone presses one, «تنتظر موافقتك» is on while anything waits.
  // None on shows every profile but the archived ones.
  const [asked, setAsked] = useState<Section[] | null>(null);
  const on: Section[] = asked ?? (inSection("waiting").length ? ["waiting"] : []);
  const shown = list.filter((p) => (on.length ? on.includes(SECTION_OF[p.status]) : SECTION_OF[p.status] !== "archived"));
  const covers = useMarketingSignedUrls(useMemo(() => (versions.data ?? []).flatMap((v) => (v.samples[0] ? [v.samples[0].path] : [])), [versions.data]));
  const labels: Record<Section, string> = { waiting: s.text("تنتظر موافقتك", "Waiting for you"), approved: s.text("معتمدة", "Approved"), archived: s.text("مؤرشفة", "Archived") };
  const title = s.text("ملفات التصميم", "Design profiles");
  return (
    <>
      <DesignerHead title={title}
        views={<DesignerViewSwitch />}
        help={s.text("الملف طريقة تصميم واحدة: أين يقع الكلام، وكيف يُرسم العنوان والسعر والتفاصيل، وأي صور تناسبه. لا يرسم ملف تصميمًا حتى يعتمده شخص.", "A profile is one way of designing: where the words sit, how the headline, price and details are drawn, and which pictures suit it. It draws no design until a person approves it.")}
        primary={canMake ? { label: s.text("تعلّم من تصاميمنا", "Learn from our designs"), onClick: () => navigate("/m/studio/designer/learn") } : undefined} />
      <div className="dz-page">
        <MarketingReadFeedback reads={[profiles, versions, ...(covers.error ? [covers] : [])]} />
        {/* No status row over an empty list, as on the cards. */}
        {list.length > 0 && (
          <div className="dz-bar">
            <StudioFilters label={s.text("حالة الملفات", "The profiles' status")} on={on} onChange={setAsked} noun={PROFILES}
              filters={(["waiting", "approved", "archived"] as Section[]).map((k) => ({ key: k, label: labels[k], count: inSection(k).length }))}
              shown={shown.length} total={list.length} />
          </div>
        )}
        {profiles.data && !list.length && <EmptyState message={s.text("تظهر ملفات التصميم هنا. ارفع تصاميم الشركة السابقة واطلب القراءة، ثم اختر الأنواع التي تصبح ملفات.", "Design profiles show here. Upload the company's past designs and ask for a reading, then pick the types that become profiles.")} />}
        {list.length > 0 && !shown.length && <EmptyLine message={s.text("لا ملفات هنا", "No profiles here")} />}
        <StudioGrid min="small" label={title}>
          {shown.map((p) => {
            const v = (versions.data ?? []).find((x) => x.profile_id === p.id);
            const cover = v?.samples[0];
            return (
              <Link key={p.id} className="dz-card" to={`/m/studio/designer/profiles/${p.id}`}>
                <span className="dz-card__pic">
                  {cover ? <SignedPicture url={covers.urls[cover.path]} failed={Boolean(covers.error)} alt="" />
                    : <span className="dz-nopic">{v ? samplesText(v, s.ar) : versions.loading ? s.text("تُحمَّل الصورة…", "Loading the picture…") : s.text("لا عينات بعد", "No samples yet")}</span>}
                </span>
                <span className="dz-card__top">
                  <Status tone={PROFILE_STATUS[p.status].tone}>{s.ar ? PROFILE_STATUS[p.status].ar : PROFILE_STATUS[p.status].en}</Status>
                </span>
                <strong className="dz-card__title"><bdi>{p.profile_no}</bdi> · {s.ar ? p.name_ar : p.name_en}</strong>
                <span className={`dz-card__line dz-card__line--text${p.status === "failed" ? " dz-attention" : ""}`}>{v ? (s.ar ? v.summary_ar : v.summary_en) : p.error ?? s.text("يقرأ التصاميم ويكتب الملف…", "Reading the designs and drafting…")}</span>
                {v && <span className="dz-card__foot"><bdi>v{v.version}</bdi>{cover && <span>{samplesText(v, s.ar)}</span>}</span>}
              </Link>
            );
          })}
        </StudioGrid>
      </div>
    </>
  );
}

function samplesText(v: DesignProfileVersion, ar: boolean): string {
  if (v.samples_status === "queued" || v.samples_status === "running") return ar ? "تُرسم العينات…" : "Drawing the samples…";
  if (v.samples_status === "failed") return ar ? "تعثّر رسم العينات" : "The samples failed";
  if (!v.samples.length) return ar ? "بلا عينات" : "No samples";
  const clean = v.samples.filter((x) => x.verdict !== "fail").length;
  return ar ? `عينات بلا خطأ: ${clean} من ${v.samples.length}` : `${clean} of ${v.samples.length} samples without an error`;
}

type Tab = "samples" | "settings" | "directions" | "versions";
const PART_LABEL: Record<string, { ar: string; en: string }> = {
  mood: { ar: "المزاج", en: "Mood" }, color: { ar: "الألوان", en: "Colour" }, imagery: { ar: "الصور", en: "Imagery" }, typography: { ar: "الخطوط", en: "Typography" },
  voice: { ar: "النبرة", en: "Voice" }, composition: { ar: "التكوين", en: "Composition" }, graphics: { ar: "العناصر", en: "Graphics" }, branding: { ar: "الهوية", en: "Branding" },
};

/** One profile: its samples, its settings (every save is a new version with new samples), and the decision. */
export function DesignProfilePage() {
  const s = useStudio();
  const api = useDesignerApi();
  const { profileId = "" } = useParams();
  const q = useLoad(() => api.profile(profileId), [profileId]);
  useDesignerLive(["mos_design_profiles", "mos_design_profile_versions"], () => void q.reload());
  const canMake = useHas("marketing", "designer.make");
  const canApprove = useHas("marketing", "designer.approve");
  const { busy, run, bind, feedback, notice } = useAct();
  const account = useStudioAccount();
  const phone = useNarrowScreen();
  const undo = useOptionalUndo(), fence = useMarketingFence();
  const currentPermission = useRef(canMake); currentPermission.current = canMake;
  const settingsDraft = useRef<DesignSettings | null>(null);
  const [tab, setTab] = useState<Tab>("samples");
  const [project, setProject] = useState("");
  const profile = q.data?.profile;
  const current = q.data?.versions.find((v) => v.version === profile?.current_version) ?? null;
  useEffect(() => { setProject(profile?.sample_project_id ?? ""); }, [profile?.sample_project_id]);
  const pics = useMarketingSignedUrls(useMemo(() => (current?.samples ?? []).map((x) => x.path), [current?.samples]));
  const setup = useLoad(() => api.setup());
  const off = setup.data?.enabled === false;
  const drawing = current?.samples_status === "queued" || current?.samples_status === "running";
  const allowedAction = (action: string, payload: Record<string, unknown>) => {
    if (!profile) return false;
    if (action === 'design_profile_approve') return canApprove && Boolean(current && current.samples_status === 'done' && ['draft', 'approved'].includes(profile.status) && profile.approved_version !== current.version);
    if (!canMake) return false;
    if (action === 'design_profile_samples') return Boolean(current && !drawing && !off && project && s.data.projects.some((row) => row.id === project));
    if (action === 'design_profile_lifecycle') return payload.op === 'archive' ? ['draft', 'approved', 'failed'].includes(profile.status) : payload.op === 'restore' ? profile.status === 'archived' : profile.status === 'failed' && !profile.current_version;
    return false;
  };
  const bindAct = (action: string, payload: Record<string, unknown>, done?: string) => bind(`${action}:${JSON.stringify(payload)}`, async () => {
    if (!allowedAction(action, payload)) throw new Error('permission_required');
    await api.act(action, { profile_id: profileId, ...payload });
    if (action === 'design_profile_lifecycle' && payload.op === 'archive') undo?.show({ message: s.text('أُرشف ملف التصميم.', 'Design profile archived.'), duration: 5000, undo: async () => {
      if (!fence.current() || !currentPermission.current) throw new Error(marketingFailure(s.ar, true));
      if (!await run(async () => { const latest = await api.profile(profileId); if (latest?.profile.status !== 'archived' || !currentPermission.current) throw new Error('profile_changed'); await api.act('design_profile_lifecycle', { profile_id: profileId, op: 'restore' }); await q.reload(); })) throw new Error(marketingFailure(s.ar, true));
    } });
    await q.reload();
  }, done, busy || !allowedAction(action, payload));
  const saveSettings = bind('design-profile-settings', async () => {
    if (!profile || !current || !settingsDraft.current || !canMake || !['draft', 'approved'].includes(profile.status)) throw new Error('permission_required');
    await api.act('design_profile_save', { profile_id: profileId, expected_version: profile.current_version, settings: settingsDraft.current }); await q.reload(); setTab('samples');
  }, s.text('حُفظت نسخة جديدة، وتُرسم عيناتها.', 'A new version was saved; its samples are being drawn.'), busy || !canMake || tab !== 'settings' || !profile || !['draft', 'approved'].includes(profile.status));

  const back = { to: "/m/studio/designer/profiles", label: s.text("كل ملفات التصميم", "All design profiles") };
  const reads = <MarketingReadFeedback reads={[q, setup, ...(pics.error ? [pics] : [])]} />;
  if (!profile) {
    return (
      <><Messages>{feedback}{notice}</Messages>
        <DesignerHead back={back} title={s.text('ملف تصميم', 'Design profile')} />
        {reads}
        {!q.loading && !q.error && !q.denied && q.data === null && <p className="dz-quiet">{s.text("الملف غير موجود.", "That profile was not found.")}</p>}
      </>
    );
  }

  const approvable = current && current.samples_status === "done" && ["draft", "approved"].includes(profile.status) && profile.approved_version !== current.version;
  const working = busy ? s.text("جارٍ التنفيذ…", "Working…") : undefined;
  const approve = canApprove && current && ["draft", "approved"].includes(profile.status) ? {
    label: profile.approved_version && profile.approved_version !== current.version ? s.text(`اعتمد النسخة ${current.version}`, `Approve version ${current.version}`) : s.text("اعتمد الملف", "Approve the profile"),
    busy: Boolean(busy), onClick: async () => { await bindAct("design_profile_approve", { version: current.version }, s.text("اعتُمد الملف.", "Profile approved."))(); },
    disabledReason: approvable ? undefined : current.samples_status !== "done" ? s.text("ارسم العينات واطّلع عليها أولًا", "Draw the samples and look at them first") : s.text("هذه النسخة معتمدة.", "This version is approved."),
  } : undefined;
  // A draft that failed has one thing left to do, so it is the page's own button and not a line in the menu.
  const retry = canMake && profile.status === "failed" ? {
    label: s.text("حاول مجددًا", "Try again"), busy: Boolean(busy),
    onClick: async () => { await bindAct("design_profile_lifecycle", { op: "retry" }, s.text("أُعيد البناء.", "Drafting again."))(); },
    disabledReason: allowedAction("design_profile_lifecycle", { op: "retry" }) ? undefined : s.text("للملف نسخة مكتوبة.", "The profile already has a version."),
  } : undefined;
  const lifecycle = (key: string, label: string, done: string, reason: string): ActionsMenuItem => ({
    key, label, onClick: () => void bindAct("design_profile_lifecycle", { op: key }, done)(), disabledReason: allowedAction("design_profile_lifecycle", { op: key }) ? working : reason,
  });
  const menu = canMake ? [
    lifecycle("archive", s.text("أرشفة", "Archive"), s.text("أُرشف.", "Archived."), profile.status === "archived" ? s.text("هو مؤرشف.", "It is archived.") : s.text("يُبنى الآن.", "It is being drafted now.")),
    lifecycle("restore", s.text("استعادة", "Restore"), s.text("أُعيد.", "Restored."), s.text("ليس مؤرشفًا.", "It is not archived.")),
  ] : [];
  const saveBar = phone && tab === "settings";
  const status = PROFILE_STATUS[profile.status];
  const name = s.ar ? profile.name_ar : profile.name_en;
  const tabs: [Tab, string][] = [["samples", s.text("العينات", "Samples")], ["settings", s.text("الإعدادات", "Settings")], ["directions", s.text("الوصف", "Directions")], ["versions", s.text("النسخ", "Versions")]];
  const content = (key: Tab) => {
    if (key === "versions") {
      return (
        <StudioCard label={s.text("النسخ", "Versions")}>
          <ul className="dz-versions">
            {(q.data?.versions ?? []).map((v) => (
              <li key={v.version}>
                <strong><bdi>v{v.version}</bdi></strong>
                <span>{v.source === "ai" ? s.text("من الذكاء الاصطناعي", "By the AI") : s.text("عدّلها شخص", "Edited by a person")}</span>
                <span className="dz-versions__date">{dateText(v.created_at, s.ar, true)}</span>
                {v.version === profile.approved_version && <Status tone="success">{s.text("المعتمدة", "Approved")}</Status>}
              </li>
            ))}
          </ul>
        </StudioCard>
      );
    }
    if (!current) return <p className="dz-quiet">{profile.status === "failed" ? s.text("لم يُكتب الملف.", "The profile was not drafted.") : s.text("يقرأ التصاميم ويكتب الملف…", "Reading the designs and drafting…")}</p>;
    if (key === "settings") {
      return (<>
        {saveBar && <div className="dz-menu"><ActionsMenu items={[...(approve ? [{ key: "approve", label: approve.label, onClick: () => void approve.onClick(), disabledReason: approve.disabledReason ?? working }] : []), ...menu]} /></div>}
        <SettingsEditor key={`${current.profile_id}-${current.version}`} v={current} canEdit={canMake && ["draft", "approved"].includes(profile.status)} busy={Boolean(busy)}
          account={account} urls={pics.urls} failed={Boolean(pics.error)} onDraft={(value) => { settingsDraft.current = value; }} onSave={saveSettings} />
      </>);
    }
    if (key === "directions") {
      return (
        <StudioGrid>
          {Object.entries(current.directions).map(([k, d]) => (
            <StudioCard key={k} title={s.ar ? PART_LABEL[k]?.ar ?? k : PART_LABEL[k]?.en ?? k}><p className="dz-text">{(s.ar ? d.ar : d.en) || "—"}</p></StudioCard>
          ))}
        </StudioGrid>
      );
    }
    return (
      <StudioColumns main={
        <StudioCard level={2} title={s.text("العينات", "Samples")} tools={<span className="dz-quiet">{samplesText(current, s.ar)}</span>}>
          {current.samples_error && <div className="dz-alert" role="alert"><AlertCircle aria-hidden="true" /><span>{marketingSafeError(current.samples_error, s.ar)}</span></div>}
          {current.samples.length > 0
            ? <div className="dz-tiles">{current.samples.map((x) => <DrawnTile key={x.path} d={x} url={pics.urls[x.path]} failed={Boolean(pics.error)} caption={x.headline} />)}</div>
            : <p className="dz-quiet">{drawing ? s.text("تظهر العينات هنا حين تُرسم.", "The samples show here when they are drawn.") : s.text("اختر مشروعًا وارسم العينات لترى الأسلوب.", "Choose a project and draw the samples to see the style.")}</p>}
        </StudioCard>
      } side={<>
        <StudioCard level={2} title={s.text("رسم العينات", "Draw the samples")}>
          <SearchPicker label={s.text("مشروع العينات", "Sample project")} placeholder={s.text("اختر مشروع العينات", "Choose the samples' project")} noRecent value={project} disabled={!canMake || Boolean(busy)} onChange={setProject}
            options={s.data.projects.map((p) => ({ value: p.id, label: p.project_name }))} />
          {canMake && (
            <Button tone="secondary" busy={Boolean(busy)} disabledReason={off ? s.text("المصمم غير مفعّل لهذه الشركة بعد.", "The designer is not switched on for this company yet.") : drawing ? s.text("تُرسم العينات الآن.", "The samples are being drawn now.") : !project ? s.text("اختر مشروع العينات أولًا.", "Choose the samples' project first.") : undefined}
              onClick={async () => { await bindAct("design_profile_samples", { version: current.version, project_id: project }, s.text("بدأ رسم العينات.", "Drawing the samples."))(); }}>
              {s.text("ارسم العينات من جديد", "Draw the samples again")}
            </Button>
          )}
        </StudioCard>
        <StudioCard level={2} title={s.text("عن الملف", "About the profile")}>
          <p className="dz-text">{s.ar ? current.summary_ar : current.summary_en}</p>
          <StudioFacts items={[
            { label: s.text("الرقم", "Number"), value: <bdi>{profile.profile_no}</bdi> },
            { label: s.text("النسخة الحالية", "Current version"), value: <bdi>v{profile.current_version}</bdi> },
            ...(profile.approved_version ? [{ label: s.text("المعتمدة", "Approved"), value: <bdi>v{profile.approved_version}</bdi> }] : []),
            { label: s.text("آخر تغيير", "Last change"), value: dateText(profile.updated_at, s.ar, true) },
          ]} />
        </StudioCard>
      </>} />
    );
  };
  return (
    <><Messages>{feedback}{notice}</Messages>
      <DesignerHead back={back} title={name} tags={[{ key: "status", label: s.ar ? status.ar : status.en, tone: chipTone(status.tone) }]}
        // While its settings are open the save is the page's main button, and on a phone the bottom bar is the save's.
        primary={retry ?? (tab !== "settings" ? approve : undefined)} secondary={tab === "settings" && !phone ? approve : undefined} menu={saveBar ? [] : menu} />
      <div className="dz-page">
        {reads}
        {profile.error && <div className="dz-alert" role="alert"><AlertCircle aria-hidden="true" /><span>{marketingSafeError(profile.error, s.ar)}</span></div>}
        {/* The profile's own sections, the record's one row of tabs (P6). */}
        <Tabs label={s.text("أقسام الملف", "The profile's sections")} selectedKey={tab} onChange={(k) => setTab(k as Tab)} items={tabs.map(([key, label]) => ({ key, label, content: content(key) }))} />
      </div>
    </>
  );
}
