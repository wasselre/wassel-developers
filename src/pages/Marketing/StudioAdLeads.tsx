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
} from "@/lib/adAttribution/client";
import { outcomeLabel as taskStatusLabel, resultLabel } from "@/lib/dashboards/labels";
import {
  accountDay,
  addSums,
  costPer,
  metaInsightsApi,
  rates,
  refreshLabel,
  type MetaCampaignNumbers,
  type MetaInsightsApi,
} from "@/lib/metaInsights/client";
import { Field } from "./StudioForms";
import { Status, dateText, useStudio } from "./StudioWorkspace";
import { DaysTable, PlacementsTable, RESULT_STEPS, SimpleTree, buildTree, formats, linksBySet, type Funnel } from "./StudioMetaNumbers";

const EMPTY: AdLinkInput = { tag_id: "", tag_name: "", meta_ad_id: "", label: "" };
/** The tab re-reads the stored Meta numbers this often while open (the import itself runs every 15 minutes). */
const META_RELOAD_MS = 5 * 60_000;

/**
 * Customers who come from this campaign's ads (docs/ad-attribution.md): each
 * ad's ManyChat tag linked to its Meta ad, Meta's own numbers for every ad of
 * the campaign next to what came of the customers it brought (and what each
 * result cost), and the latest arrivals with their call task.
 */
export function StudioAdLeads(props: { campaignId: string; projectId: string | null; since: string }) {
  const { ar } = useStudio();
  return <AdLeadsPanel {...props} ar={ar} />;
}

/** The panel itself; `api` and `metaApi` are replaceable for the development preview. */
export function AdLeadsPanel({ campaignId, projectId, since, ar, api = adAttributionApi, metaApi = metaInsightsApi }: {
  campaignId: string; projectId: string | null; since: string; ar: boolean; api?: AdAttributionApi; metaApi?: MetaInsightsApi;
}) {
  const s = { ar, text: (a: string, e: string) => (ar ? a : e) };
  const [links, setLinks] = useState<AdLink[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [recent, setRecent] = useState<AdLeadRow[]>([]);
  const [funnels, setFunnels] = useState<Record<string, Funnel | null>>({});
  const [total, setTotal] = useState<Funnel | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<AdLinkInput | null>(null);
  const [meta, setMeta] = useState<MetaCampaignNumbers | null>(null);
  const [metaError, setMetaError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState("");
  const from = accountDay(since);

  // Meta's numbers as stored, re-read while the tab is open.
  const loadMeta = useCallback(async () => {
    try { setMeta(await metaApi.campaign(campaignId, from)); setMetaError(""); }
    catch (e) { setMetaError(e instanceof Error ? e.message : "unavailable"); }
  }, [campaignId, from, metaApi]);
  useEffect(() => {
    void loadMeta();
    const timer = window.setInterval(() => void loadMeta(), META_RELOAD_MS);
    return () => window.clearInterval(timer);
  }, [loadMeta]);

  async function refreshNow() {
    setRefreshing(true); setRefreshNote("");
    try {
      const r = await metaApi.refresh();
      setRefreshNote(refreshLabel(r.outcome, s.ar));
      await loadMeta();
    } catch (e) {
      setRefreshNote(e instanceof Error ? e.message : s.text("تعذّر التحديث.", "Could not update."));
    } finally { setRefreshing(false); }
  }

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

  // Each Meta ad set's customers and funnel: its linked ads together (distinct clients).
  const setKey = JSON.stringify(Object.entries(linksBySet(meta, links ?? [])).sort());
  useEffect(() => {
    for (const [set, ids] of JSON.parse(setKey) as [string, string[]][]) {
      void api
        .funnel({ ad_tag_ids: ids }, since)
        .then((f) => setFunnels((m) => ({ ...m, ["set:" + set]: f })))
        .catch(() => setFunnels((m) => ({ ...m, ["set:" + set]: null })));
    }
  }, [setKey, since, api]);

  const f = formats(s.ar, meta?.currency ?? null);
  const leads = (links ?? []).reduce((a, x) => a + x.contacts, 0);
  // The campaign in Meta: its Meta campaigns added up; reach and frequency since start.
  const campaigns = (meta?.objects ?? []).filter((o) => o.level === "campaign");
  const period = addSums(campaigns.map((o) => o.period));
  const today = addSums(campaigns.map((o) => o.today));
  const reach = campaigns.reduce<number | null>((a, o) => (o.total?.reach == null ? a : (a ?? 0) + o.total.reach), null);
  const impressionsSinceStart = campaigns.reduce((a, o) => a + (o.total?.impressions ?? 0), 0);
  const rt = rates(period);
  const spend = period?.spend ?? (meta?.updated_at ? 0 : null);
  const tree = buildTree(meta, links ?? [], { byKey: funnels, total }, s.ar);
  const edit = (x: AdLink) => setForm(linkInput(x));
  const lastRun = meta?.last_run ?? null;
  const runProblem = !!lastRun && ["error", "rate_limited", "expired"].includes(lastRun.status);
  const customers = links ? (total?.["1_in_group"] ?? leads) : null;
  // Left to right: what was spent, then each step and what one of it cost.
  const cards: [string, string, string | null][] = [
    [s.text("الصرف", "Spent"), f.money(spend), meta?.updated_at ? s.text(`اليوم ${f.money(today?.spend ?? 0)}`, `today ${f.money(today?.spend ?? 0)}`) : null],
    [s.text("محادثات واتساب", "WhatsApp chats"), f.n(period?.conversations ?? (meta?.updated_at ? 0 : null)), each(rt.cost_per_conversation)],
    [s.text("عملاء", "Customers"), f.n(customers), each(costPer(spend, customers))],
    [s.text("مواعيد", "Bookings"), f.n(total?.["5_booked"]), each(costPer(spend, total?.["5_booked"]))],
    [s.text("زيارات", "Visits"), f.n(total?.["6_visited"]), each(costPer(spend, total?.["6_visited"]))],
    [s.text("حجوزات", "Reservations"), f.n(total?.["7_reserved"]), each(costPer(spend, total?.["7_reserved"]))],
  ];
  function each(v: number | null) { return v == null ? null : s.text(`${f.money(v)} للواحد`, `${f.money(v)} each`); }

  return (
    <section className="alk-stack" aria-label={s.text("عملاء الإعلانات", "Ad leads")}>
      <div className="alk-card-top">
        <div>
          <h3 style={{ margin: 0 }}>{s.text("نتائج الإعلانات", "Ad results")}</h3>
          <div className="alk-meta-muted" role="status">
            {!meta ? (metaError ? s.text("أرقام Meta غير متاحة هنا.", "Meta numbers are not available here.") : s.text("جارٍ التحميل…", "Loading…"))
              : !meta.enabled ? s.text("استيراد أرقام Meta غير مفعّل بعد.", "Importing Meta numbers is not switched on yet.")
              : meta.updated_at ? <>{s.text("أرقام Meta محدّثة", "Meta numbers updated")} {ago(meta.updated_at, s.ar)}</>
              : s.text("لم يُستورد شيء بعد.", "Nothing imported yet.")}
            {meta?.running && <> · {s.text("يجري التحديث…", "Updating…")}</>}
            {runProblem && <> · <Status tone="attention">{s.text("تعثّر آخر تحديث", "The last update failed")}</Status></>}
            {refreshNote && <> · {refreshNote}</>}
          </div>
        </div>
        <div className="alk-actions">
          {meta?.enabled && (
            <button className="alk-btn" disabled={refreshing || meta.running} onClick={() => void refreshNow()}>
              {refreshing ? s.text("جارٍ التحديث…", "Updating…") : s.text("تحديث الآن", "Refresh now")}
            </button>
          )}
          {canManage && !form && (
            <button className="alk-btn" onClick={() => setForm({ ...EMPTY })}>{s.text("ربط إعلان", "Link an ad")}</button>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}

      {form && (
        <AdLinkForm key={form.id ?? "new"} initial={form} campaignId={campaignId} projectId={projectId} ar={s.ar} api={api}
          onCancel={() => setForm(null)} onSaved={async () => { setForm(null); await Promise.all([load(), loadMeta()]); }} />
      )}

      <div className="alk-simple-cards">
        {cards.map(([label, value, note], i) => (
          <div className="alk-simple-card" key={i}>
            <label>{label}</label>
            <strong>{value}</strong>
            <small>{note ?? " "}</small>
          </div>
        ))}
      </div>

      {links === null ? (
        <p className="alk-sidebar-note">{s.text("جارٍ التحميل…", "Loading…")}</p>
      ) : tree.length === 0 ? (
        <p className="alk-sidebar-note">{s.text("لا إعلانات لهذه الحملة بعد.", "This campaign has no ads yet.")}</p>
      ) : (
        <SimpleTree tree={tree} ar={s.ar} f={f} canManage={canManage} onEdit={edit} />
      )}
      <p className="alk-sidebar-note">{s.text("اضغط ◂ لترى إعلانات المجموعة، واضغط أي اسم لكل أرقامه.", "Tap ▸ to see an ad set's ads; tap any name for all its numbers.")}</p>

      {meta && (
        <details className="alk-meta-section">
          <summary>{s.text("كل أرقام Meta", "All Meta numbers")}</summary>
          <div className="alk-meta-kpis">
            {([
              [s.text("الظهور", "Impressions"), f.n(period?.impressions)],
              [s.text("الوصول", "Reach"), f.n(reach)],
              [s.text("التكرار", "Frequency"), f.d(reach ? impressionsSinceStart / reach : null)],
              [s.text("نقرات الرابط", "Link clicks"), f.n(period?.link_clicks)],
              ["CTR", f.pct(rt.ctr)],
              ["CPC", f.money(rt.cpc)],
              ["CPM", f.money(rt.cpm)],
              [s.text("ردّ مرتين / ٣ مرات", "Replied 2× / 3×"), `${f.n(period?.depth2)} / ${f.n(period?.depth3)}`],
              ...RESULT_STEPS.slice(0, 2).map((k) => [stepLabel(k, s.ar), f.n(total?.[k])] as [string, string]),
            ] as [string, string][]).map(([label, value], i) => <div className="alk-kpi" key={i}><label>{label}</label><strong>{value}</strong></div>)}
          </div>
          <h4>{s.text("يوماً بيوم", "Day by day")}</h4>
          <DaysTable days={meta.days} ar={s.ar} f={f} />
          <h4>{s.text("أين ظهرت الإعلانات", "Where the ads showed")}</h4>
          <PlacementsTable rows={meta.placements} ar={s.ar} f={f} />
        </details>
      )}

      <details className="alk-meta-section">
        <summary>{s.text("آخر الواصلين من الإعلانات", "Latest arrivals from ads")}{recent.length ? ` (${recent.length})` : ""}</summary>
        <RecentArrivals rows={recent} ar={s.ar} />
      </details>
    </section>
  );
}

/** A link as the form edits it. */
export const linkInput = (x: AdLink): AdLinkInput => ({
  id: x.id, tag_id: x.tag_id, tag_name: x.tag_name, meta_ad_id: x.meta_ad_id, label: x.label, project_id: x.project_id, active: x.active,
});

/**
 * Link an ad's ManyChat tag to its Meta ad, or edit a link: every customer
 * who arrives with the tag is recorded as coming from that ad.
 */
export function AdLinkForm({ initial, campaignId, projectId, ar, api = adAttributionApi, onSaved, onCancel }: {
  initial: AdLinkInput; campaignId: string; projectId: string | null; ar: boolean; api?: Pick<AdAttributionApi, "save">;
  onSaved: () => void | Promise<void>; onCancel: () => void;
}) {
  const s = { ar, text: (a: string, e: string) => (ar ? a : e) };
  const [form, setForm] = useState<AdLinkInput>(initial);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  async function save() {
    const problems = linkProblems(form, s.ar);
    if (problems.length) { setFormError(problems.join(" ")); return; }
    setSaving(true); setFormError("");
    try {
      await api.save({ ...form, tag_id: form.tag_id.trim(), meta_ad_id: form.meta_ad_id.trim(), label: form.label.trim(),
        tag_name: form.tag_name?.trim() || null, campaign_id: campaignId, project_id: form.project_id ?? projectId });
      await onSaved();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : s.text("تعذر الحفظ.", "Could not save."));
    } finally { setSaving(false); }
  }

  return (
    <div className="alk-card">
      <p className="alk-sidebar-note" style={{ marginTop: 0 }}>
        {s.text(
          "كل إعلان له أتمتة في ManyChat تضيف وسمه. اربط الوسم برقم الإعلان في Meta: كل عميل يصل بهذا الوسم يُسجّل من هذا الإعلان، وتُنشأ له مهمة اتصال لحجز موعد فوراً مكتوب عليها اسم الإعلان.",
          "Each ad has a ManyChat automation that adds its tag. Link the tag to the ad's Meta ID: every customer who arrives with it is recorded as coming from this ad and gets an appointment booking call at once, labelled with the ad.",
        )}
      </p>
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
        <button className="alk-btn" disabled={saving} onClick={onCancel}>{s.text("إلغاء", "Cancel")}</button>
      </div>
    </div>
  );
}

/** The latest people who arrived from the campaign's ads, with what happened and their call task. */
export function RecentArrivals({ rows, ar }: { rows: AdLeadRow[]; ar: boolean }) {
  const t = (a: string, e: string) => (ar ? a : e);
  if (!rows.length) return <p className="alk-sidebar-note">{t("لم يصل أحد من إعلانات هذه الحملة بعد.", "No one has arrived from this campaign's ads yet.")}</p>;
  return (
    <div className="alk-table-wrap">
      <table className="alk-table">
        <thead>
          <tr>
            <th>{t("الوقت", "When")}</th>
            <th>{t("العميل", "Customer")}</th>
            <th>{t("الإعلان", "Ad")}</th>
            <th>{t("ما حدث", "What happened")}</th>
            <th>{t("مهمة الاتصال", "Call task")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{dateText(r.event_at, ar, true)}</td>
              <td>
                {r.client_id ? <Link to={`/model/clients/${r.client_id}`}>{r.client_name || <bdi dir="ltr">{r.phone}</bdi>}</Link>
                  : <bdi dir="ltr">{r.phone ?? "—"}</bdi>}
                {r.new_client && <> <Status tone="success">{t("جديد", "New")}</Status></>}
              </td>
              <td>{r.label ?? "—"}</td>
              <td><Status tone={outcomeTone(r.outcome)}>{outcomeLabel(r.outcome, ar)}</Status></td>
              <td>{r.task_id ? [taskStatusLabel(r.task_status ?? "open", ar), r.task_result && resultLabel(r.task_result, ar), r.task_rep].filter(Boolean).join(" · ") : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** «قبل ٥ دقائق» / "5 minutes ago". */
export function ago(iso: string, ar: boolean): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  const nf = new Intl.NumberFormat(ar ? "ar-SA" : "en-US");
  if (min < 1) return ar ? "الآن" : "just now";
  if (min < 60) return ar ? `قبل ${nf.format(min)} دقيقة` : `${min} min ago`;
  const h = Math.round(min / 60);
  return ar ? `قبل ${nf.format(h)} ساعة` : `${h} h ago`;
}
