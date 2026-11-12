import { useEffect, useState } from "react";
import { useHas } from "@/lib/access/useAccess";
import { DEFAULT_AD_SETTINGS, type PaidAdSettings } from "@/lib/metaConnection/adSettings";
import { paidAdsApi, type PaidAdsApi } from "@/lib/paidAds/client";
import { useAppStore } from "@/stores/appStore";
import { ErrorNotice, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";

/**
 * Paid ad settings: everything a company used to have fixed in code. campaigns.view
 * reads them, campaigns.manage saves them, and the server copies them into a plan
 * when a campaign is prepared. Each company's Meta IDs and token stay in its
 * deployment's environment values, never here.
 */
export function AdSettingsCard({ api = paidAdsApi }: { api?: PaidAdsApi }) {
  const s = useStudio();
  const addToast = useAppStore((x) => x.addToast);
  const canEdit = useHas("marketing", "campaigns.manage");
  const [value, setValue] = useState<PaidAdSettings>(DEFAULT_AD_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audiences, setAudiences] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    void api.settings().then((v) => { if (live) { setValue(v); setLoaded(true); } }).catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [api]);
  const set = <K extends keyof PaidAdSettings>(k: K, v: PaidAdSettings[K]) => setValue((x) => ({ ...x, [k]: v }));
  async function loadAudiences() {
    setBusy(true); setError(null);
    try { setAudiences(await api.audiences()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setError(null);
    try {
      setValue(await api.saveSettings(value));
      addToast(s.text("حُفظت الإعدادات.", "Settings saved."), "success");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const off = !canEdit || !loaded;
  return (
    <section className="app-card" aria-label={s.text("إعدادات الإعلانات المدفوعة", "Paid ad settings")}>
      <h3 className="app-panel-title">{s.text("إعدادات الإعلانات المدفوعة", "Paid ad settings")}</h3>
      <p className="app-sidebar-note">{s.text("تنطبق على الحملات التي تُجهَّز من الآن. معرّفات ميتا الخاصة بالشركة تبقى في إعدادات النظام.", "These apply to campaigns prepared from now on. The company's Meta IDs stay in its deployment settings.")}</p>
      <ErrorNotice error={error} />
      <div className="app-fields">
        <Field label={s.text("مواضع إنستغرام", "Instagram placements")}>
          <div className="app-stack">
            <label className="app-check"><input type="checkbox" disabled={off} checked={value.instagram_feed} onChange={(e) => set("instagram_feed", e.target.checked)} />{s.text("الفيد", "Feed")}</label>
            <label className="app-check"><input type="checkbox" disabled={off} checked={value.instagram_stories_reels} onChange={(e) => set("instagram_stories_reels", e.target.checked)} />{s.text("الستوري والريلز", "Stories and Reels")}</label>
            <label className="app-check"><input type="checkbox" disabled={off} checked={value.mobile_only} onChange={(e) => set("mobile_only", e.target.checked)} />{s.text("الجوال فقط", "Mobile only")}</label>
          </div>
        </Field>
        <Field label={s.text("الوجهة الافتراضية", "Default destination")}>
          <select disabled={off} value={value.default_destination} onChange={(e) => set("default_destination", e.target.value as PaidAdSettings["default_destination"])}>
            <option value="whatsapp">{s.text("واتساب", "WhatsApp")}</option>
            <option value="website">{s.text("موقع إلكتروني", "Website")}</option>
            <option value="instant_form">{s.text("نموذج فوري", "Instant form")}</option>
          </select>
        </Field>
        <Field label={s.text("رابط واتساب", "WhatsApp link")} hint={s.text("بصيغة wa.me ورقم الشركة", "A wa.me link with the company's number")}>
          <input disabled={off} dir="ltr" value={value.whatsapp_link} placeholder="https://wa.me/" onChange={(e) => set("whatsapp_link", e.target.value)} />
        </Field>
        <Field label={s.text("الرابط الاحتياطي", "Fallback link")} hint={s.text("يُستخدم حين لا تحدد الحملة رابطاً", "Used when a campaign names no link")}>
          <input disabled={off} dir="ltr" value={value.fallback_link} placeholder="https://" onChange={(e) => set("fallback_link", e.target.value)} />
        </Field>
        <Field label={s.text("العملة", "Currency")} hint={s.text("يجب أن تطابق عملة حساب الإعلانات", "Must match the ad account's currency")}>
          <input disabled={off} dir="ltr" maxLength={3} value={value.currency} onChange={(e) => set("currency", e.target.value.toUpperCase())} />
        </Field>
        <Field label={s.text("أقل ميزانية كاملة", "Smallest lifetime budget")} hint={s.text("تبقى خانة الحفظ القديمة كما هي، وتُستخدم كحد أدنى للميزانية الكاملة.", "The existing storage field is retained and used as the lifetime-budget minimum.")}>
          <input disabled={off} type="number" min={1} value={value.min_daily_budget} onChange={(e) => set("min_daily_budget", Number(e.target.value))} />
        </Field>
        <Field full label={s.text("الجمهور المحفوظ", "Saved Audience")}>
          <div className="app-stack">
            <div className="app-meta-row">
              <select disabled={off} value={value.saved_audience_id ?? ""} onChange={(e) => {
                const picked = audiences.find((a) => a.id === e.target.value);
                setValue((x) => ({ ...x, saved_audience_id: e.target.value || null, saved_audience_name: picked?.name ?? (e.target.value ? x.saved_audience_name : ""), saved_audience_required: e.target.value ? x.saved_audience_required : false }));
              }}>
                <option value="">{s.text("بلا جمهور محفوظ", "No Saved Audience")}</option>
                {value.saved_audience_id && !audiences.some((a) => a.id === value.saved_audience_id) && <option value={value.saved_audience_id}>{value.saved_audience_name || value.saved_audience_id}</option>}
                {audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <button className="app-btn" disabled={off || busy} onClick={() => void loadAudiences()}>{s.text("جلب من ميتا", "Load from Meta")}</button>
            </div>
            <label className="app-check"><input type="checkbox" disabled={off || !value.saved_audience_id} checked={value.saved_audience_required} onChange={(e) => set("saved_audience_required", e.target.checked)} />{s.text("لا تُجهَّز حملة دونه", "No campaign is prepared without it")}</label>
          </div>
        </Field>
      </div>
      {canEdit
        ? <button className="app-btn primary" disabled={busy || !loaded} onClick={() => void save()}>{s.text("حفظ الإعدادات", "Save settings")}</button>
        : <p className="app-sidebar-note">{s.text("يعدّلها من يملك صلاحية إدارة الحملات.", "Someone who can manage campaigns edits these.")}</p>}
    </section>
  );
}
