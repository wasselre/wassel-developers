/**
 * Plan a batch of content: a date range, a weekly pattern (what to post on
 * each weekday and where), per-day changes on the calendar, then a preview of
 * every item with its sizes and the team's capacity before anything is made.
 * The plan is checked here with the server's own rules, so a problem points at
 * its post before preview instead of failing at create.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarRange, Copy, Plus, Trash2, Undo2 } from "lucide-react";
import {
  calendarWeeks, copyToWorkdays, createBatch, expandPlan, isVideoOnly, loadPlacements, MAX_BATCH_DAYS, planProblems, previewBatch, rangeDays, restrictPlan,
  type BatchPlan, type BatchPreview, type Placement, type PlanPlace, type PlanProblem, type PlannedPost, type WeekPattern,
} from "@/lib/marketingOS/planning";
import { marketingCodeText, marketingErrorText } from "@/lib/marketingOS/errors";
import type { ContentType } from "@/lib/marketingOS/alkhoyool";
import { useStudio } from "./StudioWorkspace";
import { Field, Modal } from "./StudioForms";
import { PlacementPicker } from "./PlacementPicker";

const WEEKDAYS: Array<[string, string]> = [["Sun", "الأحد"], ["Mon", "الإثنين"], ["Tue", "الثلاثاء"], ["Wed", "الأربعاء"], ["Thu", "الخميس"], ["Fri", "الجمعة"], ["Sat", "السبت"]];
const firstOfNextMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** What this one post is about; it becomes the content item's brief. */
export function PostBrief({ value, fallback, ar, onChange }: { value?: string; fallback: string; ar: boolean; onChange: (brief: string | undefined) => void }) {
  return (
    <textarea rows={2} aria-label={ar ? "وصف المحتوى" : "Content description"} value={value ?? ""}
      placeholder={fallback.trim() ? (ar ? `وصف المحتوى — وإلا: ${fallback.trim()}` : `Description — otherwise: ${fallback.trim()}`) : (ar ? "وصف المحتوى أو موجزه" : "Describe what this post should be")}
      onChange={(e) => onChange(e.target.value || undefined)}
      className="w-full mt-1.5 text-xs border border-sand rounded-lg px-2 py-1.5 resize-y" />
  );
}

/** This post's content type; empty follows the batch's type. Warns when the platforms take only video. */
function PostType({ post, batchType, types, catalog, ar, onChange }: {
  post: PlannedPost; batchType: string; types: ContentType[]; catalog: Placement[]; ar: boolean; onChange: (key: string | undefined) => void;
}) {
  const fallback = types.find((t) => t.key === batchType);
  const type = post.content_type_key ?? batchType;
  return (
    <>
      <select aria-label={ar ? "نوع المحتوى" : "Content type"} value={post.content_type_key ?? ""} onChange={(e) => onChange(e.target.value || undefined)}
        className="w-full mt-1.5 text-[11px] border border-sand rounded-lg px-1.5 py-1 bg-white">
        <option value="">{ar ? `نوع الدفعة (${fallback?.label_ar ?? batchType})` : `Batch type (${fallback?.label_en ?? batchType})`}</option>
        {types.map((t) => <option key={t.id} value={t.key}>{ar ? t.label_ar : t.label_en}</option>)}
      </select>
      {type !== "video" && isVideoOnly(post.placements, catalog) && (
        <p className="text-[11px] text-amber-700 mt-1 mb-0">{marketingCodeText("VIDEO_TYPE_SUGGESTED", ar)}</p>
      )}
    </>
  );
}

export function BatchPlanner({ onClose }: { onClose: () => void }) {
  const s = useStudio();
  const start = firstOfNextMonth();
  const [plan, setPlan] = useState<BatchPlan>({
    id: crypto.randomUUID(),
    name: "", starts_on: iso(start), ends_on: iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0))),
    time: "10:00", content_type_key: "post", purpose: "organic", project_id: s.project || null, campaign_id: null, brief: "",
    week: { 0: [{ placements: ["instagram_feed", "facebook_feed"] }] }, overrides: {},
  });
  const [catalog, setCatalog] = useState<Placement[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [preview, setPreview] = useState<BatchPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => { void loadPlacements().then(setCatalog).catch((e) => setError(marketingErrorText(e, s.ar))); }, []);
  useEffect(() => setPreview(null), [plan]);

  const campaign = plan.purpose !== "organic" ? s.data.campaigns.find((c) => c.id === plan.campaign_id) : undefined;
  const allowed = campaign?.requirements.execution_settings?.placements ?? null;
  const newPlacements = (posts: PlannedPost[]) => posts[posts.length - 1]?.placements ?? (allowed?.length ? [allowed[0]!] : ["instagram_feed"]);
  const days = useMemo(() => expandPlan(plan), [plan]);
  const weeks = useMemo(() => calendarWeeks(days), [days]);
  const total = days.reduce((n, d) => n + d.posts.length, 0);
  const tooLong = rangeDays(plan.starts_on, plan.ends_on) > MAX_BATCH_DAYS;
  const problems = useMemo(() => planProblems(plan, {
    campaign: campaign ? { project_id: campaign.project_id, placements: allowed } : null,
    typeKeys: s.data.types.map((t) => t.key), catalog,
  }), [plan, campaign, allowed, s.data.types, catalog]);
  const blocking = problems.filter((p) => !p.warning);

  const setWeekday = (wd: number, posts: PlannedPost[]) => setPlan((p) => ({ ...p, week: { ...p.week, [String(wd)]: posts } as WeekPattern }));
  const setDayPosts = (d: string, posts: PlannedPost[] | null) => setPlan((p) => {
    const overrides = { ...p.overrides };
    if (posts === null) delete overrides[d]; else overrides[d] = posts;
    return { ...p, overrides };
  });
  // A campaign brings its project and its allowed placements; anything else is removed, and said so.
  const chooseCampaign = (id: string) => {
    const next = s.data.campaigns.find((c) => c.id === id);
    const { plan: kept, removed } = restrictPlan(plan, next?.requirements.execution_settings?.placements);
    setPlan({ ...kept, campaign_id: id || null, project_id: next ? next.project_id : plan.project_id });
    setNotice(removed ? s.text(`أُزيلت ${removed} من المنصات لأن الحملة لا تسمح بها.`, `Removed ${removed} placement(s) the campaign does not allow.`) : null);
  };
  const chooseProject = (id: string) => {
    const project = id || null;
    setPlan({ ...plan, project_id: project, campaign_id: campaign && campaign.project_id !== project ? null : plan.campaign_id });
    setNotice(null);
  };

  async function run(action: "preview" | "create") {
    setError(null); setWorking(true);
    try {
      if (action === "preview") setPreview(await previewBatch(plan));
      else { await createBatch(plan); await s.reload(); onClose(); }
    } catch (e) { setError(marketingErrorText(e, s.ar)); }
    finally { setWorking(false); }
  }

  const overloads = preview?.demand.filter((d) => d.over) ?? [];
  const stepLabel = (key: string) => {
    const named = preview?.step_labels?.[key];
    if (named) return s.ar ? named.ar : named.en;
    const step = s.data.content.flatMap((c) => (Array.isArray(c.data.alk_steps) ? (c.data.alk_steps as Array<{ key: string; label_en: string; label_ar: string }>) : [])).find((x) => x.key === key);
    return step ? (s.ar ? step.label_ar : step.label_en) : key;
  };
  const placeText = (w?: PlanPlace) => !w ? "" : w.day ? `${w.day} #${w.n}` : `${WEEKDAYS[w.weekday ?? 0]![s.ar ? 1 : 0]} #${w.n}`;
  const problemText = (p: PlanProblem) => {
    const extra = [p.detail, placeText(p.where)].filter(Boolean).join(" · ");
    const base = marketingCodeText(p.code, s.ar) ?? p.code;
    return extra ? `${base} (${extra})` : base;
  };
  const postEditor = (post: PlannedPost, onChange: (next: PlannedPost) => void) => (
    <>
      <PlacementPicker compact ar={s.ar} catalog={catalog} allowed={allowed} value={post.placements} onChange={(placements) => onChange({ ...post, placements })} />
      <PostType post={post} batchType={plan.content_type_key} types={s.data.types} catalog={catalog} ar={s.ar} onChange={(content_type_key) => onChange({ ...post, content_type_key })} />
      <PostBrief value={post.brief} fallback={plan.brief} ar={s.ar} onChange={(brief) => onChange({ ...post, brief })} />
    </>
  );
  const timeInput = (post: PlannedPost, onChange: (time: string | undefined) => void) => (
    <input aria-label={s.text("الوقت", "Time")} type="time" className="text-[11px] border border-sand rounded px-1" value={post.time ?? ""}
      title={s.text(`فارغ = ${plan.time}`, `Empty = ${plan.time}`)} onChange={(e) => onChange(e.target.value || undefined)} />
  );

  return (
    <Modal wide title={s.text("تخطيط دفعة محتوى", "Plan a content batch")} onClose={onClose}
      footer={<>
        <button className="alk-btn" onClick={onClose}>{s.text("إلغاء", "Cancel")}</button>
        <button className="alk-btn" disabled={working || blocking.length > 0} onClick={() => void run("preview")}>{s.text("معاينة الطاقة", "Preview capacity")}</button>
        <button className="alk-btn primary" disabled={working || !preview} onClick={() => void run("create")}>
          {s.text(`إنشاء ${preview?.total ?? total} عنصر`, `Create ${preview?.total ?? total} items`)}
        </button>
      </>}>
      {error && <p role="alert" className="alk-notice" style={{ marginBottom: 12 }}>{error}</p>}
      {notice && <p role="status" className="alk-notice" style={{ marginBottom: 12 }}>{notice}</p>}
      <div className="alk-fields">
        <Field label={s.text("اسم الدفعة", "Batch name")}><input value={plan.name} maxLength={120} placeholder={s.text("محتوى نوفمبر العضوي", "November organic")} onChange={(e) => setPlan({ ...plan, name: e.target.value })} /></Field>
        <Field label={s.text("المشروع", "Project")}>
          <select value={plan.project_id ?? ""} onChange={(e) => chooseProject(e.target.value)}>
            <option value="">{s.text("بدون مشروع", "No project")}</option>
            {s.data.projects.map((p) => <option key={p.id} value={p.id}>{s.projectName(p.id)}</option>)}
          </select>
        </Field>
        <Field label={s.text("من", "From")}><input type="date" value={plan.starts_on} onChange={(e) => setPlan({ ...plan, starts_on: e.target.value })} /></Field>
        <Field label={s.text("إلى", "To")} hint={tooLong ? s.text("ثلاثة أشهر كحد أقصى", "Three months at most") : `${rangeDays(plan.starts_on, plan.ends_on)} ${s.text("يوماً", "days")}`}>
          <input type="date" value={plan.ends_on} onChange={(e) => setPlan({ ...plan, ends_on: e.target.value })} />
        </Field>
        <Field label={s.text("الغرض", "Purpose")}>
          <select value={plan.purpose} onChange={(e) => setPlan({ ...plan, purpose: e.target.value as BatchPlan["purpose"], campaign_id: e.target.value === "organic" ? null : plan.campaign_id })}>
            <option value="organic">{s.text("عضوي", "Organic")}</option>
            <option value="paid">{s.text("مدفوع", "Paid")}</option>
            <option value="both">{s.text("الاثنان", "Both")}</option>
          </select>
        </Field>
        {plan.purpose !== "organic" && (
          <Field label={s.text("الحملة", "Campaign")} hint={allowed?.length ? s.text("المنصات تتبع قالب الحملة", "Placements follow the campaign preset") : undefined}>
            <select value={plan.campaign_id ?? ""} onChange={(e) => chooseCampaign(e.target.value)}>
              <option value="">{s.text("اختر الحملة", "Choose campaign")}</option>
              {s.data.campaigns.filter((c) => !plan.project_id || c.project_id === plan.project_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field label={s.text("وقت النشر الافتراضي", "Default posting time")}><input type="time" required value={plan.time} onChange={(e) => setPlan({ ...plan, time: e.target.value })} /></Field>
        <Field label={s.text("نوع المحتوى", "Content type")} hint={s.text("لكل منشور أن يختار نوعاً آخر.", "Any post can choose another type.")}>
          <select value={plan.content_type_key} onChange={(e) => setPlan({ ...plan, content_type_key: e.target.value })}>
            {s.data.types.map((t) => <option key={t.id} value={t.key}>{s.ar ? t.label_ar : t.label_en}</option>)}
          </select>
        </Field>
        <Field full label={s.text("الموجز الافتراضي", "Default brief")} hint={s.text("يُستخدم لأي منشور بلا وصف خاص به.", "Used for any post without its own description.")}><textarea rows={2} value={plan.brief} onChange={(e) => setPlan({ ...plan, brief: e.target.value })} /></Field>
      </div>

      <div className="alk-divider" />
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="alk-panel-title" style={{ margin: 0 }}>{s.text("نمط الأسبوع", "Weekly pattern")}</h3>
        <span className="alk-muted">{s.text("يتكرر على كامل الفترة. عدّل أي يوم من التقويم بالأسفل.", "Repeats over the whole range. Change any single day on the calendar below.")}</span>
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {WEEKDAYS.map(([en, ar], wd) => {
          const posts = plan.week[String(wd) as keyof WeekPattern] ?? [];
          return (
            <div key={wd} className="border border-sand rounded-xl p-2 bg-white">
              <div className="flex items-center justify-between mb-1.5">
                <strong className="text-sm">{s.ar ? ar : en}</strong>
                <span className="flex gap-1">
                  <button className="alk-btn icon" title={s.text("انسخ إلى الأحد–الخميس", "Copy to Sun–Thu")} aria-label={s.text("انسخ إلى الأحد–الخميس", "Copy to Sun–Thu")} onClick={() => setPlan((p) => ({ ...p, week: copyToWorkdays(p.week, wd) }))}><Copy size={13} /></button>
                  <button className="alk-btn icon" aria-label={s.text("أضف منشوراً", "Add post")} onClick={() => setWeekday(wd, [...posts, { placements: newPlacements(posts) }])}><Plus size={13} /></button>
                </span>
              </div>
              {!posts.length && <p className="alk-muted" style={{ margin: 0 }}>{s.text("لا نشر", "No posts")}</p>}
              {posts.map((post, i) => {
                const update = (next: PlannedPost) => setWeekday(wd, posts.map((p, j) => (j === i ? next : p)));
                return (
                  <div key={i} className="border-t border-sand/50 pt-1.5 mt-1.5">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] text-charcoal/50">#{i + 1}</span>
                      <span className="flex items-center gap-1">
                        {timeInput(post, (time) => update({ ...post, time }))}
                        <button className="alk-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => setWeekday(wd, posts.filter((_, j) => j !== i))}><Trash2 size={12} /></button>
                      </span>
                    </div>
                    {postEditor(post, update)}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="alk-divider" />
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="alk-panel-title" style={{ margin: 0 }}><CalendarRange size={16} style={{ display: "inline", marginInlineEnd: 6 }} />{s.text("التقويم", "Calendar")}</h3>
        <span className="alk-muted">{s.text(`${total} عنصر في الفترة`, `${total} items in the range`)}</span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-charcoal/50 mb-1">{WEEKDAYS.map(([en, ar]) => <span key={en}>{s.ar ? ar : en}</span>)}</div>
      <div className="grid gap-1">
        {weeks.map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 gap-1">
            {week.map((d, di) => d ? (
              <button key={d.day} type="button" onClick={() => setDay(d.day === day ? null : d.day)} aria-pressed={d.day === day}
                className={`rounded-lg border p-1.5 text-start min-h-[52px] ${d.day === day ? "border-copper ring-2 ring-copper/20" : d.overridden ? "border-dashed border-copper/60" : "border-sand"} ${d.posts.length ? "bg-white" : "bg-sand/10"}`}>
                <span className="block text-[11px] text-charcoal/50">{d.day.slice(8)}</span>
                <span className="block text-sm font-bold text-chocolate">{d.posts.length || "–"}</span>
              </button>
            ) : <span key={`b${di}`} />)}
          </div>
        ))}
      </div>
      {day && (() => {
        const d = days.find((x) => x.day === day);
        if (!d) return null;
        return (
          <div className="border border-copper/40 rounded-xl p-3 mt-2 bg-white">
            <div className="flex items-center justify-between mb-2">
              <strong className="text-sm">{day} {d.overridden && <span className="alk-muted">· {s.text("معدّل", "changed")}</span>}</strong>
              <span className="flex gap-1">
                <button className="alk-btn" onClick={() => setDayPosts(day, [...d.posts, { placements: newPlacements(d.posts) }])}><Plus size={13} />{s.text("منشور", "Post")}</button>
                <button className="alk-btn" onClick={() => setDayPosts(day, [])}>{s.text("بدون نشر", "No posts")}</button>
                {d.overridden && <button className="alk-btn" onClick={() => setDayPosts(day, null)}><Undo2 size={13} />{s.text("رجوع للنمط", "Back to pattern")}</button>}
              </span>
            </div>
            {d.posts.map((post, i) => {
              const update = (next: PlannedPost) => setDayPosts(day, d.posts.map((p, j) => (j === i ? next : p)));
              return (
                <div key={i} className="flex items-start gap-2 border-t border-sand/50 pt-2 mt-2">
                  <span className="text-[11px] text-charcoal/50 mt-1">#{i + 1}</span>
                  <div className="flex-1 grid gap-1.5">{postEditor(post, update)}</div>
                  <span className="flex flex-col items-end gap-1">
                    {timeInput(post, (time) => update({ ...post, time }))}
                    <button className="alk-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => setDayPosts(day, d.posts.filter((_, j) => j !== i))}><Trash2 size={12} /></button>
                  </span>
                </div>
              );
            })}
          </div>
        );
      })()}

      {problems.length > 0 && (
        <>
          <div className="alk-divider" />
          <div className="alk-notice" role="status">
            <p style={{ fontWeight: 700, marginBottom: 6 }}>
              <AlertTriangle size={14} style={{ display: "inline", marginInlineEnd: 6 }} />
              {blocking.length ? s.text("أصلح هذه قبل المعاينة:", "Fix these before previewing:") : s.text("تنبيهات:", "Worth a look:")}
            </p>
            <ul style={{ margin: 0, paddingInlineStart: 18 }}>
              {problems.map((p, i) => <li key={i} style={p.warning ? { opacity: 0.8 } : undefined}>{problemText(p)}</li>)}
            </ul>
          </div>
        </>
      )}

      {preview && (
        <>
          <div className="alk-divider" />
          <h3 className="alk-panel-title">{s.text("المعاينة", "Preview")}</h3>
          <div className="alk-kpis" style={{ marginBottom: 12 }}>
            <div className="alk-kpi"><label>{s.text("عناصر", "Items")}</label><strong>{preview.total}</strong></div>
            <div className="alk-kpi"><label>{s.text("ملفات مطلوبة", "Files to produce")}</label><strong>{preview.items.reduce((n, i) => n + i.sizes.length, 0)}</strong></div>
            <div className="alk-kpi"><label>{s.text("أيام فوق الطاقة", "Days over capacity")}</label><strong>{new Set(overloads.map((o) => o.day)).size}</strong></div>
            <div className="alk-kpi"><label>{s.text("تبدأ متأخرة", "Start too late")}</label><strong>{preview.items.filter((i) => i.late).length}</strong></div>
          </div>
          {overloads.length > 0 ? (
            <div className="alk-notice" role="status">
              <p style={{ fontWeight: 700, marginBottom: 6 }}><AlertTriangle size={14} style={{ display: "inline", marginInlineEnd: 6 }} />{s.text("هذه الأيام تتجاوز طاقة الفريق — يمكنك الإنشاء على أي حال، أو تخفيف الأيام، أو إضافة أعضاء، أو رفع الطاقة.", "These days exceed the team's capacity — you can still create, or lighten those days, add members, or raise capacity.")}</p>
              <ul style={{ margin: 0, paddingInlineStart: 18, maxHeight: 240, overflowY: "auto" }}>
                {overloads.map((o) => (
                  <li key={`${o.day}${o.role_id}${o.step_key}`}>{o.day} · {stepLabel(o.step_key)} · {o.people === 0 ? s.text("لا يوجد أحد بهذا الدور", "nobody holds this role") : `${o.demand} / ${o.capacity}`}</li>
                ))}
              </ul>
            </div>
          ) : <p className="alk-muted">{s.text("الفريق لديه طاقة كافية لكل الأيام.", "The team has capacity on every day.")}</p>}
        </>
      )}
    </Modal>
  );
}
