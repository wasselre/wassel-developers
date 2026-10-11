/**
 * Plan a batch of content: a date range, a weekly pattern (what to post on
 * each weekday and where), per-day changes on the calendar, then a preview of
 * every item with its sizes and the team's capacity before anything is made.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarRange, Copy, Plus, Trash2, Undo2 } from "lucide-react";
import {
  calendarWeeks, createBatch, expandPlan, loadPlacements, previewBatch, rangeDays,
  type BatchPlan, type BatchPreview, type Placement, type PlannedPost, type WeekPattern,
} from "@/lib/marketingOS/planning";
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

export function BatchPlanner({ onClose }: { onClose: () => void }) {
  const s = useStudio();
  const start = firstOfNextMonth();
  const [plan, setPlan] = useState<BatchPlan>({
    name: "", starts_on: iso(start), ends_on: iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0))),
    time: "10:00", content_type_key: "post", purpose: "organic", project_id: s.project || null, campaign_id: null, brief: "",
    week: { 0: [{ placements: ["instagram_feed", "facebook_feed"] }] }, overrides: {},
  });
  const [catalog, setCatalog] = useState<Placement[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [preview, setPreview] = useState<BatchPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => { void loadPlacements().then(setCatalog).catch((e) => setError(String(e.message ?? e))); }, []);
  useEffect(() => setPreview(null), [plan]);

  const campaign = s.data.campaigns.find((c) => c.id === plan.campaign_id);
  const allowed = plan.purpose !== "organic" ? campaign?.requirements.execution_settings?.placements ?? null : null;
  const days = useMemo(() => expandPlan(plan), [plan]);
  const weeks = useMemo(() => calendarWeeks(days), [days]);
  const total = days.reduce((n, d) => n + d.posts.length, 0);
  const tooLong = rangeDays(plan.starts_on, plan.ends_on) > 93;

  const setWeekday = (wd: number, posts: PlannedPost[]) => setPlan((p) => ({ ...p, week: { ...p.week, [String(wd)]: posts } as WeekPattern }));
  const setDayPosts = (d: string, posts: PlannedPost[] | null) => setPlan((p) => {
    const overrides = { ...p.overrides };
    if (posts === null) delete overrides[d]; else overrides[d] = posts;
    return { ...p, overrides };
  });
  const copyToWeekdays = (wd: number) => {
    const posts = plan.week[String(wd) as keyof WeekPattern] ?? [];
    setPlan((p) => ({ ...p, week: Object.fromEntries([0, 1, 2, 3, 4].map((d) => [String(d), posts.map((x) => ({ ...x, placements: [...x.placements] }))])) as WeekPattern }));
  };

  async function run(action: "preview" | "create") {
    setError(null); setWorking(true);
    try {
      if (action === "preview") setPreview(await previewBatch(plan));
      else { await createBatch(plan); await s.reload(); onClose(); }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setWorking(false); }
  }

  const overloads = preview?.demand.filter((d) => d.over) ?? [];
  const stepLabel = (key: string) => {
    const step = s.data.content.flatMap((c) => (Array.isArray(c.data.alk_steps) ? (c.data.alk_steps as Array<{ key: string; label_en: string; label_ar: string }>) : [])).find((x) => x.key === key);
    return step ? (s.ar ? step.label_ar : step.label_en) : key;
  };

  return (
    <Modal wide title={s.text("تخطيط دفعة محتوى", "Plan a content batch")} onClose={onClose}
      footer={<>
        <button className="alk-btn" onClick={onClose}>{s.text("إلغاء", "Cancel")}</button>
        <button className="alk-btn" disabled={working || !total || tooLong || !plan.name.trim()} onClick={() => void run("preview")}>{s.text("معاينة الطاقة", "Preview capacity")}</button>
        <button className="alk-btn primary" disabled={working || !preview} onClick={() => void run("create")}>
          {s.text(`إنشاء ${preview?.total ?? total} عنصر`, `Create ${preview?.total ?? total} items`)}
        </button>
      </>}>
      {error && <p role="alert" className="alk-notice" style={{ marginBottom: 12 }}>{error}</p>}
      <div className="alk-fields">
        <Field label={s.text("اسم الدفعة", "Batch name")}><input value={plan.name} placeholder={s.text("محتوى نوفمبر العضوي", "November organic")} onChange={(e) => setPlan({ ...plan, name: e.target.value })} /></Field>
        <Field label={s.text("المشروع", "Project")}>
          <select value={plan.project_id ?? ""} onChange={(e) => setPlan({ ...plan, project_id: e.target.value || null })}>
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
          <Field label={s.text("الحملة", "Campaign")} hint={allowed ? s.text("المواضع تتبع قالب الحملة", "Placements follow the campaign preset") : undefined}>
            <select value={plan.campaign_id ?? ""} onChange={(e) => setPlan({ ...plan, campaign_id: e.target.value || null })}>
              <option value="">{s.text("اختر الحملة", "Choose campaign")}</option>
              {s.data.campaigns.filter((c) => !plan.project_id || c.project_id === plan.project_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field label={s.text("وقت النشر الافتراضي", "Default posting time")}><input type="time" value={plan.time} onChange={(e) => setPlan({ ...plan, time: e.target.value })} /></Field>
        <Field label={s.text("نوع المحتوى", "Content type")}>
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
                  <button className="alk-btn icon" title={s.text("انسخ لأيام العمل", "Copy to Sun–Thu")} aria-label={s.text("انسخ لأيام العمل", "Copy to Sun–Thu")} onClick={() => copyToWeekdays(wd)}><Copy size={13} /></button>
                  <button className="alk-btn icon" aria-label={s.text("أضف منشوراً", "Add post")} onClick={() => setWeekday(wd, [...posts, { placements: posts[posts.length - 1]?.placements ?? ["instagram_feed"] }])}><Plus size={13} /></button>
                </span>
              </div>
              {!posts.length && <p className="alk-muted" style={{ margin: 0 }}>{s.text("لا نشر", "No posts")}</p>}
              {posts.map((post, i) => (
                <div key={i} className="border-t border-sand/50 pt-1.5 mt-1.5">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] text-charcoal/50">#{i + 1}</span>
                    <span className="flex items-center gap-1">
                      <input aria-label={s.text("الوقت", "Time")} type="time" className="text-[11px] border border-sand rounded px-1" value={post.time ?? ""} placeholder={plan.time}
                        onChange={(e) => setWeekday(wd, posts.map((p, j) => (j === i ? { ...p, time: e.target.value || undefined } : p)))} />
                      <button className="alk-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => setWeekday(wd, posts.filter((_, j) => j !== i))}><Trash2 size={12} /></button>
                    </span>
                  </div>
                  <PlacementPicker compact ar={s.ar} catalog={catalog} allowed={allowed} value={post.placements}
                    onChange={(next) => setWeekday(wd, posts.map((p, j) => (j === i ? { ...p, placements: next } : p)))} />
                  <PostBrief value={post.brief} fallback={plan.brief} ar={s.ar}
                    onChange={(brief) => setWeekday(wd, posts.map((p, j) => (j === i ? { ...p, brief } : p)))} />
                </div>
              ))}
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
        const d = days.find((x) => x.day === day)!;
        return (
          <div className="border border-copper/40 rounded-xl p-3 mt-2 bg-white">
            <div className="flex items-center justify-between mb-2">
              <strong className="text-sm">{day} {d.overridden && <span className="alk-muted">· {s.text("معدّل", "changed")}</span>}</strong>
              <span className="flex gap-1">
                <button className="alk-btn" onClick={() => setDayPosts(day, [...d.posts, { placements: d.posts[d.posts.length - 1]?.placements ?? ["instagram_feed"] }])}><Plus size={13} />{s.text("منشور", "Post")}</button>
                <button className="alk-btn" onClick={() => setDayPosts(day, [])}>{s.text("بدون نشر", "No posts")}</button>
                {d.overridden && <button className="alk-btn" onClick={() => setDayPosts(day, null)}><Undo2 size={13} />{s.text("رجوع للنمط", "Back to pattern")}</button>}
              </span>
            </div>
            {d.posts.map((post, i) => (
              <div key={i} className="flex items-start gap-2 border-t border-sand/50 pt-2 mt-2">
                <span className="text-[11px] text-charcoal/50 mt-1">#{i + 1}</span>
                <div className="flex-1 grid gap-1.5">
                  <PlacementPicker compact ar={s.ar} catalog={catalog} allowed={allowed} value={post.placements} onChange={(next) => setDayPosts(day, d.posts.map((p, j) => (j === i ? { ...p, placements: next } : p)))} />
                  <PostBrief value={post.brief} fallback={plan.brief} ar={s.ar} onChange={(brief) => setDayPosts(day, d.posts.map((p, j) => (j === i ? { ...p, brief } : p)))} />
                </div>
                <button className="alk-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => setDayPosts(day, d.posts.filter((_, j) => j !== i))}><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        );
      })()}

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
              <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                {overloads.slice(0, 12).map((o) => (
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
