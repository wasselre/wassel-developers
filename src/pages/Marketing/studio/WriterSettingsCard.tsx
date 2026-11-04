import { Link } from "react-router-dom";
import { useHas } from "@/lib/access/useAccess";
import { studioWriter } from "../../../../config/runtimeBindings.js";
import { useWriterApi } from "@/lib/studioWriter/client";
import { WRITER_MODELS } from "@/lib/studioWriter/core";
import { ErrorNotice, Status, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { useAct, useLoad } from "./common";

/** A company chooses a quality, never a supplier's model (docs/ai-billing.md). */
const MODEL_LABELS: Record<string, { ar: string; en: string }> = {
  "claude-opus-5-5": { ar: "أعلى جودة", en: "Highest quality" },
  "claude-sonnet-5-5": { ar: "أسرع وأقل تكلفة", en: "Faster, costs less" },
};

/**
 * The company's own switch for the writer, and the profile new cards start with.
 * The switch is ai.manage's; the deployment's capability (config/studio-writer.json)
 * and its worker have to be on as well before anything is written.
 */
export function WriterSettingsCard() {
  const s = useStudio();
  const api = useWriterApi();
  const canAi = useHas("technical", "ai.manage");
  const canBrand = useHas("marketing", "studio.brand");
  const setup = useLoad(() => api.setup());
  const profiles = useLoad(() => api.profiles());
  const { busy, run } = useAct();
  const d = setup.data;
  const save = (payload: Record<string, unknown>) => run(async () => { await api.act("writer_switch", payload); await setup.reload(); }, s.text("حُفظ.", "Saved."));
  return (
    <section className="app-card">
      <div className="app-card-top">
        <h3 className="app-panel-title">{s.text("الكاتب", "The writer")}</h3>
        {d && <Status tone={d.enabled && studioWriter.activation.enabled ? "success" : "attention"}>{!d.enabled ? s.text("غير مفعّل", "Off")
          : studioWriter.activation.enabled ? s.text("مفعّل", "On") : s.text("مفعّل هنا، ولم تبدأ وصل تشغيله بعد", "On here; Wassel has not started it yet")}</Status>}
      </div>
      <ErrorNotice error={setup.error ?? profiles.error} />
      <p className="app-sidebar-note">
        {s.text("يبدأ الكاتب حين يُفعَّل هنا وتبدأ وصل تشغيله لشركتك. كل عملية له تظهر بتكلفتها بالريال في ", "The writer starts once it is on here and Wassel has started it for your company. Each of its AI actions shows with its cost in riyals in ")}
        <Link to="/settings/ai-usage">{s.text("استخدام الذكاء الاصطناعي", "AI use")}</Link>.
      </p>
      {d && (
        <div className="app-fields">
          <Field full label={s.text("التشغيل", "Switch")}>
            <label className="app-check"><input type="checkbox" disabled={!canAi || busy} checked={d.enabled} onChange={(e) => void save({ is_enabled: e.target.checked })} />{s.text("السماح للكاتب بالعمل لهذه الشركة", "Let the writer work for this company")}</label>
          </Field>
          <Field label={s.text("جودة الكتابة", "Writing quality")}>
            <select disabled={!canAi || busy} value={d.writer_model} onChange={(e) => void save({ writer_model: e.target.value })}>
              {WRITER_MODELS.map((m) => <option key={m} value={m}>{MODEL_LABELS[m] ? s.text(MODEL_LABELS[m].ar, MODEL_LABELS[m].en) : s.text("أخرى", "Other")}</option>)}
            </select>
          </Field>
          <Field label={s.text("جودة القراءة والفحص", "Reading and checking quality")}>
            <select disabled={!canAi || busy} value={d.reader_model} onChange={(e) => void save({ reader_model: e.target.value })}>
              {WRITER_MODELS.map((m) => <option key={m} value={m}>{MODEL_LABELS[m] ? s.text(MODEL_LABELS[m].ar, MODEL_LABELS[m].en) : s.text("أخرى", "Other")}</option>)}
            </select>
          </Field>
          <Field full label={s.text("الملف الذي تبدأ به البطاقات الجديدة", "The profile new cards start with")}>
            <select disabled={!canBrand || busy} value={d.default_profile_id ?? ""} onChange={(e) => void run(async () => { await api.act("default_profile", { profile_id: e.target.value || null }); await setup.reload(); }, s.text("حُفظ.", "Saved."))}>
              <option value="">{s.text("بلا ملف افتراضي", "No default")}</option>
              {(profiles.data ?? []).filter((p) => p.status === "approved").map((p) => <option key={p.id} value={p.id}>{p.profile_no} · {s.ar ? p.name_ar : p.name_en}</option>)}
            </select>
          </Field>
        </div>
      )}
    </section>
  );
}
