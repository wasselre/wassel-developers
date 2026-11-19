import { useMarketingAction as useAct } from '../../MarketingFeedback';
import { useMarketingSignedUrls } from '../../MarketingFeedback';
import { useMarketingDesignerApi as useDesignerApi, MarketingReadFeedback } from '../../MarketingFeedback';
import { MarketingButton } from '../../StandardControls';
import { MarketingPageTitle } from '../../StandardControls';
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { useDesignerLive, } from "@/lib/studioDesigner/client";
import { Status, dateText, useStudio } from "../../StudioWorkspace";
import { Field } from "../../StudioForms";
import { useLoad } from "../common";
import { DESIGN_STEP, DrawnTile } from "./common";

/** One design: its sizes as drawn and checked, and the decision. Redrawing keeps the words and the profile version. */
export function DesignPage() {
  const s = useStudio();
  const api = useDesignerApi();
  const { designId = "" } = useParams();
  const q = useLoad(() => api.design(designId), [designId]);
  const profiles = useLoad(() => api.profiles());
  useDesignerLive(["mos_designs"], () => void q.reload());
  const canMake = useHas("marketing", "designer.make");
  const canApprove = useHas("marketing", "designer.approve");
  const { busy, run , feedback, notice } = useAct();
  const [contentId, setContentId] = useState("");
  const d = q.data;
  const setup = useLoad(() => api.setup());
  const off = setup.data?.enabled === false;
  const pics = useMarketingSignedUrls(useMemo(() => (d?.renders ?? []).map((r) => r.path), [d?.renders]));
  const profile = (profiles.data ?? []).find((p) => p.id === d?.profile_id);
  const content = useMemo(() => s.data.content.filter((c) => !d || !c.project_id || c.project_id === d.project_id), [s.data.content, d]);
  const act = (action: string, extra: Record<string, unknown> = {}, done?: string) => run(async () => { await api.act(action, { design_id: designId, ...extra }); await q.reload(); }, done);
  return (
    <>{feedback}{notice}
      {!d && <MarketingPageTitle>{s.text('تصميم', 'Design')}</MarketingPageTitle>}
      <Link className="app-back" to="/m/studio/designer">
        {s.ar ? <ArrowRight size={14} /> : <ArrowLeft size={14} />} {s.text("كل التصاميم", "All designs")}
      </Link>
      <MarketingReadFeedback reads={[q, profiles, setup, pics]} />
      {!q.loading && !q.error && !q.denied && q.data === null && <p className="app-muted">{s.text("التصميم غير موجود.", "That design was not found.")}</p>}
      {d && (
        <>
          <div className="app-section-head">
            <div>
              <span className="app-eyebrow">{s.projectName(d.project_id)} · {profile ? `${profile.profile_no} · ${s.ar ? profile.name_ar : profile.name_en}` : "—"} · v{d.profile_version}</span>
              <MarketingPageTitle>{d.words?.headline ?? s.text("تصميم لم يُرسم بعد", "A design not drawn yet")}</MarketingPageTitle>
              <p>{dateText(d.updated_at, s.ar, true)}</p>
            </div>
            <Status tone={DESIGN_STEP[d.step].tone}>{s.ar ? DESIGN_STEP[d.step].ar : DESIGN_STEP[d.step].en}</Status>
          </div>
          {d.attention && <div className="app-notice danger" role="alert"><AlertCircle size={17} /><span>{d.attention}</span></div>}
          <div className="app-meta-row">
            {canMake && (d.step === "brief" || d.step === "review") && (
              <MarketingButton className="app-btn primary" disabled={busy || off} title={off ? s.text("المصمم غير مفعّل لهذه الشركة بعد.", "The designer is not switched on for this company yet.") : undefined} onClick={() => void act("design_draw", {}, s.text("بدأ الرسم.", "Drawing started."))} busy={Boolean(busy)}>
                {d.renders.length ? s.text("ارسمه من جديد", "Draw it again") : s.text("ارسم التصميم", "Draw the design")}
              </MarketingButton>
            )}
            {canApprove && d.step === "review" && d.renders.length > 0 && (
              <MarketingButton className="app-btn primary" disabled={busy} onClick={() => void act("design_approve", {}, s.text("اعتُمد التصميم.", "Design approved."))} busy={Boolean(busy)}>{s.text("اعتمد التصميم", "Approve the design")}</MarketingButton>
            )}
            {canApprove && d.step === "approved" && (
              <MarketingButton className="app-btn" disabled={busy} onClick={() => void act("design_reopen")} busy={Boolean(busy)}>{s.text("أعده للمراجعة", "Back to review")}</MarketingButton>
            )}
            {canMake && d.step !== "drawing" && (
              <MarketingButton className="app-btn" disabled={busy} onClick={() => void act("design_archive", {}, s.text("أُرشف.", "Archived."))} busy={Boolean(busy)}>{s.text("أرشفة", "Archive")}</MarketingButton>
            )}
          </div>
          {d.step === "drawing" && <p className="app-muted">{s.text("يُرسم الآن ويُفحص. تظهر المقاسات هنا حين تنتهي.", "Being drawn and checked. The sizes show here when they are done.")}</p>}
          {d.renders.length > 0 && (
            <div className="dz-tiles">
              {d.renders.map((r) => <DrawnTile key={r.path} d={r} url={pics.urls[r.path]} />)}
            </div>
          )}
          {d.words && (
            <section className="app-card">
              <h3 className="app-panel-title">{s.text("الكلمات المرسومة", "The words drawn")}</h3>
              <p><strong>{d.words.headline}</strong></p>
              {d.words.sub && <p>{d.words.sub}</p>}
              {d.words.benefits.length > 0 && <ul>{d.words.benefits.map((b) => <li key={b}>{b}</li>)}</ul>}
              {d.words.caption && <p className="app-muted dz-caption">{d.words.caption}</p>}
            </section>
          )}
          {canMake && d.step === "approved" && (
            <section className="app-card">
              <h3 className="app-panel-title">{s.text("أرسله إلى المحتوى", "Send it to content")}</h3>
              <p className="app-sidebar-note">{s.text("تُضاف المقاسات ملفاتٍ نهائية لعنصر المحتوى، وتطبّق قاعدة البيانات قواعدها: يجب أن يكون العنصر في خطوة التصميم.", "The sizes are added as the content item's final files, and the database applies its rules: the item must be at its design step.")}</p>
              {d.content_id && <p>{s.text("أُرسل إلى:", "Sent to:")} <Link to={`/m/content/${d.content_id}`}>{s.data.content.find((c) => c.id === d.content_id)?.title ?? d.content_id}</Link></p>}
              <div className="app-fields">
                <Field full label={s.text("عنصر المحتوى", "The content item")}>
                  <select value={contentId} onChange={(e) => setContentId(e.target.value)}>
                    <option value="">{s.text("اختر عنصر محتوى", "Choose a content item")}</option>
                    {content.map((c) => <option key={c.id} value={c.id}>{c.ref} · {c.title}</option>)}
                  </select>
                </Field>
              </div>
              <MarketingButton className="app-btn primary" disabled={busy || !contentId} onClick={() => void act("design_send", { content_id: contentId }, s.text("أُرسلت المقاسات إلى المحتوى.", "The sizes went to the content item."))} busy={Boolean(busy)}>
                {s.text("أرسل", "Send")}
              </MarketingButton>
            </section>
          )}
        </>
      )}
    </>
  );
}
