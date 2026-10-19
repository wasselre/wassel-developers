import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  adAttributionApi,
  linkProblems,
  outcomeLabel,
  outcomeTone,
  stepLabel,
  type AdLeadRow,
  type AdLink,
  type AdLinkInput,
  type AdAttributionApi,
  type FunnelStep,
} from "@/lib/adAttribution/client";
import { outcomeLabel as taskStatusLabel, resultLabel } from "@/lib/dashboards/labels";
import { Field } from "./StudioForms";
import { Status, dateText, useStudio } from "./StudioWorkspace";

type Funnel = Record<FunnelStep, number>;
const RESULT_STEPS: FunnelStep[] = ["2_contacted", "3_reached", "5_booked", "6_visited", "7_reserved"];
const EMPTY: AdLinkInput = { tag_id: "", tag_name: "", meta_ad_id: "", label: "" };

/**
 * Customers who come from this campaign's ads (docs/ad-attribution.md): each
 * ad's ManyChat tag linked to its Meta ad, what came of the customers it
 * brought, and the latest arrivals with their call task.
 */
export function StudioAdLeads(props: { campaignId: string; projectId: string | null; since: string }) {
  const { ar } = useStudio();
  return <AdLeadsPanel {...props} ar={ar} />;
}

/** The panel itself; `api` is replaceable for the development preview. */
export function AdLeadsPanel({ campaignId, projectId, since, ar, api = adAttributionApi }: {
  campaignId: string; projectId: string | null; since: string; ar: boolean; api?: AdAttributionApi;
}) {
  const s = { ar, text: (a: string, e: string) => (ar ? a : e) };
  const [links, setLinks] = useState<AdLink[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [recent, setRecent] = useState<AdLeadRow[]>([]);
  const [funnels, setFunnels] = useState<Record<string, Funnel | null>>({});
  const [total, setTotal] = useState<Funnel | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<AdLinkInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [l, r] = await Promise.all([api.links(), api.recent({ campaignId, limit: 50 })]);
      const mine = l.links.filter((x) => x.campaign_id === campaignId);
      setLinks(mine);
      setCanManage(l.can_manage);
      setRecent(r);
      // Sales results come from the Sales dashboards; someone outside Sales sees "—".
      void api.funnel({ campaign_ids: [campaignId] }, since).then(setTotal).catch(() => setTotal(null));
      for (const x of mine) {
        void api
          .funnel({ ad_tag_ids: [x.id] }, since)
          .then((f) => setFunnels((m) => ({ ...m, [x.id]: f })))
          .catch(() => setFunnels((m) => ({ ...m, [x.id]: null })));
      }
    } catch (e) {
      setLinks([]);
      setError(e instanceof Error ? e.message : s.text("تعذر تحميل عملاء الإعلانات.", "Ad leads could not be loaded."));
    }
  }, [campaignId, since, api, ar]);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!form) return;
    const problems = linkProblems(form, s.ar);
    if (problems.length) { setFormError(problems.join(" ")); return; }
    setSaving(true); setFormError("");
    try {
      await api.save({ ...form, tag_id: form.tag_id.trim(), meta_ad_id: form.meta_ad_id.trim(), label: form.label.trim(),
        tag_name: form.tag_name?.trim() || null, campaign_id: campaignId, project_id: form.project_id ?? projectId });
      setForm(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : s.text("تعذر الحفظ.", "Could not save."));
    } finally { setSaving(false); }
  }

  const n = (v: number | null | undefined) => (v == null ? "—" : new Intl.NumberFormat(s.ar ? "ar-SA" : "en-US").format(v));
  const leads = (links ?? []).reduce((a, x) => a + x.contacts, 0);
  return (
    <section className="alk-stack" aria-label={s.text("عملاء الإعلانات", "Ad leads")}>
      <div className="alk-card-top">
        <h3 style={{ margin: 0 }}>{s.text("عملاء الإعلانات", "Ad leads")}</h3>
        {canManage && !form && (
          <button className="alk-btn primary" onClick={() => { setForm({ ...EMPTY }); setFormError(""); }}>
            {s.text("ربط إعلان", "Link an ad")}
          </button>
        )}
      </div>
      <p className="alk-sidebar-note">
        {s.text(
          "كل إعلان له أتمتة في ManyChat تضيف وسمه. اربط الوسم برقم الإعلان في Meta: كل عميل يصل بهذا الوسم يُسجّل من هذا الإعلان، وتُنشأ له مهمة اتصال لحجز موعد فوراً مكتوب عليها اسم الإعلان.",
          "Each ad has a ManyChat automation that adds its tag. Link the tag to the ad's Meta ID: every customer who arrives with it is recorded as coming from this ad and gets an appointment booking call at once, labelled with the ad.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}

      {form && (
        <div className="alk-card">
          <div className="alk-fields">
            <Field label={s.text("اسم الإعلان", "Ad name")} hint={s.text("يظهر على مهمة الاتصال: «إعلان: …»", "Shown on the call task: «إعلان: …»")}>
              <input maxLength={120} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="Samma Ad3" />
            </Field>
            <Field label={s.text("رقم إعلان Meta", "Meta ad ID")}>
              <input dir="ltr" inputMode="numeric" value={form.meta_ad_id} onChange={(e) => setForm({ ...form, meta_ad_id: e.target.value })} placeholder="120252392129360732" />
            </Field>
            <Field label={s.text("رقم وسم ManyChat", "ManyChat tag ID")} hint={s.text("من ManyChat ← الإعدادات ← الوسوم.", "From ManyChat → Settings → Tags.")}>
              <input dir="ltr" inputMode="numeric" value={form.tag_id} onChange={(e) => setForm({ ...form, tag_id: e.target.value })} />
            </Field>
            <Field label={s.text("اسم الوسم (اختياري)", "Tag name (optional)")}>
              <input dir="ltr" maxLength={120} value={form.tag_name ?? ""} onChange={(e) => setForm({ ...form, tag_name: e.target.value })} placeholder="Samma-IG1-G1(3P)" />
            </Field>
            {form.id && (
              <Field label={s.text("الحالة", "Status")}>
                <select value={form.active === false ? "off" : "on"} onChange={(e) => setForm({ ...form, active: e.target.value === "on" })}>
                  <option value="on">{s.text("يعمل", "Active")}</option>
                  <option value="off">{s.text("متوقف", "Off")}</option>
                </select>
              </Field>
            )}
          </div>
          {formError && <p role="alert">{formError}</p>}
          <div className="alk-actions" style={{ marginTop: 12 }}>
            <button className="alk-btn primary" disabled={saving} onClick={() => void save()}>{s.text("حفظ", "Save")}</button>
            <button className="alk-btn" disabled={saving} onClick={() => setForm(null)}>{s.text("إلغاء", "Cancel")}</button>
          </div>
        </div>
      )}

      <div className="alk-kpis">
        {[
          [s.text("عملاء من الإعلانات", "Customers from ads"), n(links ? leads : null)],
          ...RESULT_STEPS.map((k) => [stepLabel(k, s.ar), n(total?.[k])]),
        ].map(([label, value], i) => (
          <div className="alk-kpi" key={i}><label>{label}</label><strong>{value}</strong></div>
        ))}
      </div>

      {links === null ? (
        <p className="alk-sidebar-note">{s.text("جارٍ التحميل…", "Loading…")}</p>
      ) : links.length === 0 ? (
        <p className="alk-sidebar-note">{s.text("لا إعلانات مربوطة بهذه الحملة بعد.", "No ads are linked to this campaign yet.")}</p>
      ) : (
        <div className="alk-table-wrap">
          <table className="alk-table">
            <thead>
              <tr>
                <th>{s.text("الإعلان", "Ad")}</th>
                <th>{s.text("وسم ManyChat", "ManyChat tag")}</th>
                <th>{s.text("العملاء", "Customers")}</th>
                <th>{s.text("جدد", "New")}</th>
                {RESULT_STEPS.map((k) => <th key={k}>{stepLabel(k, s.ar)}</th>)}
                <th>{s.text("آخر وصول", "Last arrival")}</th>
                {canManage && <th />}
              </tr>
            </thead>
            <tbody>
              {links.map((x) => (
                <tr key={x.id}>
                  <td>
                    <strong>{x.label}</strong>{" "}
                    {!x.active && <Status tone="attention">{s.text("متوقف", "Off")}</Status>}
                    <div className="alk-sidebar-note"><bdi dir="ltr">{x.meta_ad_id}</bdi>
                      {!x.in_app && <> · {s.text("غير موجود في التطبيق بعد", "not in the app yet")}</>}</div>
                  </td>
                  <td><bdi dir="ltr">{x.tag_name || x.tag_id}</bdi></td>
                  <td>{n(x.contacts)}</td>
                  <td>{n(x.new_clients)}</td>
                  {RESULT_STEPS.map((k) => <td key={k}>{n(funnels[x.id]?.[k])}</td>)}
                  <td>{dateText(x.last_at, s.ar, true)}</td>
                  {canManage && (
                    <td>
                      <button className="alk-btn" onClick={() => { setForm({ id: x.id, tag_id: x.tag_id, tag_name: x.tag_name, meta_ad_id: x.meta_ad_id,
                        label: x.label, project_id: x.project_id, active: x.active }); setFormError(""); }}>{s.text("تعديل", "Edit")}</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>{s.text("آخر الواصلين من الإعلانات", "Latest arrivals from ads")}</h3>
      {recent.length === 0 ? (
        <p className="alk-sidebar-note">{s.text("لم يصل أحد من إعلانات هذه الحملة بعد.", "No one has arrived from this campaign's ads yet.")}</p>
      ) : (
        <div className="alk-table-wrap">
          <table className="alk-table">
            <thead>
              <tr>
                <th>{s.text("الوقت", "When")}</th>
                <th>{s.text("العميل", "Customer")}</th>
                <th>{s.text("الإعلان", "Ad")}</th>
                <th>{s.text("ما حدث", "What happened")}</th>
                <th>{s.text("مهمة الاتصال", "Call task")}</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((r) => (
                <tr key={r.id}>
                  <td>{dateText(r.event_at, s.ar, true)}</td>
                  <td>
                    {r.client_id ? <Link to={`/model/clients/${r.client_id}`}>{r.client_name || <bdi dir="ltr">{r.phone}</bdi>}</Link>
                      : <bdi dir="ltr">{r.phone ?? "—"}</bdi>}
                    {r.new_client && <> <Status tone="success">{s.text("جديد", "New")}</Status></>}
                  </td>
                  <td>{r.label ?? "—"}</td>
                  <td><Status tone={outcomeTone(r.outcome)}>{outcomeLabel(r.outcome, s.ar)}</Status></td>
                  <td>{r.task_id ? [taskStatusLabel(r.task_status ?? "open", ar), r.task_result && resultLabel(r.task_result, ar), r.task_rep].filter(Boolean).join(" · ") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
