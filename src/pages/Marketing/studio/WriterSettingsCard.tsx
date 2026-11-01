import { useHas } from "@/lib/access/useAccess";
import { useWriterApi } from "@/lib/studioWriter/client";
import { WRITER_MODELS } from "@/lib/studioWriter/core";
import { ErrorNotice, Status, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { useAct, useLoad } from "./common";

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
        {d && <Status tone={d.enabled ? "success" : "attention"}>{d.enabled ? s.text("مفعّل", "On") : s.text("غير مفعّل", "Off")}</Status>}
      </div>
      <ErrorNotice error={setup.error ?? profiles.error} />
      <p className="app-sidebar-note">{s.text("كل نداء للذكاء الاصطناعي يُسجَّل في سجل الاستخدام. لا يبدأ الكاتب حتى يُفعَّل هنا ويعمل عامل الكاتب لهذه الشركة.", "Every AI call is recorded in the usage log. The writer starts only when it is on here and this company's writer worker is running.")}</p>
      {d && (
        <div className="app-fields">
          <Field full label={s.text("التشغيل", "Switch")}>
            <label className="app-check"><input type="checkbox" disabled={!canAi || busy} checked={d.enabled} onChange={(e) => void save({ is_enabled: e.target.checked })} />{s.text("السماح للكاتب بالعمل لهذه الشركة", "Let the writer work for this company")}</label>
          </Field>
          <Field label={s.text("نموذج الكتابة", "Writing model")}>
            <select disabled={!canAi || busy} value={d.writer_model} onChange={(e) => void save({ writer_model: e.target.value })}>
              {WRITER_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
          <Field label={s.text("نموذج القراءة والفحص", "Reading and checking model")}>
            <select disabled={!canAi || busy} value={d.reader_model} onChange={(e) => void save({ reader_model: e.target.value })}>
              {WRITER_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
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
