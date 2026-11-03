import { useHas } from "@/lib/access/useAccess";
import { useDesignerApi } from "@/lib/studioDesigner/client";
import { ErrorNotice, Status, useStudio } from "../../StudioWorkspace";
import { Field } from "../../StudioForms";
import { useAct, useLoad } from "../common";

const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

/**
 * The company's own switches for the designer: whether it works at all, and whether
 * it may pay for picture edits (more sky around a picture, about $0.04 each). Both
 * are ai.manage's; the deployment's capability (config/studio-designer.json) and its
 * worker have to be on as well before anything is drawn.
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
      <p className="app-sidebar-note">{s.text("كل نداء للذكاء الاصطناعي وكل تعديل صورة يُسجَّل في سجل الاستخدام. لا يبدأ المصمم حتى يُفعَّل هنا ويعمل عامل المصمم لهذه الشركة.", "Every AI call and every picture edit is recorded in the usage log. The designer starts only when it is on here and this company's designer worker is running.")}</p>
      {d && (
        <div className="app-fields">
          <Field full label={s.text("التشغيل", "Switch")}>
            <label className="app-check"><input type="checkbox" disabled={!canAi || busy} checked={d.enabled} onChange={(e) => void save({ is_enabled: e.target.checked })} />{s.text("السماح للمصمم بالعمل لهذه الشركة", "Let the designer work for this company")}</label>
          </Field>
          <Field full label={s.text("تعديل الصور", "Picture edits")}>
            <label className="app-check"><input type="checkbox" disabled={!canAi || busy} checked={d.picture_edits_enabled} onChange={(e) => void save({ picture_edits_enabled: e.target.checked })} />{s.text("إضافة سماء حول الصورة حين يقع الكلام على المبنى (مدفوع، نحو ٠٫٠٤ دولار للصورة)", "Add sky around a picture when the words land on the building (paid, about $0.04 a picture)")}</label>
          </Field>
          <Field label={s.text("نموذج القراءة والفحص", "Reading and checking model")}>
            <select disabled={!canAi || busy} value={d.reader_model} onChange={(e) => void save({ reader_model: e.target.value })}>
              {MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
          <Field label={s.text("نموذج بناء الملفات", "Profile drafting model")}>
            <select disabled={!canAi || busy} value={d.builder_model} onChange={(e) => void save({ builder_model: e.target.value })}>
              {MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
        </div>
      )}
    </section>
  );
}
