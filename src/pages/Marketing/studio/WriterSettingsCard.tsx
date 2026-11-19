import { useMarketingSettings } from '../MarketingFeedback';
import { MarketingButton } from '../StandardControls';
import { useMarketingWriterApi as useWriterApi, MarketingReadFeedback } from '../MarketingFeedback';
import { MarketingTick } from '../StandardControls';
import { Link } from "react-router-dom";
import { useHas } from "@/lib/access/useAccess";
import { studioWriter } from "../../../../config/runtimeBindings.js";
import { WRITER_MODELS } from "@/lib/studioWriter/core";
import { Status, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { useLoad } from "./common";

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
  const d = setup.data;
  type Preferences = { enabled: boolean; writer_model: string; reader_model: string; default_profile_id: string | null };
  const initial: Preferences | null = d && profiles.data ? { enabled: d.enabled, writer_model: d.writer_model, reader_model: d.reader_model, default_profile_id: d.default_profile_id } : null;
  const empty: Preferences = { enabled: false, writer_model: '', reader_model: '', default_profile_id: null };
  const preferences = useMarketingSettings('marketing-writer-settings', initial, empty, canAi || canBrand, (value) => {
    const row = value && typeof value === 'object' ? value as Record<string, unknown> : {}, base = initial ?? empty;
    const model = (key: 'writer_model' | 'reader_model') => canAi && typeof row[key] === 'string' && WRITER_MODELS.includes(row[key] as typeof WRITER_MODELS[number]) ? String(row[key]) : base[key];
    const profile = canBrand && (row.default_profile_id == null || profiles.data?.some((item) => item.id === row.default_profile_id && item.status === 'approved')) ? row.default_profile_id == null ? null : String(row.default_profile_id) : base.default_profile_id;
    return { enabled: canAi && typeof row.enabled === 'boolean' ? row.enabled : base.enabled, writer_model: model('writer_model'), reader_model: model('reader_model'), default_profile_id: profile };
  }, async (patch, acknowledge) => {
    const keys = (['enabled', 'writer_model', 'reader_model'] as const).filter((key) => Object.prototype.hasOwnProperty.call(patch, key));
    if (keys.length) {
      if (!canAi) throw new Error('permission_required');
      const payload = Object.fromEntries(keys.map((key) => [key === 'enabled' ? 'is_enabled' : key, patch[key]]));
      await api.act('writer_switch', payload); acknowledge([...keys]);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'default_profile_id')) {
      if (!canBrand) throw new Error('permission_required');
      await api.act('default_profile', { profile_id: patch.default_profile_id }); acknowledge(['default_profile_id']);
    }
    await setup.reload();
  });
  const { busy, feedback, notice } = preferences;
  return (
    <section className="app-card">{feedback}{notice}
      <div className="app-card-top">
        <h3 className="app-panel-title">{s.text("الكاتب", "The writer")}</h3>
        {d && <Status tone={d.enabled && studioWriter.activation.enabled ? "success" : "attention"}>{!d.enabled ? s.text("غير مفعّل", "Off")
          : studioWriter.activation.enabled ? s.text("مفعّل", "On") : s.text("مفعّل هنا، ولم يُشغَّل لشركتك بعد", "On here; not started for your company yet")}</Status>}
      </div>
      <MarketingReadFeedback reads={[setup, profiles]} />
      <p className="app-sidebar-note">
        {s.text("يبدأ الكاتب حين يُفعَّل هنا ويُشغَّل لشركتك. كل عملية له تظهر بتكلفتها بالريال في ", "The writer starts once it is on here and it has been started for your company. Each of its AI actions shows with its cost in riyals in ")}
        <Link to="/settings/ai-usage">{s.text("استخدام الذكاء الاصطناعي", "AI use")}</Link>.
      </p>
      {d && profiles.data && (
        <div className="app-fields">
          <Field full label={s.text("التشغيل", "Switch")}>
            <div className="app-check"><MarketingTick label={<>{s.text("السماح للكاتب بالعمل لهذه الشركة", "Let the writer work for this company")}</>} disabled={!canAi || busy} checked={preferences.draft.enabled} onChange={(e) => preferences.change({ enabled: e.target.checked })} /></div>
          </Field>
          <Field label={s.text("جودة الكتابة", "Writing quality")}>
            <select disabled={!canAi || busy} value={preferences.draft.writer_model} onChange={(e) => preferences.change({ writer_model: e.target.value })}>
              {WRITER_MODELS.map((m) => <option key={m} value={m}>{MODEL_LABELS[m] ? s.text(MODEL_LABELS[m].ar, MODEL_LABELS[m].en) : s.text("أخرى", "Other")}</option>)}
            </select>
          </Field>
          <Field label={s.text("جودة القراءة والفحص", "Reading and checking quality")}>
            <select disabled={!canAi || busy} value={preferences.draft.reader_model} onChange={(e) => preferences.change({ reader_model: e.target.value })}>
              {WRITER_MODELS.map((m) => <option key={m} value={m}>{MODEL_LABELS[m] ? s.text(MODEL_LABELS[m].ar, MODEL_LABELS[m].en) : s.text("أخرى", "Other")}</option>)}
            </select>
          </Field>
          <Field full label={s.text("الملف الذي تبدأ به البطاقات الجديدة", "The profile new cards start with")}>
            <select disabled={!canBrand || busy || !profiles.data} value={preferences.draft.default_profile_id ?? ""} onChange={(e) => preferences.change({ default_profile_id: e.target.value || null })}>
              <option value="">{s.text("بلا ملف افتراضي", "No default")}</option>
              {(profiles.data ?? []).filter((p) => p.status === "approved").map((p) => <option key={p.id} value={p.id}>{p.profile_no} · {s.ar ? p.name_ar : p.name_en}</option>)}
            </select>
          </Field>
        </div>
      )}
      {preferences.partiallySaved && <p role="status" className="app-sidebar-note">{s.text('حُفظ جزء من التغييرات. إعادة المحاولة تحفظ ما بقي فقط.', 'Some changes were saved. Retry saves only what is still pending.')}</p>}
      {preferences.pending && <div className="marketing-savebar"><p role="status" className="app-sidebar-note">{s.text('تغييراتك بانتظار الحفظ.', 'Your changes are waiting to be saved.')}</p><MarketingButton busy={busy} disabled={busy || !d} onClick={preferences.save}>{s.text('حفظ التغييرات المعلقة', 'Save pending changes')}</MarketingButton></div>}
    </section>
  );
}
