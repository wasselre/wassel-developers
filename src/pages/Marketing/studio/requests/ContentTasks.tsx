import { MarketingFieldControl } from '../../StandardControls';
import { Tabs } from '@/components/ui/standard/Tabs';
import { MarketingSelect, MarketingTick } from '../../StandardControls';
import { MarketingButton } from '../../StandardControls';
import { MarketingPageTitle } from '../../StandardControls';
import { useState } from "react";
import { SocialNav } from "../../social/SocialPage";
import { useHas } from "@/lib/access/useAccess";
import { BatchPlanner } from "../../BatchPlanner";
import { BatchList } from "../../BatchList";
import { useLocation } from "react-router-dom";
import { AlertCircle, CalendarRange, Layers } from "lucide-react";
import { approved, openTask, overdue, filterContent, stepsFor, type ContentFilters } from "@/lib/marketingOS/app";
import { useStudio, StudioEmpty, PlusButton, dateText } from "../../StudioWorkspace";
import { ContentTable } from './ContentTable';
import { NewContent } from './NewContent';

export function ContentTasks() {
  const s = useStudio();
  const canPlan = useHas("marketing", "content.plan");
  const [planning, setPlanning] = useState(false);
  const [listing, setListing] = useState(false);
  const location = useLocation();
  const [mine, setMine] = useState(location.pathname === "/m/my-work");
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState<ContentFilters>({
    project: "",
    purpose: "",
    type: "",
    stage: "",
    owner: "",
    overdue: false,
    query: "",
  });
  const filters = { ...f, project: s.project };
  const items = filterContent(s.data, filters, mine, s.userId);
  const scoped = s.data.content.filter(
    (c) => !s.project || c.project_id === s.project,
  );
  const waiting = scoped.filter((c) => openTask(c, s.data.tasks)?.blocked);
  const own = scoped.filter(
    (c) => openTask(c, s.data.tasks)?.assignee_user_id === s.userId,
  );
  const stages = [
    ...new Map(
      [
        ...s.data.content.flatMap((c) => stepsFor(c, s.data.versions)),
        ...s.data.versions.flatMap((v) => v.definition.metadata?.steps ?? []),
      ].map((x) => [x.key, x]),
    ).values(),
  ];
  return (
    <>
      <div className="app-section-head">
        <div>
          <MarketingPageTitle>{s.text("المنشورات", "Posts")}</MarketingPageTitle>
          <p>
            {s.text(
              "المهمة هي المرحلة التالية على المحتوى. افتح العنصر لتكتب أو تراجع أو تنتج.",
              "A task is the next stage on a creative. Open an item to write, review or produce.",
            )}
          </p>
        </div>
        {canPlan && <div className="app-actions">
          <MarketingButton className="app-btn" onClick={() => setListing(true)}>
            <Layers size={15} />
            {s.text("الدفعات", "Batches")}
          </MarketingButton>
          <MarketingButton className="app-btn" onClick={() => setPlanning(true)}>
            <CalendarRange size={15} />
            {s.text("تخطيط دفعة", "Plan a batch")}
          </MarketingButton>
          <PlusButton onClick={() => setCreating(true)}>
            {s.text("محتوى جديد", "New content")}
          </PlusButton>
        </div>}
      </div>
      <SocialNav />
      <div className="app-kpis">
        {[
          [s.text("يتطلب عملي", "Needs my action"), own.length],
          [
            s.text("قيد الإنتاج", "In production"),
            scoped.filter((c) => openTask(c, s.data.tasks)).length,
          ],
          [
            s.text("متأخر", "Overdue"),
            scoped.filter((c) => overdue(c, s.data.tasks)).length,
          ],
          [
            s.text("معتمد للتنفيذ", "Approved for execution"),
            scoped.filter((c) => approved(c, s.data.tasks)).length,
          ],
        ].map(([label, value], i) => (
          <div className="app-kpi" key={i}>
            <label>{label}</label>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <Tabs label={s.text('عرض المحتوى', 'Content view')} selectedKey={mine ? 'mine' : 'all'} onChange={(key) => setMine(key === 'mine')} items={[{ key: 'mine', label: s.text('مهامي', 'My Work'), content: null }, { key: 'all', label: s.text('جميع المحتوى', 'All Content'), content: null }]} />
      <div className="app-filters">
        <MarketingFieldControl label={s.text("بحث المحتوى", "Search content")} child={<input
          aria-label={s.text("بحث المحتوى", "Search content")}
          value={f.query}
          placeholder={s.text("ابحث عن محتوى…", "Search content…")}
          onChange={(e) => setF({ ...f, query: e.target.value })}
        />} />
        <MarketingSelect label={s.text("الغرض", "Purpose")} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}><option value="">{s.text("جميع الأغراض", "All purposes")}</option><option value="paid">{s.text("مدفوع", "Paid")}</option><option value="organic">{s.text("عضوي", "Organic")}</option><option value="both">{s.text("كلاهما", "Both")}</option></MarketingSelect>
        <MarketingSelect label={s.text("نوع المحتوى", "Content type")} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="">{s.text("جميع الأنواع", "All types")}</option>{s.data.types.map((t) => (
            <option key={t.id} value={t.id}>
              {s.ar ? t.label_ar : t.label_en}
            </option>
          ))}</MarketingSelect>
        <MarketingSelect label={s.text("المرحلة", "Stage")} value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })}><option value="">{s.text("جميع المراحل", "All stages")}</option>{stages.map((t) => (
            <option key={t.key} value={t.key}>
              {s.ar ? t.label_ar : t.label_en}
            </option>
          ))}<option value="approved">{s.text("معتمد", "Approved")}</option></MarketingSelect>
        <MarketingSelect label={s.text("المسؤول", "Owner")} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}><option value="">{s.text("كل المسؤولين", "All owners")}</option><option value="unassigned">{s.text("غير مسند", "Unassigned")}</option>{s.data.people.map((p) => (
            <option key={p.id} value={p.id}>
              {s.personName(p.id)}
            </option>
          ))}</MarketingSelect>
        <div className="app-check">
          <MarketingTick label={<>{s.text("المتأخر فقط", "Overdue only")}</>} checked={f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked })} />

        </div>
      </div>
      {waiting.length > 0 && (
        <div className="app-notice">
          <AlertCircle size={16} />
          {s.text(
            `${waiting.length} عناصر متوقفة. افتحها لعرض السبب وتغيير المسؤول أو إزالة العائق.`,
            `${waiting.length} items are blocked. Open them to see the reason, reassign or clear the blocker.`,
          )}
        </div>
      )}
      {items.length ? (
        <ContentTable items={items} />
      ) : (
        <StudioEmpty
          title={
            mine
              ? s.text(
                  "لا مهام مطلوبة منك الآن",
                  "No work needs your action right now",
                )
              : s.text("مساحة إنتاج المحتوى", "Your content production space")
          }
          description={
            mine
              ? s.text(
                  "ستظهر هنا المراحل المسندة إليك. استخدم جميع المحتوى لعرض العمل غير المسند وبقية الفريق.",
                  "Stages assigned to you appear here. All Content includes unassigned work and the rest of the team.",
                )
              : s.text(
                  "أنشئ محتوى مدفوعاً أو عضوياً، ثم انتقل من الموجز إلى الكتابة والإنتاج والاعتماد.",
                  "Create paid or organic content, then move from brief through writing, production and approval.",
                )
          }
          action={
            canPlan ? <PlusButton onClick={() => setCreating(true)}>
              {s.text("محتوى جديد", "New content")}
            </PlusButton> : undefined
          }
        />
      )}
      {s.data.standalone.some(
        (t) =>
          t.status === "open" &&
          (!mine || t.assignee_user_id === s.userId) &&
          (!s.project || t.project_id === s.project),
      ) && (
        <details className="app-card" style={{ marginTop: 18 }}>
          <summary>
            {s.text("مهام مساندة مستقلة", "Standalone support assignments")}
          </summary>
          {s.data.standalone
            .filter(
              (t) =>
                t.status === "open" &&
                (!mine || t.assignee_user_id === s.userId) &&
                (!s.project || t.project_id === s.project),
            )
            .map((t) => (
              <div className="app-comment" key={t.id}>
                <strong>{t.title}</strong>
                <p>{t.details}</p>
                <span className="app-muted">
                  {s.personName(t.assignee_user_id)} ·{" "}
                  {dateText(t.due_at, s.ar)}
                </span>
              </div>
            ))}
        </details>
      )}
      {creating && <NewContent onClose={() => setCreating(false)} />}
      {planning && <BatchPlanner onClose={() => setPlanning(false)} />}
      {listing && <BatchList onClose={() => setListing(false)} />}
    </>
  );
}
