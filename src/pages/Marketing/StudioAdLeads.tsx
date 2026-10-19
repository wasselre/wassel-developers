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
import { DaysTable, PlacementsTable, RESULT_STEPS, TreeTable, buildTree, formats, linksBySet, type Funnel } from "./StudioMetaNumbers";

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
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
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

  async function save() {
    if (!form) return;
    const problems = linkProblems(form, s.ar);
    if (problems.length) { setFormError(problems.join(" ")); return; }
    setSaving(true); setFormError("");
    try {
      await api.save({ ...form, tag_id: form.tag_id.trim(), meta_ad_id: form.meta_ad_id.trim(), label: form.label.trim(),
        tag_name: form.tag_name?.trim() || null, campaign_id: campaignId, project_id: form.project_id ?? projectId });
      setForm(null);
      await Promise.all([load(), loadMeta()]);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : s.text("تعذر الحفظ.", "Could not save."));
    } finally { setSaving(false); }
  }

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
  const edit = (x: AdLink) => {
    setForm({ id: x.id, tag_id: x.tag_id, tag_name: x.tag_name, meta_ad_id: x.meta_ad_id, label: x.label, project_id: x.project_id, active: x.active });
    setFormError("");
  };
  const lastRun = meta?.last_run ?? null;
  const runProblem = !!lastRun && ["error", "rate_limited", "expired"].includes(lastRun.status);
  const kpis = (items: [string, string][]) => (
    <div className="alk-meta-kpis">
      {items.map(([label, value], i) => <div className="alk-kpi" key={i}><label>{label}</label><strong>{value}</strong></div>)}
    </div>
  );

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

      <div className="alk-meta-bar" role="status">
        <h3>{s.text("أرقام Meta", "Meta numbers")}</h3>
        <span className="alk-meta-muted">
          {!meta ? (metaError ? s.text("أرقام Meta غير متاحة هنا.", "Meta numbers are not available here.") : s.text("جارٍ التحميل…", "Loading…"))
            : !meta.enabled ? s.text("استيراد أرقام Meta غير مفعّل بعد.", "Importing Meta numbers is not switched on yet.")
            : meta.updated_at ? (
              <>
                {s.text("آخر تحديث", "Last updated")} {dateText(meta.updated_at, s.ar, true)}
                {" · "}{s.text("يتحدّث كل ١٥ دقيقة وتُعاد قراءة آخر ٣ أيام", "updates every 15 minutes; the last 3 days are re-read")}
              </>
            ) : s.text("لم يُستورد شيء بعد.", "Nothing imported yet.")}
          {meta?.running && <> · {s.text("يجري التحديث…", "Updating…")}</>}
          {runProblem && (
            <> · <Status tone={lastRun!.status === "error" ? "danger" : "attention"}>
              {lastRun!.status === "rate_limited" ? s.text("طلبت Meta الانتظار", "Meta asked to wait") : s.text("تعثّر آخر تحديث", "The last update failed")}
            </Status></>
          )}
        </span>
        {meta?.enabled && (
          <button className="alk-btn" disabled={refreshing || meta.running} onClick={() => void refreshNow()}>
            {refreshing ? s.text("جارٍ التحديث…", "Updating…") : s.text("تحديث الآن", "Refresh now")}
          </button>
        )}
        {refreshNote && <span className="alk-meta-muted" aria-live="polite">{refreshNote}</span>}
      </div>

      {meta && (
        <>
          <p className="alk-meta-kpis-title">{s.text("الحملة في Meta منذ بدايتها", "The campaign in Meta since it started")}</p>
          {kpis([
            [s.text("الصرف", "Spend"), f.money(spend)],
            [s.text("صرف اليوم", "Spent today"), f.money(today?.spend ?? (meta.updated_at ? 0 : null))],
            [s.text("الظهور", "Impressions"), f.n(period?.impressions)],
            [s.text("الوصول", "Reach"), f.n(reach)],
            [s.text("التكرار", "Frequency"), f.d(reach ? impressionsSinceStart / reach : null)],
            [s.text("نقرات الرابط", "Link clicks"), f.n(period?.link_clicks)],
            ["CTR", f.pct(rt.ctr)],
            ["CPC", f.money(rt.cpc)],
            ["CPM", f.money(rt.cpm)],
            [s.text("محادثات بدأت", "Conversations"), f.n(period?.conversations)],
            [s.text("تكلفة المحادثة", "Cost / conversation"), f.money(rt.cost_per_conversation)],
            [s.text("ردّ مرتين / ٣ مرات", "Replied 2× / 3×"), `${f.n(period?.depth2)} / ${f.n(period?.depth3)}`],
          ])}
        </>
      )}

      <p className="alk-meta-kpis-title">{s.text("العملاء في التطبيق", "Customers in the app")}</p>
      {kpis([
        [s.text("عملاء من الإعلانات", "Customers from ads"), f.n(links ? leads : null)],
        ...RESULT_STEPS.map((k) => [stepLabel(k, s.ar), f.n(total?.[k])] as [string, string]),
      ])}
      {meta && (
        <>
          <p className="alk-meta-kpis-title">{s.text("التكلفة لكل نتيجة", "Cost per result")}</p>
          {kpis([
            [s.text("عميل من الإعلانات", "Ad customer"), f.money(costPer(spend, links ? leads : null))],
            [s.text("حجز موعد", "Booking"), f.money(costPer(spend, total?.["5_booked"]))],
            [s.text("زيارة", "Visit"), f.money(costPer(spend, total?.["6_visited"]))],
            [s.text("حجز وحدة", "Reservation"), f.money(costPer(spend, total?.["7_reserved"]))],
          ])}
        </>
      )}

      <h3>{s.text("الحملة ومجموعاتها وإعلاناتها", "The campaign, its ad sets and ads")}</h3>
      {links === null ? (
        <p className="alk-sidebar-note">{s.text("جارٍ التحميل…", "Loading…")}</p>
      ) : tree.length === 0 ? (
        <p className="alk-sidebar-note">{s.text("لا إعلانات مربوطة بهذه الحملة بعد، ولا إعلانات لها في Meta.", "No ads are linked to this campaign yet, and Meta reports none.")}</p>
      ) : (
        <TreeTable tree={tree} ar={s.ar} f={f} canManage={canManage} onEdit={edit} />
      )}
      <p className="alk-sidebar-note">
        {s.text(
          "كل صف حملة أو مجموعة إعلانية أو إعلان بأرقامه في Meta منذ بداية الحملة، وعملائه في التطبيق وما وصلوا إليه. التكلفة لكل نتيجة = صرفه ÷ عملاؤه الذين وصلوا لتلك الخطوة. اضغط ▾ لطي المجموعة، واضغط الاسم لكل أرقامه.",
          "Each row is a campaign, ad set or ad with its Meta numbers since the campaign started, and its customers in the app and how far they got. Cost per result = its spend ÷ its customers who reached that step. Tap ▾ to fold, tap a name for all its numbers.",
        )}
      </p>

      {meta && (
        <>
          <details className="alk-meta-section">
            <summary>{s.text("يوماً بيوم", "Day by day")}</summary>
            <DaysTable days={meta.days} ar={s.ar} f={f} />
          </details>
          <details className="alk-meta-section">
            <summary>{s.text("المواضع (الرئيسية، القصص، ريلز)", "Placements (feed, stories, reels)")}</summary>
            <PlacementsTable rows={meta.placements} ar={s.ar} f={f} />
          </details>
        </>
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
