import { DatePicker } from '@/components/ui/standard/DatePicker';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { MarketingFieldControl } from './StandardControls';
import { MarketingButton } from './StandardControls';
/**
 * Plan a batch of content: a date range, a weekly pattern (what to post on
 * each weekday and where), per-day changes on the calendar, then a preview of
 * every item with its sizes and the team's capacity before anything is made.
 * The plan is checked here with the server's own rules, so a problem points at
 * its post before preview instead of failing at create. Each post picks its
 * platforms, then placements; its format follows from them.
 */
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { formatTime } from "@/components/ui/standard/dates";
import { itemWords } from "./studio/requests/blockedWords";
import { AlertTriangle, CalendarRange, ChevronDown, Copy, Plus, Trash2, Undo2 } from "lucide-react";
import {
  calendarWeeks, copyToWorkdays, expandPlan, MAX_BATCH_DAYS, planProblems, rangeDays, restrictPlan,
  type BatchPlan, type BatchPreview, type PlanPlace, type PlanProblem, type PlannedPost, type WeekPattern,
} from "@/lib/marketingOS/planning";
import { normalizeSpec } from "@/lib/marketingOS/formats";
import { marketingCodeText } from "@/lib/marketingOS/errors";
import { ErrorNotice, useStudio } from "./StudioWorkspace";
import { useHas } from "@/lib/access/useAccess";
import { MarketingReadFeedback, useMarketingApi, useMarketingDraft, useMarketingFence, useMarketingRead, marketingSafeError, marketingFailure } from "./MarketingFeedback";
import { Field, Modal, MarketingFormApiContext } from "./StudioForms";
import { PostSpecEditor } from "./PlacementPicker";

const WEEKDAYS: Array<[string, string]> = [["Sun", "الأحد"], ["Mon", "الإثنين"], ["Tue", "الثلاثاء"], ["Wed", "الأربعاء"], ["Thu", "الخميس"], ["Fri", "الجمعة"], ["Sat", "السبت"]];
const firstOfNextMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** What this one post is about; it becomes the content item's brief. */
export function PostBrief({ value, fallback, ar, onChange }: { value?: string; fallback: string; ar: boolean; onChange: (brief: string | undefined) => void }) {
  return (
    <MarketingFieldControl label={ar ? "وصف المحتوى" : "Content description"} child={<textarea rows={2} aria-label={ar ? "وصف المحتوى" : "Content description"} value={value ?? ""}
      placeholder={fallback.trim() ? (ar ? `وصف المحتوى — وإلا: ${fallback.trim()}` : `Description — otherwise: ${fallback.trim()}`) : (ar ? "وصف المحتوى أو موجزه" : "Describe what this post should be")}
      onChange={(e) => onChange(e.target.value || undefined)}
      className="w-full mt-1.5 text-xs border border-sand rounded-lg px-2 py-1.5 resize-y" />} />
  );
}

/**
 * Makes a month's (or a period's) posts in one go. Opened from a monthly plan («اصنع منشورات الشهر»): `range` is the
 * plan's month and `onCreated` gathers the new batch's posts into that plan (docs/marketing/plans.md).
 */
export function BatchPlanner({ onClose, range, onCreated }: {
  onClose: () => void;
  range?: { starts_on: string; ends_on: string; name?: string };
  onCreated?: (batchId: string) => void | Promise<void>;
}) {
  const s = useStudio();
  const api = useMarketingApi(useContext(MarketingFormApiContext)), fence = useMarketingFence();
  const canPlan = useHas("marketing", "content.plan");
  const catalogRead = useMarketingRead(() => api.placements());
  const catalog = catalogRead.data ?? [];
  const start = firstOfNextMonth();
  const [initial] = useState<BatchPlan>(() => ({
    id: crypto.randomUUID(),
    name: range?.name ?? "", starts_on: range?.starts_on ?? iso(start), ends_on: range?.ends_on ?? iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0))),
    time: "10:00", purpose: "organic", project_id: s.project || null, campaign_id: null, brief: "",
    week: { 0: [{ placements: ["instagram_feed", "facebook_feed"], format: "image" }] }, overrides: {},
  }));
  const [plan, setPlan, clearDraft] = useMarketingDraft(range ? `marketing-batch-plan-${range.starts_on}` : 'marketing-batch-plan', initial, { ready: catalogRead.data !== null, canEdit: canPlan, version: 'new-batch', clean: (value) => {
    const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const text = (key: string, fallback = '') => typeof row[key] === 'string' ? row[key] as string : fallback;
    const date = (key: string, fallback: string) => { const raw = text(key); const parsed = new Date(raw + 'T00:00:00Z'); return /^\d{4}-\d{2}-\d{2}$/.test(raw) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw ? raw : fallback; };
    const posts = (input: unknown): PlannedPost[] => !Array.isArray(input) ? [] : input.slice(0, 300).filter((item) => item && typeof item === 'object').map((item: Record<string, unknown>) => ({
      placements: Array.isArray(item.placements) ? item.placements.filter((key): key is string => typeof key === 'string' && catalog.some((place) => place.key === key)) : [],
      ...(typeof item.format === 'string' && ['image', 'video', 'carousel'].includes(item.format) ? { format: item.format as PlannedPost['format'] } : {}),
      ...(typeof item.slides === 'number' && Number.isFinite(item.slides) ? { slides: item.slides } : {}),
      ...(typeof item.time === 'string' ? { time: item.time } : {}), ...(typeof item.brief === 'string' ? { brief: item.brief } : {}),
      ...(typeof item.content_type_key === 'string' ? { content_type_key: item.content_type_key } : {}),
    }));
    const entries = (value: unknown) => value && typeof value === 'object' ? Object.entries(value as Record<string, unknown>) : [];
    return { id: typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id) ? row.id : initial.id, name: text('name'), starts_on: date('starts_on', initial.starts_on), ends_on: date('ends_on', initial.ends_on), time: text('time', initial.time),
      purpose: ['organic', 'paid', 'both'].includes(text('purpose')) ? row.purpose as BatchPlan['purpose'] : 'organic', project_id: s.data.projects.some((project) => project.id === row.project_id) ? String(row.project_id) : null,
      campaign_id: s.data.campaigns.some((campaign) => campaign.id === row.campaign_id) ? String(row.campaign_id) : null, brief: text('brief'),
      week: Object.fromEntries(entries(row.week).filter(([key]) => /^[0-6]$/.test(key)).map(([key, value]) => [key, posts(value)])) as WeekPattern,
      overrides: Object.fromEntries(entries(row.overrides).filter(([key]) => /^\d{4}-\d{2}-\d{2}$/.test(key)).slice(0, MAX_BATCH_DAYS).map(([key, value]) => [key, posts(value)])),
    };
  } });
  const [day, setDay] = useState<string | null>(null);
  // The weekly post whose details are open, under the week and as wide as it.
  const [openPost, setOpenPost] = useState<{ wd: number; i: number } | null>(null);
  const [preview, setPreview] = useState<BatchPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const problemsId = useId(), postId = useId();
  // «تم» brings the person back to the post in its day, the button they pressed to open it.
  const closePost = (post: string) => { document.querySelector<HTMLElement>(`[data-post="${post}"]`)?.focus(); setOpenPost(null); };
  // On a phone the details stand under all seven days: the window moves to them, and not at all when they already show.
  useEffect(() => { if (openPost) document.getElementById(postId)?.scrollIntoView?.({ block: 'nearest' }); }, [openPost, postId]);
  const operation = useRef(false), failedAction = useRef<"preview" | "create">("preview");
  const cancel = () => { if (!operation.current) { clearDraft(initial); onClose(); } };
  useEffect(() => setPreview(null), [plan]);

  const campaign = plan.purpose !== "organic" ? s.data.campaigns.find((c) => c.id === plan.campaign_id) : undefined;
  const allowed = campaign?.requirements.execution_settings?.placements ?? null;
  // A new post repeats the last one's platforms and format.
  const newPost = (posts: PlannedPost[]): PlannedPost => {
    const last = posts[posts.length - 1];
    return last ? { placements: [...last.placements], format: last.format, ...(last.slides ? { slides: last.slides } : {}) }
      : normalizeSpec({ placements: allowed?.length ? [allowed[0]!] : ["instagram_feed"], format: "image" }, catalog);
  };
  const days = useMemo(() => expandPlan(plan), [plan]);
  const weeks = useMemo(() => calendarWeeks(days), [days]);
  const total = days.reduce((n, d) => n + d.posts.length, 0);
  const tooLong = rangeDays(plan.starts_on, plan.ends_on) > MAX_BATCH_DAYS;
  const problems = useMemo(() => planProblems(plan, {
    campaign: campaign ? { project_id: campaign.project_id, placements: allowed } : null, catalog,
  }), [plan, campaign, allowed, catalog]);
  const blocking = problems.filter((p) => !p.warning);

  const setWeekday = (wd: number, posts: PlannedPost[]) => setPlan((p) => ({ ...p, week: { ...p.week, [String(wd)]: posts } as WeekPattern }));
  const setDayPosts = (d: string, posts: PlannedPost[] | null) => setPlan((p) => {
    const overrides = { ...p.overrides };
    if (posts === null) delete overrides[d]; else overrides[d] = posts;
    return { ...p, overrides };
  });
  const undo = useOptionalUndo(), livePlan = useRef({ plan, canPlan, working }); livePlan.current = { plan, canPlan, working };
  const changePosts = (next: BatchPlan) => {
    const old = { week: plan.week, overrides: plan.overrides };
    setPlan(next);
    undo?.show({ message: s.text('تغيّر نمط المنشورات.', 'Post pattern changed.'), duration: 5000, undo: () => {
      const current = livePlan.current;
      if (!fence.current() || !current.canPlan || current.working || JSON.stringify([current.plan.week, current.plan.overrides]) !== JSON.stringify([next.week, next.overrides])) throw new Error(marketingFailure(s.ar, true));
      setPlan((value) => ({ ...value, ...old }));
    } });
  };
  // A campaign brings its project and its allowed placements; anything else is removed, and said so.
  const chooseCampaign = (id: string) => {
    const next = s.data.campaigns.find((c) => c.id === id);
    const { plan: kept, removed } = restrictPlan(plan, next?.requirements.execution_settings?.placements);
    const fit = (posts: PlannedPost[]) => posts.map((post) => normalizeSpec(post, catalog));
    setPlan({ ...kept, campaign_id: id || null, project_id: next ? next.project_id : plan.project_id,
      week: Object.fromEntries(Object.entries(kept.week).map(([d, posts]) => [d, fit(posts ?? [])])) as WeekPattern,
      overrides: Object.fromEntries(Object.entries(kept.overrides).map(([d, posts]) => [d, fit(posts)])) });
    setNotice(removed ? s.text(`أُزيلت ${removed} من المنصات لأن الحملة لا تسمح بها.`, `Removed ${removed} placement(s) the campaign does not allow.`) : null);
  };
  const chooseProject = (id: string) => {
    const project = id || null;
    setPlan({ ...plan, project_id: project, campaign_id: campaign && campaign.project_id !== project ? null : plan.campaign_id });
    setNotice(null);
  };

  async function run(action: "preview" | "create") {
    if (operation.current || !fence.current() || !canPlan || !catalogRead.data || catalogRead.loading || blocking.length || (action === 'create' && !preview)) return false;
    operation.current = true; failedAction.current = action; setError(null); setWorking(true);
    try {
      if (action === 'preview') { const result = await api.previewBatch(plan); fence.assert(); setPreview(result); }
      else { await api.createBatch(plan); fence.assert(); clearDraft(initial); if (onCreated && plan.id) await onCreated(plan.id); await s.reload().catch(() => {}); fence.assert(); onClose(); }
      return true;
    } catch (reason) { if (fence.current()) setError(marketingSafeError(reason, s.ar)); return false; }
    finally { operation.current = false; if (fence.current()) setWorking(false); }
  }

  const overloads = preview?.demand.filter((d) => d.over) ?? [];
  const stepLabel = (key: string) => {
    const named = preview?.step_labels?.[key];
    if (named) return s.ar ? named.ar : named.en;
    const step = s.data.content.flatMap((c) => (Array.isArray(c.data.app_steps) ? (c.data.app_steps as Array<{ key: string; label_en: string; label_ar: string }>) : [])).find((x) => x.key === key);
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
      <PostSpecEditor compact ar={s.ar} catalog={catalog} allowed={allowed} value={post} onChange={onChange} />
      <PostBrief value={post.brief} fallback={plan.brief} ar={s.ar} onChange={(brief) => onChange({ ...post, brief })} />
    </>
  );
  const placeName = (key: string) => { const place = catalog.find((p) => p.key === key); return place ? (s.ar ? place.name_ar : place.name_en) : key; };
  const opened = openPost ? (plan.week[String(openPost.wd) as keyof WeekPattern] ?? [])[openPost.i] : undefined;
  const timeInput = (post: PlannedPost, onChange: (time: string | undefined) => void) => (
    <MarketingFieldControl label={s.text("الوقت", "Time")} child={<input aria-label={s.text("الوقت", "Time")} type="time" className="text-[11px] border border-sand rounded px-1" value={post.time ?? ""}
      title={s.text(`بلا اختيار: ${formatTime(plan.time, "ar")}`, `Left empty: ${formatTime(plan.time, "en")}`)} onChange={(e) => onChange(e.target.value || undefined)} />} />
  );

  return (
    <Modal wide title={s.text("تخطيط دفعة محتوى", "Plan a content batch")} onClose={cancel} busy={working}
      footer={<>
        <button className="app-btn" onClick={cancel}>{s.text("إلغاء", "Cancel")}</button>
        <button className="app-btn" title={blocking[0] && problemText(blocking[0])} disabled={working || !canPlan || !catalogRead.data || catalogRead.loading || blocking.length > 0} onClick={() => void run("preview")}>{s.text("معاينة الطاقة", "Preview capacity")}</button>
        <button className="app-btn primary" title={s.text("عاين الطاقة أولاً.", "Preview the capacity first.")} aria-describedby={blocking.length ? problemsId : undefined} disabled={working || !canPlan || !preview} onClick={() => void run("create")}>
          {s.text(`إنشاء ${itemWords(preview?.total ?? total, true, true)}`, `Create ${itemWords(preview?.total ?? total, false)}`)}
        </button>
      </>}>
      <MarketingReadFeedback reads={[catalogRead]} /><ErrorNotice error={error} onClose={() => setError(null)} onRetry={async () => { if (!await run(failedAction.current)) throw new Error("batch_retry_refused"); }} />
      <fieldset className="marketing-form-fields marketing-batch-plan" disabled={working || !canPlan || !catalogRead.data}>
      {notice && <p role="status" className="app-notice" style={{ marginBottom: 12 }}>{notice}</p>}
      <div className="app-fields">
        <Field label={s.text("اسم الدفعة", "Batch name")}><input value={plan.name} maxLength={120} placeholder={s.text("مثال: محتوى الشهر العضوي", "For example: This month's organic posts")} onChange={(e) => setPlan({ ...plan, name: e.target.value })} /></Field>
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
        <Field full label={s.text("الموجز الافتراضي", "Default brief")} hint={s.text("يُستخدم لأي منشور بلا وصف خاص به.", "Used for any post without its own description.")}><textarea rows={2} value={plan.brief} onChange={(e) => setPlan({ ...plan, brief: e.target.value })} /></Field>
      </div>

      <div className="app-divider" />
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="app-panel-title" style={{ margin: 0 }}>{s.text("نمط الأسبوع", "Weekly pattern")}</h3>
        <span className="app-muted">{s.text("يتكرر على كامل الفترة. عدّل أي يوم من التقويم بالأسفل.", "Repeats over the whole range. Change any single day on the calendar below.")}</span>
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {WEEKDAYS.map(([en, ar], wd) => {
          const posts = plan.week[String(wd) as keyof WeekPattern] ?? [];
          return (
            <div key={wd} className="border border-sand rounded-xl p-2 bg-white">
              <div className="flex items-center justify-between mb-1.5">
                <strong className="text-sm">{s.ar ? ar : en}</strong>
                <span className="flex gap-1">
                  <MarketingButton className="app-btn icon" title={s.text("انسخ إلى الأحد–الخميس", "Copy to Sun–Thu")} aria-label={s.text("انسخ إلى الأحد–الخميس", "Copy to Sun–Thu")} onClick={() => changePosts({ ...plan, week: copyToWorkdays(plan.week, wd) })}><Copy size={13} /></MarketingButton>
                  <MarketingButton className="app-btn icon" aria-label={s.text("أضف منشوراً", "Add post")} onClick={() => { setWeekday(wd, [...posts, newPost(posts)]); setOpenPost({ wd, i: posts.length }); }}><Plus size={13} /></MarketingButton>
                </span>
              </div>
              {!posts.length && <p className="app-muted" style={{ margin: 0 }}>{s.text("لا نشر", "No posts")}</p>}
              {posts.map((post, i) => {
                const on = openPost?.wd === wd && openPost.i === i;
                return (
                  <button key={i} type="button" className="rq-post" data-post={`${wd}-${i}`} aria-expanded={on} aria-controls={on ? postId : undefined} onClick={() => setOpenPost(on ? null : { wd, i })}>
                    <span><strong>#{i + 1} · <bdi>{formatTime(post.time || plan.time, s.ar ? "ar" : "en")}</bdi></strong><span>{post.placements.map(placeName).join(s.ar ? "، " : ", ") || s.text("اختر المنصات", "Choose the platforms")}</span></span>
                    <ChevronDown aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      {openPost && opened && (() => {
        const { wd, i } = openPost, posts = plan.week[String(wd) as keyof WeekPattern] ?? [];
        const update = (next: PlannedPost) => setWeekday(wd, posts.map((p, j) => (j === i ? next : p)));
        return (
          <section className="rq-post-details" id={postId} aria-label={placeText({ weekday: wd, n: i + 1 })}>
            <div className="rq-post-details__head">
              <strong>{placeText({ weekday: wd, n: i + 1 })}</strong>
              {timeInput(opened, (time) => update({ ...opened, time }))}
              <span>
                <MarketingButton className="app-btn" onClick={() => { changePosts({ ...plan, week: { ...plan.week, [String(wd)]: posts.filter((_, j) => j !== i) } }); setOpenPost(null); }}><Trash2 size={20} />{s.text("حذف المنشور", "Remove the post")}</MarketingButton>
                <MarketingButton className="app-btn" onClick={() => closePost(`${wd}-${i}`)}>{s.text("تم", "Done")}</MarketingButton>
              </span>
            </div>
            {postEditor(opened, update)}
          </section>
        );
      })()}

      <div className="app-divider" />
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="app-panel-title" style={{ margin: 0 }}><CalendarRange size={16} style={{ display: "inline", marginInlineEnd: 6 }} />{s.text("التقويم", "Calendar")}</h3>
        <span className="app-muted">{s.text(`${itemWords(total, true)} في الفترة`, `${itemWords(total, false)} in the range`)}</span>
      </div>
      <div className="marketing-batch-calendar">
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-charcoal/50 mb-1">{WEEKDAYS.map(([en, ar]) => <span key={en}>{s.ar ? ar : en}</span>)}</div>
      <div className="grid gap-1">
        {weeks.map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 gap-1">
            {week.map((d, di) => d ? (
              <button key={d.day} type="button" onClick={() => setDay(d.day === day ? null : d.day)} aria-pressed={d.day === day} aria-label={`${d.day} · ${d.posts.length} ${s.text("منشور", "posts")}`}
                className={`rounded-lg border p-1.5 text-start min-h-[52px] ${d.day === day ? "border-copper ring-2 ring-copper/20" : d.overridden ? "border-dashed border-copper/60" : "border-sand"} ${d.posts.length ? "bg-white" : "bg-sand/10"}`}>
                <span className="block text-[11px] text-charcoal/50">{d.day.slice(8)}</span>
                <span className="block text-sm font-bold text-chocolate">{d.posts.length || "–"}</span>
              </button>
            ) : <span key={`b${di}`} />)}
          </div>
        ))}
      </div>
      </div>
      <div className="marketing-batch-day-picker"><DatePicker label={s.text('اختر اليوم', 'Choose a day')} allowPast min={plan.starts_on} max={plan.ends_on} value={day ?? ''} onChange={(value) => setDay(value || null)} clearable /></div>
      {day && (() => {
        const d = days.find((x) => x.day === day);
        if (!d) return null;
        return (
          <div className="border border-copper/40 rounded-xl p-3 mt-2 bg-white">
            <div className="flex items-center justify-between mb-2">
              <strong className="text-sm">{day} {d.overridden && <span className="app-muted">· {s.text("معدّل", "changed")}</span>}</strong>
              <span className="flex gap-1">
                <MarketingButton className="app-btn" onClick={() => setDayPosts(day, [...d.posts, newPost(d.posts)])}><Plus size={13} />{s.text("منشور", "Post")}</MarketingButton>
                <MarketingButton className="app-btn" onClick={() => changePosts({ ...plan, overrides: { ...plan.overrides, [day]: [] } })}>{s.text("بدون نشر", "No posts")}</MarketingButton>
                {d.overridden && <MarketingButton className="app-btn" onClick={() => setDayPosts(day, null)}><Undo2 size={13} />{s.text("رجوع للنمط", "Back to pattern")}</MarketingButton>}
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
                    <MarketingButton className="app-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => changePosts({ ...plan, overrides: { ...plan.overrides, [day]: d.posts.filter((_, j) => j !== i) } })}><Trash2 size={12} /></MarketingButton>
                  </span>
                </div>
              );
            })}
          </div>
        );
      })()}

      {problems.length > 0 && (
        <>
          <div className="app-divider" />
          <div className="app-notice" role="status" id={problemsId}>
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
          <div className="app-divider" />
          <h3 className="app-panel-title">{s.text("المعاينة", "Preview")}</h3>
          <div className="app-kpis" style={{ marginBottom: 12 }}>
            <div className="app-kpi"><label>{s.text("عناصر", "Items")}</label><strong>{preview.total}</strong></div>
            <div className="app-kpi"><label>{s.text("ملفات مطلوبة", "Files to produce")}</label><strong>{preview.items.reduce((n, i) => n + i.sizes.reduce((m, z) => m + (z.count ?? 1), 0), 0)}</strong></div>
            <div className="app-kpi"><label>{s.text("أيام فوق الطاقة", "Days over capacity")}</label><strong>{new Set(overloads.map((o) => o.day)).size}</strong></div>
            <div className="app-kpi"><label>{s.text("تبدأ متأخرة", "Start too late")}</label><strong>{preview.items.filter((i) => i.late).length}</strong></div>
          </div>
          {overloads.length > 0 ? (
            <div className="app-notice" role="status">
              <p style={{ fontWeight: 700, marginBottom: 6 }}><AlertTriangle size={14} style={{ display: "inline", marginInlineEnd: 6 }} />{s.text("هذه الأيام تتجاوز طاقة الفريق — يمكنك الإنشاء على أي حال، أو تخفيف الأيام، أو إضافة أعضاء، أو رفع الطاقة.", "These days exceed the team's capacity — you can still create, or lighten those days, add members, or raise capacity.")}</p>
              <ul style={{ margin: 0, paddingInlineStart: 18, maxHeight: 240, overflowY: "auto" }}>
                {overloads.map((o) => (
                  <li key={`${o.day}${o.role_id}${o.step_key}`}>{o.day} · {stepLabel(o.step_key)} · {o.people === 0 ? s.text("لا يوجد أحد بهذا الدور", "nobody holds this role") : `${o.demand} / ${o.capacity}`}</li>
                ))}
              </ul>
            </div>
          ) : <p className="app-muted">{s.text("الفريق لديه طاقة كافية لكل الأيام.", "The team has capacity on every day.")}</p>}
        </>
      )}
      </fieldset>
    </Modal>
  );
}
