import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import { uploadFile } from "@/lib/files/client";
import { privateFileUrl } from "@/lib/files/privateUrls";
import { supabase } from "@/lib/supabase";
import { useWriterApi } from "@/lib/studioWriter/client";
import { CTA_PRESETS, EMPTY_BRAND, POST_GOALS, type BrandCta, type BrandGoalChange, type BrandRule, type BrandSettings, type CompanyFacts } from "@/lib/studioWriter/core";
import { ErrorNotice, useStudio } from "../StudioWorkspace";
import { Field } from "../StudioForms";
import { StudioNav, useAct, useLoad } from "./common";

/**
 * Who the writer writes as. Anything left empty reads the company profile, then the
 * product's neutral defaults. Saving needs studio.brand; the database enforces it.
 */
export function BrandPage() {
  const s = useStudio();
  const api = useWriterApi();
  const canEdit = useHas("marketing", "studio.brand");
  const q = useLoad(async () => ({ brand: await api.brand(), company: await api.company() }));
  const { busy, run } = useAct();
  const [b, setB] = useState<BrandSettings>(EMPTY_BRAND);
  const [logo, setLogo] = useState("");
  const company: CompanyFacts | null = q.data?.company ?? null;
  useEffect(() => { if (q.data) setB(q.data.brand); }, [q.data]);
  useEffect(() => {
    let live = true;
    if (b.logo_file_id && supabase) {
      void privateFileUrl(supabase, b.logo_file_id).then((r) => { if (live) setLogo(r.url); }).catch((e) => console.error("[brand] logo", e));
    } else setLogo("");
    return () => { live = false; };
  }, [b.logo_file_id]);
  const set = (patch: Partial<BrandSettings>) => setB((x) => ({ ...x, ...patch }));
  const ctas = b.ctas.length ? b.ctas : CTA_PRESETS;
  const setCta = (i: number, patch: Partial<BrandCta>) => set({ ctas: ctas.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const setRule = (i: number, patch: Partial<BrandRule>) => set({ house_rules: b.house_rules.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const goal = (key: BrandGoalChange["key"]) => b.goals.find((g) => g.key === key);
  const setGoal = (key: BrandGoalChange["key"], patch: Partial<BrandGoalChange>) => set({ goals: [...b.goals.filter((g) => g.key !== key), { key, on: goal(key)?.on ?? true, ...goal(key), ...patch }] });
  const off = !canEdit;
  return (
    <>
      <div className="app-section-head">
        <div>
          <h2>{s.text("الهوية", "Brand")}</h2>
          <p>{s.text("اسم الشركة وألوانها وخطوطها وقواعدها. يكتب بها الكاتب، ولن يذكر غيرها.", "The company's name, colours, fonts and rules. The writer writes as this company and names no other.")}</p>
        </div>
      </div>
      <StudioNav />
      <ErrorNotice error={q.error} />
      <section className="app-card">
        <h3 className="app-panel-title">{s.text("الشركة", "The company")}</h3>
        <div className="app-fields">
          <Field label={s.text("الاسم بالعربية", "Name in Arabic")} hint={company?.display_name_ar ? s.text(`من ملف الشركة: ${company.display_name_ar}`, `From the company profile: ${company.display_name_ar}`) : undefined}>
            <input readOnly={off} value={b.name_ar} onChange={(e) => set({ name_ar: e.target.value })} />
          </Field>
          <Field label={s.text("الاسم بالإنجليزية", "Name in English")} hint={company?.display_name_en ? s.text(`من ملف الشركة: ${company.display_name_en}`, `From the company profile: ${company.display_name_en}`) : undefined}>
            <input readOnly={off} dir="ltr" value={b.name_en} onChange={(e) => set({ name_en: e.target.value })} />
          </Field>
          <Field full label={s.text("الموقع", "Website")} hint={company?.website ? s.text(`من ملف الشركة: ${company.website}`, `From the company profile: ${company.website}`) : undefined}>
            <input readOnly={off} dir="ltr" value={b.website} onChange={(e) => set({ website: e.target.value })} placeholder="https://" />
          </Field>
          <Field full label={s.text("الشعار", "Logo")}>
            <div className="sec-logo">
              {logo ? <img src={logo} alt={s.text("الشعار", "Logo")} /> : <span className="app-muted">{s.text("لا شعار بعد", "No logo yet")}</span>}
              {canEdit && (
                <label className="app-btn">
                  {s.text("رفع شعار", "Upload a logo")}
                  <input hidden type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void run(async () => { const row = await uploadFile(file); set({ logo_file_id: row.id }); });
                  }} />
                </label>
              )}
            </div>
          </Field>
          <Field label={s.text("خط العناوين", "Heading font")}><input readOnly={off} dir="ltr" value={b.fonts.heading ?? ""} onChange={(e) => set({ fonts: { ...b.fonts, heading: e.target.value } })} /></Field>
          <Field label={s.text("خط النص", "Body font")}><input readOnly={off} dir="ltr" value={b.fonts.body ?? ""} onChange={(e) => set({ fonts: { ...b.fonts, body: e.target.value } })} /></Field>
        </div>
        <h4>{s.text("الألوان", "Colours")}</h4>
        <div className="sec-colors">
          {b.colors.map((c, i) => (
            <div key={i}>
              <input type="color" disabled={off} aria-label={s.text("اللون", "Colour")} value={/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : "#000000"} onChange={(e) => set({ colors: b.colors.map((x, k) => (k === i ? { ...x, hex: e.target.value } : x)) })} />
              <input readOnly={off} aria-label={s.text("اسم اللون", "Colour name")} value={c.name} onChange={(e) => set({ colors: b.colors.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
              {canEdit && <button type="button" className="app-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => set({ colors: b.colors.filter((_, k) => k !== i) })}><X size={14} /></button>}
            </div>
          ))}
          {canEdit && <button type="button" className="app-btn" onClick={() => set({ colors: [...b.colors, { name: "", hex: "#000000" }] })}><Plus size={14} />{s.text("لون", "Colour")}</button>}
        </div>
      </section>
      <section className="app-card">
        <h3 className="app-panel-title">{s.text("قواعد الشركة", "House rules")}</h3>
        <p className="app-sidebar-note">{s.text("تُضاف إلى القواعد الثابتة التي يكتب بها كل ملف.", "These are added to the fixed rules every profile writes under.")}</p>
        {b.house_rules.map((r, i) => (
          <div className="sec-pair" key={i}>
            <input readOnly={off} aria-label={s.text("القاعدة بالعربية", "Rule in Arabic")} placeholder={s.text("بالعربية", "In Arabic")} value={r.ar} onChange={(e) => setRule(i, { ar: e.target.value })} />
            <input readOnly={off} dir="ltr" aria-label={s.text("القاعدة بالإنجليزية", "Rule in English")} placeholder={s.text("بالإنجليزية", "In English")} value={r.en} onChange={(e) => setRule(i, { en: e.target.value })} />
            {canEdit && <button type="button" className="app-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => set({ house_rules: b.house_rules.filter((_, k) => k !== i) })}><X size={14} /></button>}
          </div>
        ))}
        {canEdit && <button type="button" className="app-btn" onClick={() => set({ house_rules: [...b.house_rules, { ar: "", en: "" }] })}><Plus size={14} />{s.text("قاعدة", "Rule")}</button>}
      </section>
      <section className="app-card">
        <h3 className="app-panel-title">{s.text("الأهداف", "Goals")}</h3>
        <p className="app-sidebar-note">{s.text("ما يختاره الفريق في الموجز. أوقف ما لا يناسب الشركة.", "What the team picks in a brief. Switch off what does not fit the company.")}</p>
        {POST_GOALS.map((g) => {
          const change = goal(g.key);
          return (
            <div className="sec-pair" key={g.key}>
              <label className="app-check"><input type="checkbox" disabled={off} checked={change?.on !== false} onChange={(e) => setGoal(g.key, { on: e.target.checked })} />{s.ar ? g.label_ar : g.label_en}</label>
              <input readOnly={off} aria-label={s.text("اسم بالعربية", "Arabic label")} placeholder={g.label_ar} value={change?.label_ar ?? ""} onChange={(e) => setGoal(g.key, { label_ar: e.target.value })} />
              <input readOnly={off} dir="ltr" aria-label={s.text("اسم بالإنجليزية", "English label")} placeholder={g.label_en} value={change?.label_en ?? ""} onChange={(e) => setGoal(g.key, { label_en: e.target.value })} />
            </div>
          );
        })}
      </section>
      <section className="app-card">
        <h3 className="app-panel-title">{s.text("الدعوات إلى الإجراء", "Calls to action")}</h3>
        {ctas.map((c, i) => (
          <div className="sec-pair" key={i}>
            <input readOnly={off} aria-label={s.text("بالعربية", "In Arabic")} maxLength={30} value={c.ar} onChange={(e) => setCta(i, { ar: e.target.value })} />
            <input readOnly={off} dir="ltr" aria-label={s.text("بالإنجليزية", "In English")} maxLength={30} value={c.en} onChange={(e) => setCta(i, { en: e.target.value })} />
            {canEdit && <button type="button" className="app-btn icon" aria-label={s.text("حذف", "Remove")} onClick={() => set({ ctas: ctas.filter((_, k) => k !== i) })}><X size={14} /></button>}
          </div>
        ))}
        {canEdit && <button type="button" className="app-btn" onClick={() => set({ ctas: [...ctas, { ar: "", en: "" }] })}><Plus size={14} />{s.text("دعوة", "Call to action")}</button>}
      </section>
      {canEdit && (
        <div className="sec-savebar">
          <button className="app-btn primary" disabled={busy || !q.data} onClick={() => void run(async () => { setB(await api.saveBrand(b)); }, s.text("حُفظت الهوية.", "Brand saved."))}>{s.text("حفظ الهوية", "Save the brand")}</button>
        </div>
      )}
    </>
  );
}
