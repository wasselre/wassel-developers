import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { useMarketingDraft, useMarketingFence, marketingFailure, marketingSafeError } from '../../MarketingFeedback';
import { useMarketingAction as useAct } from '../../MarketingFeedback';
import { useMarketingSignedUrls } from '../../MarketingFeedback';
import { useMarketingDesignerApi as useDesignerApi, MarketingReadFeedback } from '../../MarketingFeedback';
import { MarketingSelect } from '../../StandardControls';
import { MarketingButton } from '../../StandardControls';
import { MarketingPageTitle } from '../../StandardControls';
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, Plus } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import {
  useDesignerLive, type DesignProfileRow, type DesignProfileVersion, type ProfileStatus,
} from "@/lib/studioDesigner/client";
import { cleanDesignSettings, PICTURE_LIGHTS, PICTURE_SUBJECTS, type DesignSettings } from "@/lib/studioDesigner/core";
import { Tabs } from "@/components/ui/standard/Tabs";
import { displayNumber } from "../../lib/displayNumber";
import { ChoiceButtons } from "@/components/ui/standard/ChoiceButtons";
import { Status, StudioEmpty, dateText, useStudio } from "../../StudioWorkspace";
import { DesignerViews, PROFILES, StudioFilters, useLoad } from "../common";
import { DrawnTile, PROFILE_STATUS } from "./common";

type Section = "waiting" | "approved" | "archived";
const SECTION_OF: Record<ProfileStatus, Section> = { draft: "waiting", building: "waiting", failed: "waiting", approved: "approved", archived: "archived" };

/** Every design profile, by what it needs from you. */
export function DesignProfilesPage() {
  const s = useStudio();
  const api = useDesignerApi();
  const canMake = useHas("marketing", "designer.make");
  const profiles = useLoad(() => api.profiles());
  const versions = useLoad(async () => api.currentVersions(await api.profiles()));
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
  return (
    <>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("ملفات التصميم", "Design profiles")}</MarketingPageTitle>
          <p>{s.text("الملف طريقة تصميم واحدة: أين يقع الكلام، وكيف يُرسم العنوان والسعر والتفاصيل، وأي صور تناسبه. لا يرسم ملف تصميمًا حتى يعتمده شخص.", "A profile is one way of designing: where the words sit, how the headline, price and details are drawn, and which pictures suit it. It draws no design until a person approves it.")}</p>
        </div>
        {canMake && <Link className="app-btn primary" to="/m/studio/designer/learn"><Plus size={17} />{s.text("تعلّم من تصاميمنا", "Learn from our designs")}</Link>}
      </div>
      <DesignerViews />
      <MarketingReadFeedback reads={[profiles, versions, covers]} />
      {/* No status row over an empty list, as on the cards. */}
      {list.length > 0 && (
        <StudioFilters label={s.text("حالة الملفات", "The profiles' status")} on={on} onChange={setAsked} noun={PROFILES}
          filters={(["waiting", "approved", "archived"] as Section[]).map((k) => ({ key: k, label: labels[k], count: inSection(k).length }))}
          shown={shown.length} total={list.length} />
      )}
      {profiles.data && !shown.length && <StudioEmpty title={s.text("لا ملفات هنا", "No profiles here")} description={s.text("ارفع تصاميم الشركة السابقة واطلب القراءة، ثم اختر الأنواع التي تصبح ملفات.", "Upload the company's past designs and ask for a reading, then pick the types that become profiles.")} />}
      <div className="app-grid cards">
        {shown.map((p) => {
          const v = (versions.data ?? []).find((x) => x.profile_id === p.id);
          const cover = v?.samples[0];
          return (
            <Link key={p.id} className="app-card clickable" to={`/m/studio/designer/profiles/${p.id}`}>
              <div className="app-card-top">
                <span className="app-ref">{p.profile_no}</span>
                <Status tone={PROFILE_STATUS[p.status].tone}>{s.ar ? PROFILE_STATUS[p.status].ar : PROFILE_STATUS[p.status].en}</Status>
              </div>
              {cover && covers.urls[cover.path] && <img className="dz-cover" src={covers.urls[cover.path]} alt="" loading="lazy" />}
              <strong className="app-card-title">{s.ar ? p.name_ar : p.name_en}</strong>
              <p className="app-muted">{v ? (s.ar ? v.summary_ar : v.summary_en) : p.error ?? s.text("يقرأ التصاميم ويكتب الملف…", "Reading the designs and drafting…")}</p>
              {v && <div className="app-card-footer"><span>v{v.version}</span><span>{samplesText(v, s.ar)}</span></div>}
            </Link>
          );
        })}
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

  const tabs: [Tab, string][] = [["samples", s.text("العينات", "Samples")], ["settings", s.text("الإعدادات", "Settings")], ["directions", s.text("الوصف", "Directions")], ["versions", s.text("النسخ", "Versions")]];
  return (
    <>{feedback}{notice}
      {!profile && <MarketingPageTitle>{s.text('ملف تصميم', 'Design profile')}</MarketingPageTitle>}
      <Link className="app-back" to="/m/studio/designer/profiles">
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />} {s.text("كل ملفات التصميم", "All design profiles")}
      </Link>
      <MarketingReadFeedback reads={[q, setup, pics]} />
      {!q.loading && !q.error && !q.denied && q.data === null && <p className="app-muted">{s.text("الملف غير موجود.", "That profile was not found.")}</p>}
      {profile && (
        <>
          <div className="app-section-head">
            <div>
              <span className="app-eyebrow">{profile.profile_no} · v{profile.current_version}{profile.approved_version ? ` · ${s.text("المعتمدة", "approved")} v${profile.approved_version}` : ""}</span>
              <MarketingPageTitle>{s.ar ? profile.name_ar : profile.name_en}</MarketingPageTitle>
              {current && <p>{s.ar ? current.summary_ar : current.summary_en}</p>}
            </div>
            <Status tone={PROFILE_STATUS[profile.status].tone}>{s.ar ? PROFILE_STATUS[profile.status].ar : PROFILE_STATUS[profile.status].en}</Status>
          </div>
          {profile.error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{marketingSafeError(profile.error, s.ar)}</span></div>}
          <ProfileActions primary={tab !== 'settings'} profile={profile} current={current} drawing={drawing} busy={Boolean(busy)} canMake={canMake} canApprove={canApprove}
            bindAct={bindAct} />
          {/* The profile's own sections, the record's one row of tabs (P6). */}
          <Tabs label={s.text("أقسام الملف", "The profile's sections")} selectedKey={tab} onChange={(k) => setTab(k as Tab)}
            items={tabs.map(([key, label]) => ({ key, label, content: key === "samples" ? (current && (
                <section className="app-card">
                  <div className="app-meta-row">
                    <MarketingSelect label={s.text("مشروع العينات", "Sample project")} value={project} disabled={!canMake || busy} onChange={(e) => setProject(e.target.value)}><option value="">{s.text("اختر مشروع العينات", "Choose the samples' project")}</option>{s.data.projects.map((p) => <option key={p.id} value={p.id}>{p.project_name}</option>)}</MarketingSelect>
                    {canMake && (
                      <MarketingButton className="app-btn" disabled={busy || drawing || !project || off} title={off ? s.text("المصمم غير مفعّل لهذه الشركة بعد.", "The designer is not switched on for this company yet.") : undefined} onClick={bindAct("design_profile_samples", { version: current.version, project_id: project }, s.text("بدأ رسم العينات.", "Drawing the samples."))} busy={Boolean(busy)}>
                        {s.text("ارسم العينات من جديد", "Draw the samples again")}
                      </MarketingButton>
                    )}
                  </div>
                  <p className="app-sidebar-note">{samplesText(current, s.ar)}</p>
                  {current.samples_error && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{marketingSafeError(current.samples_error, s.ar)}</span></div>}
                  <div className="dz-tiles">
                    {current.samples.map((x) => <DrawnTile key={x.path} d={x} url={pics.urls[x.path]} caption={x.headline} />)}
                  </div>
                </section>
            )) : key === "settings" ? (current && (
                <SettingsEditor key={`${current.profile_id}-${current.version}`} v={current} canEdit={canMake && ["draft", "approved"].includes(profile.status)} busy={Boolean(busy)}
                  onDraft={(value) => { settingsDraft.current = value; }} onSave={saveSettings} />
            )) : key === "directions" ? (current && (
                <section className="app-card dz-groups">
                  {Object.entries(current.directions).map(([k, d]) => (
                    <div key={k} className="dz-group"><h4>{s.ar ? PART_LABEL[k]?.ar ?? k : PART_LABEL[k]?.en ?? k}</h4><p>{(s.ar ? d.ar : d.en) || "—"}</p></div>
                  ))}
                </section>
            )) : (
                <section className="app-card">
                  <ul className="dz-versions">
                    {(q.data?.versions ?? []).map((v) => (
                      <li key={v.version}>
                        <strong>v{v.version}</strong>
                        <span>{v.source === "ai" ? s.text("من الذكاء الاصطناعي", "By the AI") : s.text("عدّلها شخص", "Edited by a person")}</span>
                        <span className="app-muted">{dateText(v.created_at, s.ar, true)}</span>
                        {v.version === profile.approved_version && <Status tone="success">{s.text("المعتمدة", "Approved")}</Status>}
                      </li>
                    ))}
                  </ul>
                </section>
            ) }))} />
        </>
      )}
    </>
  );
}

function ProfileActions({ primary, profile, current, drawing, busy, canMake, canApprove, bindAct }: {
  primary: boolean; profile: DesignProfileRow; current: DesignProfileVersion | null; drawing: boolean; busy: boolean; canMake: boolean; canApprove: boolean;
  bindAct: (action: string, payload: Record<string, unknown>, done?: string) => () => Promise<boolean>;
}) {
  const s = useStudio();
  const approvable = current && current.samples_status === "done" && ["draft", "approved"].includes(profile.status) && profile.approved_version !== current.version;
  return (
    <div className="app-meta-row">
      {canApprove && current && ["draft", "approved"].includes(profile.status) && (
        <MarketingButton className={`app-btn${primary ? ' primary' : ''}`} disabled={busy || drawing || !approvable} title={!approvable && current.samples_status !== "done" ? s.text("ارسم العينات واطّلع عليها أولًا", "Draw the samples and look at them first") : undefined}
          onClick={bindAct("design_profile_approve", { version: current.version }, s.text("اعتُمد الملف.", "Profile approved."))} busy={Boolean(busy)}>
          {profile.approved_version && profile.approved_version !== current.version ? s.text(`اعتمد النسخة ${current.version}`, `Approve version ${current.version}`) : s.text("اعتمد الملف", "Approve the profile")}
        </MarketingButton>
      )}
      {canMake && profile.status === "failed" && !profile.current_version && (
        <MarketingButton className="app-btn" disabled={busy} onClick={bindAct("design_profile_lifecycle", { op: "retry" }, s.text("أُعيد البناء.", "Drafting again."))} busy={Boolean(busy)}>{s.text("حاول مجددًا", "Try again")}</MarketingButton>
      )}
      {canMake && ["draft", "approved", "failed"].includes(profile.status) && (
        <MarketingButton className="app-btn" disabled={busy} onClick={bindAct("design_profile_lifecycle", { op: "archive" }, s.text("أُرشف.", "Archived."))} busy={Boolean(busy)}>{s.text("أرشفة", "Archive")}</MarketingButton>
      )}
      {canMake && profile.status === "archived" && (
        <MarketingButton className="app-btn" disabled={busy} onClick={bindAct("design_profile_lifecycle", { op: "restore" }, s.text("أُعيد.", "Restored."))} busy={Boolean(busy)}>{s.text("استعادة", "Restore")}</MarketingButton>
      )}
    </div>
  );
}

/* ── the settings, as choices a person makes ──────────────────────────────── */

type L = { ar: string; en: string };
type Opt = L & { v: string };
type FieldDef =
  | (L & { kind: "choice"; path: string; options: Opt[]; hint?: L })
  | (L & { kind: "multi"; path: string; options: Opt[]; hint?: L })
  | (L & { kind: "bool"; path: string; hint?: L })
  | (L & { kind: "pct"; path: string; min: number; max: number; hint?: L })
  | (L & { kind: "px"; path: string; min: number; max: number; hint?: L })
  | (L & { kind: "zone"; path: string; hint?: L });

const COLORS: Opt[] = [
  { v: "light", ar: "فاتح", en: "Light" }, { v: "white", ar: "أبيض", en: "White" }, { v: "soft", ar: "فاتح ثانٍ", en: "Soft" },
  { v: "dark", ar: "داكن", en: "Dark" }, { v: "shade", ar: "شبه أسود", en: "Near black" },
];
const FACT_OPTS: Opt[] = [
  { v: "area", ar: "المساحة", en: "Area" }, { v: "bedrooms", ar: "الغرف", en: "Bedrooms" }, { v: "bathrooms", ar: "دورات المياه", en: "Bathrooms" },
  { v: "price", ar: "السعر", en: "Price" }, { v: "location", ar: "الموقع", en: "Location" }, { v: "handover", ar: "التسليم", en: "Handover" },
  { v: "units", ar: "الوحدات المتاحة", en: "Units left" }, { v: "payment", ar: "خطة الدفع", en: "Payment plan" }, { v: "feature", ar: "المزايا", en: "Features" },
  { v: "distance", ar: "المسافات", en: "Distances" },
];
const SUBJECT_L: Record<string, L> = {
  exterior: { ar: "المبنى من الخارج", en: "Exterior" }, facade: { ar: "واجهة قريبة", en: "Facade" }, aerial: { ar: "من الأعلى", en: "Aerial" },
  interior: { ar: "من الداخل", en: "Interior" }, courtyard: { ar: "فناء", en: "Courtyard" }, amenity: { ar: "مرافق", en: "Amenity" }, night: { ar: "ليلية", en: "Night" },
};
const LIGHT_L: Record<string, L> = { day: { ar: "نهار", en: "Day" }, golden: { ar: "ساعة ذهبية", en: "Golden hour" }, dusk: { ar: "غروب", en: "Dusk" }, night: { ar: "ليل", en: "Night" } };

const GROUPS: (L & { note: L; fields: FieldDef[] })[] = [
  {
    ar: "الكلام", en: "The words", note: { ar: "أين تقع كتلة الكلام وكيف تبدو. الألوان أدوار تملؤها ألوان الشركة من صفحة الهوية.", en: "Where the block of words sits and how it looks. Colours are roles the company's own colours in Brand fill." },
    fields: [
      { kind: "choice", path: "words.anchor", ar: "المكان", en: "Place", options: [{ v: "top", ar: "في السماء فوق المبنى", en: "In the sky above the building" }, { v: "bottom", ar: "أسفل التصميم", en: "Low on the design" }] },
      { kind: "pct", path: "words.at", ar: "يبدأ من (المنشور)", en: "Starts at (feed)", min: 0.04, max: 0.45, hint: { ar: "نسبة من ارتفاع التصميم", en: "share of the height" } },
      { kind: "pct", path: "words.at_tall", ar: "يبدأ من (العمودي)", en: "Starts at (vertical)", min: 0.08, max: 0.45 },
      { kind: "choice", path: "words.align", ar: "المحاذاة", en: "Alignment", options: [{ v: "right", ar: "يمين", en: "Right" }, { v: "center", ar: "وسط", en: "Centre" }, { v: "left", ar: "يسار", en: "Left" }] },
      { kind: "pct", path: "words.width", ar: "العرض", en: "Width", min: 0.4, max: 0.9 },
      { kind: "choice", path: "words.color", ar: "لون الكلام", en: "Word colour", options: COLORS },
      { kind: "choice", path: "words.secondary", ar: "لون الأسطر الصغيرة", en: "Small lines colour", options: COLORS },
      { kind: "bool", path: "words.panel", ar: "لوح خلف الكلام", en: "A panel behind the words" },
    ],
  },
  {
    ar: "العنوان", en: "The headline", note: { ar: "جملة بيعية كبيرة، أو اسم المشروع كبيرًا وتحته سطر قصير.", en: "A big selling line, or the project's name big with a short line under it." },
    fields: [
      { kind: "choice", path: "headline.mode", ar: "العنوان", en: "Headline", options: [
        { v: "selling_line", ar: "جملة بيعية كبيرة", en: "A big selling line" }, { v: "project_name", ar: "اسم المشروع كبيرًا وجملة صغيرة تحته", en: "The project's name big, a small line under it" }] },
      { kind: "choice", path: "headline.font", ar: "الخط", en: "Font", options: [{ v: "Amiri", ar: "أميري (مزخرف)", en: "Amiri (calligraphic)" }, { v: "Tajawal", ar: "تجوال (بسيط)", en: "Tajawal (plain)" }] },
      { kind: "px", path: "headline.size", ar: "الحجم", en: "Size", min: 48, max: 130 },
      { kind: "px", path: "headline.max_words", ar: "أقصى كلمات الجملة", en: "Most words in the line", min: 2, max: 10 },
    ],
  },
  {
    ar: "الأسطر والسعر", en: "Lines and price", note: { ar: "أي أسطر تظهر، وأين السعر.", en: "Which lines appear, and where the price goes." },
    fields: [
      { kind: "bool", path: "lines.project", ar: "اسم المشروع (فوق الجملة)", en: "Project name (above the line)" },
      { kind: "bool", path: "lines.status", ar: "الحالة (جاهز / على الخارطة)", en: "Status (ready / off-plan)" },
      { kind: "bool", path: "lines.location", ar: "الموقع", en: "Location" },
      { kind: "bool", path: "lines.sub", ar: "سطر داعم", en: "Supporting line" },
      { kind: "bool", path: "lines.benefits", ar: "سطر مزايا في الأسفل", en: "Benefits line at the bottom" },
      { kind: "choice", path: "price.place", ar: "السعر", en: "Price", options: [
        { v: "with_words", ar: "مع الكلام في السماء", en: "With the words, in the sky" }, { v: "bottom", ar: "أسفل التصميم", en: "At the bottom" }, { v: "hidden", ar: "بلا سعر", en: "No price" }] },
      { kind: "px", path: "price.size", ar: "حجم السعر", en: "Price size", min: 36, max: 80 },
    ],
  },
  {
    ar: "التفاصيل", en: "Details", note: { ar: "المساحة والغرف والمزايا، من المعلومات الموثقة فقط.", en: "Area, rooms, features: from verified facts only." },
    fields: [
      { kind: "choice", path: "details.style", ar: "كيف تُرسم", en: "How they are drawn", options: [
        { v: "none", ar: "جمل بلا أيقونات", en: "Sentences, no icons" }, { v: "row", ar: "صف أيقونات", en: "Icon row" }, { v: "grid", ar: "شبكة أيقونات", en: "Icon grid" },
        { v: "card", ar: "بطاقة", en: "Card" }, { v: "band", ar: "شريط", en: "Band" }, { v: "big", ar: "أرقام كبيرة", en: "Big numbers" }, { v: "pills", ar: "كبسولات", en: "Pills" }] },
      { kind: "multi", path: "details.pick", ar: "أيها، بالترتيب", en: "Which, in order", options: FACT_OPTS },
      { kind: "px", path: "details.max", ar: "أقصى عدد", en: "At most", min: 1, max: 8 },
      { kind: "bool", path: "details.features_slide", ar: "شريحة مزايا في آخر الكاروسيل", en: "A features slide closing carousels" },
    ],
  },
  {
    ar: "الشعار والزخرفة", en: "Logo and decoration", note: { ar: "الشعار دائمًا شعار الشركة من صفحة الهوية.", en: "The logo is always the company's own, from Brand." },
    fields: [
      { kind: "choice", path: "logo.place", ar: "مكان الشعار", en: "Logo place", options: [
        { v: "top-right", ar: "أعلى اليمين", en: "Top right" }, { v: "top-center", ar: "أعلى الوسط", en: "Top centre" }, { v: "top-left", ar: "أعلى اليسار", en: "Top left" },
        { v: "bottom-left", ar: "أسفل اليسار", en: "Bottom left" }, { v: "bottom-right", ar: "أسفل اليمين", en: "Bottom right" }] },
      { kind: "pct", path: "logo.width", ar: "حجم الشعار", en: "Logo size", min: 0.12, max: 0.3 },
      { kind: "choice", path: "decoration.divider", ar: "فاصل تحت العنوان", en: "Divider under the headline", options: [{ v: "none", ar: "بلا", en: "None" }, { v: "rule", ar: "خط قصير بلون مميز", en: "A short accent line" }] },
      { kind: "bool", path: "decoration.frame", ar: "إطار رفيع", en: "A fine frame" },
      { kind: "bool", path: "footer.cta", ar: "دعوة للتواصل في الأسفل", en: "Call to action at the bottom" },
      { kind: "bool", path: "footer.domain", ar: "عنوان موقع الشركة", en: "The company's website address" },
      { kind: "bool", path: "footer.tall_edge", ar: "العمودي: الشعار والدعوة عند الحافة", en: "Vertical: logo and call at the edge", hint: { ar: "للمنشورات العادية لا الإعلانات", en: "for organic posts, not ads" } },
    ],
  },
  {
    ar: "التظليل", en: "Shading", note: { ar: "تظليل فوق الصورة ليُقرأ الكلام.", en: "Shading over the picture so the words read." },
    fields: [
      { kind: "choice", path: "shading.tone", ar: "اللون", en: "Tone", options: [
        { v: "shade", ar: "داكن", en: "Dark" }, { v: "night", ar: "أزرق ليلي", en: "Night blue" }, { v: "dark", ar: "لون الشركة الداكن", en: "The company's dark" }, { v: "light", ar: "ستار فاتح", en: "A light veil" }] },
      { kind: "pct", path: "shading.top", ar: "قوته في الأعلى", en: "Strength at the top", min: 0, max: 0.95 },
      { kind: "pct", path: "shading.top_reach", ar: "إلى أين ينزل", en: "How far down", min: 0.2, max: 0.9 },
      { kind: "pct", path: "shading.bottom", ar: "قوته في الأسفل", en: "Strength at the bottom", min: 0, max: 0.98 },
      { kind: "pct", path: "shading.bottom_reach", ar: "إلى أين يصعد", en: "How far up", min: 0.15, max: 0.8 },
    ],
  },
  {
    ar: "الصورة", en: "The picture", note: { ar: "أي صور المشروع يختار، وأين يضع المبنى.", en: "Which of the project's pictures it picks, and where it puts the building." },
    fields: [
      { kind: "multi", path: "picture.subjects", ar: "نوع الصورة", en: "Picture kind", options: PICTURE_SUBJECTS.map((v) => ({ v, ...SUBJECT_L[v]! })) },
      { kind: "multi", path: "picture.light", ar: "الإضاءة", en: "Light", options: PICTURE_LIGHTS.map((v) => ({ v, ...LIGHT_L[v]! })) },
      { kind: "bool", path: "picture.bright", ar: "صورة نهارية مشرقة فقط", en: "Bright daylight pictures only" },
      { kind: "zone", path: "picture.zone_feed", ar: "مكان المبنى (المنشور)", en: "Building place (feed)", hint: { ar: "أعلى المبنى وقاعدته", en: "its top and base" } },
      { kind: "zone", path: "picture.zone_tall", ar: "مكان المبنى (العمودي)", en: "Building place (vertical)" },
    ],
  },
  {
    ar: "الكلام على المبنى", en: "Words on the building", note: { ar: "ما يحدث إذا وقع الكلام على المبنى. إضافة السماء تعديل مدفوع للصورة، يعمل فقط حين يفعّله مسؤول الذكاء الاصطناعي.", en: "What happens when words land on the building. More sky is a paid picture edit that runs only when an AI manager switches it on." },
    fields: [
      { kind: "choice", path: "fixes.words_off_building", ar: "إذا وقع", en: "When they do", options: [
        { v: "stop", ar: "يتوقف التصميم لشخص", en: "The design stops for a person" }, { v: "warn", ar: "تنبيه فقط", en: "A warning only" }] },
      { kind: "bool", path: "fixes.more_sky", ar: "أصلحه بإضافة سماء", en: "Fix it with more sky" },
      { kind: "pct", path: "fixes.min_building", ar: "أصغر حجم للمبنى", en: "Smallest building size", min: 0.5, max: 0.95 },
    ],
  },
];

function getAt(o: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((a, k) => (a && typeof a === "object" ? (a as Record<string, unknown>)[k] : undefined), o);
}
function setAt<T>(o: T, path: string, v: unknown): T {
  const [head, ...rest] = path.split(".");
  const cur = (o as Record<string, unknown>)[head!];
  return { ...o, [head!]: rest.length ? setAt(cur ?? {}, rest.join("."), v) : v } as T;
}

function SettingsEditor({ v, canEdit, busy, onDraft, onSave }: { v: DesignProfileVersion; canEdit: boolean; busy: boolean; onDraft: (s: DesignSettings) => void; onSave: () => Promise<boolean> }) {
  const st = useStudio();
  const base = useMemo(() => cleanDesignSettings(v.settings), [v.settings]);
  const [s, setS, clearDraft] = useMarketingDraft<DesignSettings>(`design-profile-settings:${v.profile_id}`, base, { ready: true, canEdit, version: `${v.profile_id}:${v.version}`, clean: cleanDesignSettings });
  onDraft(s);
  const dirty = JSON.stringify(s) !== JSON.stringify(base);
  const ro = !canEdit || busy;
  const put = (path: string, val: unknown) => setS((cur) => cleanDesignSettings(setAt(cur, path, val)));
  const label = (o: L) => (st.ar ? o.ar : o.en);
  const n = (x: number) => displayNumber(x);
  const control = (f: FieldDef): ReactNode => {
    const val = getAt(s, f.path);
    if (f.kind === "choice") {
      return <ChoiceButtons label={label(f)} value={String(val ?? "")} onChange={(v) => put(f.path, v)}
        options={f.options.map((o) => ({ value: o.v, label: label(o), disabled: ro }))} />;
    }
    if (f.kind === "multi") {
      const list = Array.isArray(val) ? (val as string[]) : [];
      return <MultiSelectField label={label(f)} value={list} disabled={ro} options={f.options.map((option) => ({ value: option.v, label: label(option) }))} onChange={(next) => put(f.path, next)} />;
    }
    if (f.kind === "bool") {
      return <ChoiceButtons label={label(f)} value={val === true ? "yes" : val === false ? "no" : ""} onChange={(v) => put(f.path, v === "yes")}
        options={[{ value: "yes", label: st.text("نعم", "Yes"), disabled: ro }, { value: "no", label: st.text("لا", "No"), disabled: ro }]} />;
    }
    if (f.kind === "pct" || f.kind === "px") {
      const x = typeof val === "number" ? val : f.min;
      return (
        <div className="dz-range">
          <input type="range" min={f.min} max={f.max} step={f.kind === "pct" ? 0.01 : 1} value={x} disabled={ro} onChange={(e) => put(f.path, Number(e.target.value))} aria-label={label(f)} />
          <b>{f.kind === "pct" ? `${n(Math.round(x * 100))}%` : n(x)}</b>
        </div>
      );
    }
    const z = Array.isArray(val) ? (val as [number, number]) : null;
    return (
      <>
        <ChoiceButtons label={label(f)} value={z ? "set" : "falls"} onChange={(v) => put(f.path, v === "set" ? (z ?? [0.45, 0.85]) : null)}
          options={[{ value: "falls", label: st.text("كما يقع", "As it falls"), disabled: ro }, { value: "set", label: st.text("حدّد مكانه", "Set its place"), disabled: ro }]} />
        {z && (["top", "base"] as const).map((k, i) => (
          <div key={k} className="dz-range">
            <span>{k === "top" ? st.text("أعلاه", "Top") : st.text("قاعدته", "Base")}</span>
            <input type="range" min={0.06} max={0.97} step={0.01} value={z[i]} disabled={ro} aria-label={k}
              onChange={(e) => { const next = [...z] as [number, number]; next[i] = Number(e.target.value); put(f.path, next); }} />
            <b>{n(Math.round(z[i]! * 100))}%</b>
          </div>
        ))}
      </>
    );
  };
  return (
    <section className="app-card">
      <div className="dz-groups">
        {GROUPS.map((g) => (
          <section key={g.en} className="dz-group">
            <h4>{label(g)}</h4>
            <p className="app-muted">{label(g.note)}</p>
            {g.fields.map((f) => (
              <div key={f.path} className="dz-row">
                <span>{f.kind !== "multi" && label(f)}{f.hint && <small className="app-muted"> · {label(f.hint)}</small>}</span>
                {control(f)}
              </div>
            ))}
          </section>
        ))}
      </div>
      {canEdit && (
        <div className="dz-savebar">
          <span className="app-muted">{dirty
            ? st.text("الحفظ ينشئ نسخة جديدة ويرسم عيناتها. النسخة المعتمدة الآن تبقى حتى تعتمد الجديدة.", "Saving makes a new version and draws its samples. The approved version stays until you approve the new one.")
            : st.text("لا تغييرات.", "No changes.")}</span>
          <span className="app-meta-row">
            <MarketingButton type="button" className="app-btn" disabled={!dirty || busy} onClick={() => clearDraft(base)} busy={Boolean(busy)}>{st.text("تراجع", "Undo")}</MarketingButton>
            <MarketingButton type="button" className="app-btn primary" disabled={!dirty || busy} onClick={async () => { if (await onSave()) clearDraft(s); }} busy={Boolean(busy)}>{st.text("احفظ وارسم العينات", "Save and draw samples")}</MarketingButton>
          </span>
        </div>
      )}
    </section>
  );
}
