import { useHas } from "@/lib/access/useAccess";
import { useDesignerApi } from "@/lib/studioDesigner/client";
import { ErrorNotice, Status, useStudio } from "../../StudioWorkspace";
import { Field } from "../../StudioForms";
import { useAct, useLoad } from "../common";

/**
 * The company's own switches for the designer: whether it works at all, and whether
 * it may use paid picture edits (more sky around a picture). Both are ai.manage's;
 * the deployment's capability (config/studio-designer.json) and its worker have to
 * be on as well before anything is drawn. What it uses shows on Settings > AI use,
 * in riyals, under image design.
 */
export function DesignerSettingsCard() {
  const s = useStudio();
  const api = useDesignerApi();
  const canAi = useHas("technical", "ai.manage");
  const setup = useLoad(() => api.setup());
  const { busy, run } = useAct();
  const d = setup.data;
  const save = (payload: Record<string, unknown>) => run(async () => { await api.act("designer_switch", payload); await setup.reload(); }, s.text("حُفظ.", "Saved."));
  return (
    <section className="app-card">
      <div className="app-card-top">
        <h3 className="app-panel-title">{s.text("المصمم", "The designer")}</h3>
        {d && <Status tone={d.enabled ? "success" : "attention"}>{d.enabled ? s.text("مفعّل", "On") : s.text("غير مفعّل", "Off")}</Status>}
      </div>
      <ErrorNotice error={setup.error} />
      <p className="app-sidebar-note">{s.text("ما يستخدمه المصمم من الذكاء الاصطناعي يظهر في «استخدام الذكاء الاصطناعي» تحت «تصميم الصور». لا يبدأ المصمم حتى يُفعَّل هنا ويعمل عامل الذكاء الاصطناعي لهذه الشركة.", "What the designer uses shows on AI use, under Image design. The designer starts only when it is on here and this company's AI worker is running.")}</p>
      {d && (
        <div className="app-fields">
          <Field full label={s.text("التشغيل", "Switch")}>
            <label className="app-check"><input type="checkbox" disabled={!canAi || busy} checked={d.enabled} onChange={(e) => void save({ is_enabled: e.target.checked })} />{s.text("السماح للمصمم بالعمل لهذه الشركة", "Let the designer work for this company")}</label>
          </Field>
          <Field full label={s.text("تعديل الصور", "Picture edits")}>
            <label className="app-check"><input type="checkbox" disabled={!canAi || busy} checked={d.picture_edits_enabled} onChange={(e) => void save({ picture_edits_enabled: e.target.checked })} />{s.text("إضافة سماء حول الصورة حين يقع الكلام على المبنى (تُحتسب كل صورة في استخدام الذكاء الاصطناعي)", "Add sky around a picture when the words land on the building (each picture counts in AI use)")}</label>
          </Field>
        </div>
      )}
    </section>
  );
}
