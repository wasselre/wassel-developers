import { Fragment, useState, type ReactNode } from "react";
import {
  actionLabel,
  costPer,
  deliveryLabel,
  deliveryTone,
  learningLabel,
  placementLabel,
  rankingLabel,
  rates,
  type MetaCampaignNumbers,
  type MetaObject,
  type MetaSums,
} from "@/lib/metaInsights/client";
import { stepLabel, type AdLink, type FunnelStep } from "@/lib/adAttribution/client";
import { Status, dateText } from "./StudioWorkspace";
import "./metaNumbers.css";

/**
 * Meta's numbers next to the app's (docs/ad-attribution.md): formatting, the
 * campaign → ad set → ad tree with each row's details, the day-by-day and
 * placement tables. The panel (StudioAdLeads.tsx) loads and lays them out.
 */
export type Funnel = Record<FunnelStep, number>;
export const RESULT_STEPS: FunnelStep[] = ["2_contacted", "3_reached", "5_booked", "6_visited", "7_reserved"];

export function formats(ar: boolean, currency: string | null) {
  const locale = ar ? "ar-SA" : "en-US";
  const nf = (d: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: d, minimumFractionDigits: 0 });
  let money: Intl.NumberFormat;
  try { money = new Intl.NumberFormat(locale, { style: "currency", currency: currency || "SAR", maximumFractionDigits: 2, minimumFractionDigits: 2 }); }
  catch { money = nf(2); }
  return {
    n: (v: number | null | undefined) => (v == null ? "—" : nf(0).format(v)),
    d: (v: number | null | undefined, digits = 2) => (v == null ? "—" : nf(digits).format(v)),
    pct: (v: number | null | undefined) => (v == null ? "—" : `${nf(2).format(v)}%`),
    money: (v: number | null | undefined) => (v == null ? "—" : money.format(v)),
    secs: (v: number | null | undefined) => (v == null ? "—" : `${nf(1).format(v)} ${ar ? "ث" : "s"}`),
  };
}
export type Formats = ReturnType<typeof formats>;

/**
 * One row of the tree: a Meta campaign, ad set or ad (obj, when Meta reports
 * it), the ManyChat link of an ad, and the app's results for its customers.
 * An ad set's and a campaign's customers and funnel count distinct clients.
 */
export interface TreeNode {
  key: string; level: "campaign" | "adset" | "ad"; obj: MetaObject | null; link: AdLink | null; name: string;
  customers: number | null; newClients: number | null; funnel: Funnel | null | undefined; lastAt: string | null; children: TreeNode[];
}
/** Funnels the panel loaded: per link id, per ad set (`set:<meta id>`), and the app campaign's total. */
export interface TreeFunnels { byKey: Record<string, Funnel | null | undefined>; total: Funnel | null }

const spendOf = (n: TreeNode) => n.obj?.period?.spend ?? -1;
const bySpend = (a: TreeNode, b: TreeNode) => spendOf(b) - spendOf(a) || a.name.localeCompare(b.name);

/** The linked ads under each Meta ad set (for the per-set funnel: distinct clients). */
export function linksBySet(meta: MetaCampaignNumbers | null, links: AdLink[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const o of meta?.objects ?? []) {
    if (o.level !== "ad" || !o.adset_meta_id) continue;
    const l = links.find((x) => x.meta_ad_id === o.meta_id);
    if (l) (out[o.adset_meta_id] ??= []).push(l.id);
  }
  return out;
}

/**
 * Campaign → ad set → ad, as Meta has them for this app campaign; linked ads
 * Meta does not report (yet) in a last group of their own.
 */
export function buildTree(meta: MetaCampaignNumbers | null, links: AdLink[], funnels: TreeFunnels, ar: boolean): TreeNode[] {
  const objects = meta?.objects ?? [];
  const used = new Set<string>();
  const adNode = (o: MetaObject): TreeNode => {
    const link = links.find((l) => l.meta_ad_id === o.meta_id) ?? null;
    if (link) used.add(link.id);
    return { key: o.meta_id, level: "ad", obj: o, link, name: link?.label ?? o.name ?? o.meta_id, customers: link?.contacts ?? null,
      newClients: link?.new_clients ?? null, funnel: link ? funnels.byKey[link.id] : undefined, lastAt: link?.last_at ?? null, children: [] };
  };
  // An ad set or campaign: new clients and the last arrival add up from its linked ads;
  // customers come from its own funnel (distinct clients) when it has one.
  const roll = (n: TreeNode) => {
    const ads = n.children.flatMap((c) => (c.level === "ad" ? [c] : c.children));
    const linked = ads.filter((a) => a.link);
    if (linked.length) {
      n.newClients = linked.reduce((s, a) => s + (a.newClients ?? 0), 0);
      n.lastAt = linked.map((a) => a.lastAt).filter((x): x is string => !!x).sort().pop() ?? null;
      n.customers = n.funnel?.["1_in_group"] ?? linked.reduce((s, a) => s + (a.customers ?? 0), 0);
    }
    return n;
  };
  const campaigns = objects.filter((o) => o.level === "campaign");
  const tree: TreeNode[] = campaigns.map((c) => {
    const sets = objects.filter((o) => o.level === "adset" && o.campaign_meta_id === c.meta_id).map((s) => roll({
      key: s.meta_id, level: "adset", obj: s, link: null, name: s.name ?? s.meta_id, customers: null, newClients: null,
      funnel: funnels.byKey["set:" + s.meta_id], lastAt: null,
      children: objects.filter((o) => o.level === "ad" && o.adset_meta_id === s.meta_id).map(adNode).sort(bySpend) })).sort(bySpend);
    // Ads whose ad set Meta did not list sit directly under the campaign.
    const loose = objects.filter((o) => o.level === "ad" && o.campaign_meta_id === c.meta_id && !sets.some((s) => s.key === o.adset_meta_id))
      .map(adNode).sort(bySpend);
    return roll({ key: c.meta_id, level: "campaign", obj: c, link: null, name: c.name ?? c.meta_id, customers: null, newClients: null,
      funnel: campaigns.length === 1 ? funnels.total : undefined, lastAt: null, children: [...sets, ...loose] });
  }).sort(bySpend);
  const orphans = objects.filter((o) => o.level === "ad" && !campaigns.some((c) => c.meta_id === o.campaign_meta_id)).map(adNode);
  const unseen: TreeNode[] = links.filter((l) => !used.has(l.id)).map((l) => ({ key: "link-" + l.id, level: "ad", obj: null, link: l, name: l.label,
    customers: l.contacts, newClients: l.new_clients, funnel: funnels.byKey[l.id], lastAt: l.last_at, children: [] }));
  const rest = [...orphans, ...unseen];
  if (rest.length) {
    tree.push(roll({ key: "rest", level: "campaign", obj: null, link: null,
      name: ar ? "إعلانات مربوطة لم تظهر في Meta بعد" : "Linked ads Meta has not reported yet",
      customers: null, newClients: null, funnel: undefined, lastAt: null, children: rest }));
  }
  return tree;
}

function Delivery({ o, ar }: { o: MetaObject; ar: boolean }) {
  return (
    <>
      <Status tone={deliveryTone(o.effective_status)}>{deliveryLabel(o.effective_status, ar)}</Status>
      {o.issues.length > 0 && <> <Status tone="danger">{ar ? "تنبيه" : "Issue"}</Status></>}
    </>
  );
}

const LEVEL: Record<TreeNode["level"], [string, string]> = { campaign: ["Campaign", "حملة"], adset: ["Ad set", "مجموعة إعلانية"], ad: ["Ad", "إعلان"] };
const COUNT: Record<TreeNode["level"], [string, string]> = { campaign: ["ad sets", "مجموعات"], adset: ["ads", "إعلانات"], ad: ["", ""] };

/**
 * The tree: every campaign, ad set and ad with the same columns — Meta's
 * numbers, the customers and what came of them, and the cost per result.
 * Campaigns and ad sets fold; tapping a name opens everything Meta reports.
 */
export function TreeTable({ tree, ar, f, canManage, onEdit }: {
  tree: TreeNode[]; ar: boolean; f: Formats; canManage: boolean; onEdit: (l: AdLink) => void;
}) {
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const t = (a: string, e: string) => (ar ? a : e);
  const cols = 21 + (canManage ? 1 : 0);
  const sets = tree.flatMap((c) => c.children.filter((x) => x.level === "adset"));
  const allFolded = sets.length > 0 && sets.every((s) => folded[s.key]);

  const rows: ReactNode[] = [];
  const walk = (n: TreeNode, depth: number) => {
    const o = n.obj;
    const p = o?.period ?? null;
    const rt = rates(p);
    const spend = p?.spend ?? null;
    const isFolded = !!folded[n.key];
    const isOpen = !!open[n.key];
    const budget = o && n.level !== "ad" && (o.daily_budget != null || (o.lifetime_budget ?? 0) > 0);
    rows.push(
      <tr key={n.key} className={`alk-tree-row alk-tree-${n.level}`}>
        <td className="alk-title-cell">
          <div className="alk-tree-name" style={{ paddingInlineStart: depth * 24 }}>
            {n.children.length > 0 ? (
              <button className="alk-tree-fold" aria-expanded={!isFolded} aria-label={isFolded ? t("إظهار", "Show") : t("إخفاء", "Hide")}
                onClick={() => setFolded({ ...folded, [n.key]: !isFolded })}>{isFolded ? (ar ? "◂" : "▸") : "▾"}</button>
            ) : <span className="alk-tree-fold-space" />}
            <div>
              <span className="alk-tree-level">
                {LEVEL[n.level][ar ? 1 : 0]}{n.children.length > 0 && ` · ${n.children.length} ${COUNT[n.level][ar ? 1 : 0]}`}
              </span>
              <button className="alk-meta-name" aria-expanded={isOpen} onClick={() => setOpen({ ...open, [n.key]: !isOpen })}>
                <strong>{n.name}</strong>
              </button>
              {n.link && !n.link.active && <> <Status tone="attention">{t("متوقف", "Off")}</Status></>}
              <div className="alk-sidebar-note">
                {n.level === "ad" && o?.name && n.link && o.name !== n.link.label && <>{o.name} · </>}
                {(o?.meta_id ?? n.link?.meta_ad_id) && <bdi dir="ltr">{o?.meta_id ?? n.link?.meta_ad_id}</bdi>}
                {n.level === "ad" && !n.link && <> · {t("غير مربوط بوسم ManyChat", "no ManyChat tag")}</>}
                {budget && o!.daily_budget != null && <> · {t("ميزانية يومية", "daily budget")} {f.money(o!.daily_budget)}</>}
                {budget && o!.daily_budget == null && <> · {t("ميزانية كاملة", "lifetime budget")} {f.money(o!.lifetime_budget)}</>}
                {budget && o!.budget_remaining != null && <> · {t("المتبقي", "remaining")} {f.money(o!.budget_remaining)}</>}
              </div>
            </div>
          </div>
        </td>
        <td>
          {o ? <Delivery o={o} ar={ar} /> : "—"}
          {o && learningLabel(o.learning_stage, ar) && <div><Status tone="purple">{learningLabel(o.learning_stage, ar)}</Status></div>}
        </td>
        <td>{f.money(spend)}</td>
        <td>{f.money(o?.today?.spend ?? (o ? 0 : null))}</td>
        <td>{f.n(p?.impressions)}</td>
        <td>{f.n(p?.link_clicks)}</td>
        <td>{f.pct(rt.ctr)}</td>
        <td>{f.money(rt.cpm)}</td>
        <td>{f.n(p?.conversations)}</td>
        <td>{f.money(rt.cost_per_conversation)}</td>
        <td>{f.n(n.customers)}</td>
        <td>{f.n(n.newClients)}</td>
        {RESULT_STEPS.map((k) => <td key={k}>{f.n(n.funnel?.[k])}</td>)}
        <td>{f.money(costPer(spend, n.customers))}</td>
        <td>{f.money(costPer(spend, n.funnel?.["5_booked"]))}</td>
        <td>{f.money(costPer(spend, n.funnel?.["7_reserved"]))}</td>
        <td>{n.lastAt ? dateText(n.lastAt, ar, true) : "—"}</td>
        {canManage && <td>{n.link && <button className="alk-btn" onClick={() => onEdit(n.link!)}>{t("تعديل", "Edit")}</button>}</td>}
      </tr>,
    );
    if (isOpen) rows.push(<tr key={n.key + ":details"} className="alk-meta-details-row"><td colSpan={cols}><AdDetails row={n} ar={ar} f={f} /></td></tr>);
    if (!isFolded) for (const c of n.children) walk(c, depth + 1);
  };
  for (const n of tree) walk(n, 0);

  return (
    <>
      {sets.length > 0 && (
        <div className="alk-actions" style={{ marginBottom: 8 }}>
          <button className="alk-btn" onClick={() => setFolded(Object.fromEntries(sets.map((s) => [s.key, !allFolded])))}>
            {allFolded ? t("إظهار كل الإعلانات", "Show every ad") : t("المجموعات فقط", "Ad sets only")}
          </button>
        </div>
      )}
      <div className="alk-table-wrap alk-meta-wrap">
        <table className="alk-table alk-meta-table">
          <thead>
            <tr className="alk-meta-band">
              <th colSpan={2} />
              <th colSpan={8}>{t("أرقام Meta", "Meta")}</th>
              <th colSpan={7}>{t("العملاء في التطبيق", "Customers in the app")}</th>
              <th colSpan={3}>{t("التكلفة لكل", "Cost per")}</th>
              <th colSpan={1 + (canManage ? 1 : 0)} />
            </tr>
            <tr>
              <th>{t("الحملة ← المجموعة ← الإعلان", "Campaign → ad set → ad")}</th>
              <th>{t("الحالة", "Delivery")}</th>
              <th>{t("الصرف", "Spend")}</th>
              <th>{t("اليوم", "Today")}</th>
              <th>{t("الظهور", "Impressions")}</th>
              <th>{t("نقرات الرابط", "Link clicks")}</th>
              <th>CTR</th>
              <th>CPM</th>
              <th>{t("محادثات", "Conversations")}</th>
              <th>{t("تكلفة المحادثة", "Cost / conversation")}</th>
              <th>{t("العملاء", "Customers")}</th>
              <th>{t("جدد", "New")}</th>
              {RESULT_STEPS.map((k) => <th key={k}>{stepLabel(k, ar)}</th>)}
              <th>{t("عميل", "Customer")}</th>
              <th>{t("موعد", "Booking")}</th>
              <th>{t("حجز", "Reservation")}</th>
              <th>{t("آخر وصول", "Last arrival")}</th>
              {canManage && <th />}
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
    </>
  );
}

function Group({ title, items }: { title: string; items: [string, ReactNode][] }) {
  return (
    <div className="alk-meta-group-box">
      <h4>{title}</h4>
      <dl>{items.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
    </div>
  );
}

/** Everything Meta reports for one campaign, ad set or ad, and what each app result cost. */
export function AdDetails({ row, ar, f }: { row: TreeNode; ar: boolean; f: Formats }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const p = row.obj?.period ?? null;
  const total = row.obj?.total ?? null;
  const rt = rates(p);
  const spend = p?.spend ?? null;
  if (!row.obj) return <p className="alk-sidebar-note">{t("لا أرقام من Meta لهذا بعد (رقم الإعلان غير موجود في الحساب أو لم يُعرض بعد).",
    "No Meta numbers for this yet (the ad ID is not in the account, or it has not run).")}</p>;
  const actions = Object.entries(p?.actions ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="alk-meta-details">
      <Group title={t("التوصيل", "Delivery")} items={[
        [t("الحالة", "Status"), <Delivery o={row.obj} ar={ar} />],
        [t("الوصول (منذ البداية)", "Reach (since start)"), f.n(total?.reach)],
        [t("التكرار (منذ البداية)", "Frequency (since start)"), f.d(total?.frequency)],
        [t("الظهور", "Impressions"), f.n(p?.impressions)],
        ["CPM", f.money(rt.cpm)],
        [t("أيام بصرف", "Days with delivery"), f.n(p?.days)],
        ...(row.obj.issues.map((i, n) => [`${t("تنبيه", "Issue")} ${n + 1}`, i.summary ?? i.message ?? "—"] as [string, ReactNode])),
      ]} />
      <Group title={t("النقرات", "Clicks")} items={[
        [t("كل النقرات", "All clicks"), f.n(p?.clicks)], ["CTR", f.pct(rt.ctr)], ["CPC", f.money(rt.cpc)],
        [t("نقرات الرابط", "Link clicks"), f.n(p?.link_clicks)], [t("CTR الرابط", "Link CTR"), f.pct(rt.link_ctr)],
        [t("تكلفة نقرة الرابط", "Cost per link click"), f.money(rt.cost_per_link_click)],
        [t("نقرات للخارج", "Outbound clicks"), f.n(p?.outbound_clicks)],
      ]} />
      <Group title={t("المحادثات", "Messaging")} items={[
        [t("محادثات بدأت", "Conversations started"), f.n(p?.conversations)], [t("تكلفة المحادثة", "Cost per conversation"), f.money(rt.cost_per_conversation)],
        [t("أول رد", "First replies"), f.n(p?.first_replies)], [t("ردّ مرتين", "Replied twice (depth 2)"), f.n(p?.depth2)],
        [t("ردّ ٣ مرات", "Replied 3 times (depth 3)"), f.n(p?.depth3)], [t("نسبة من ردّ", "Share who replied"), f.pct(rt.reply_rate)],
      ]} />
      <Group title={t("التفاعل", "Engagement")} items={[
        [t("تفاعل مع المنشور", "Post engagement"), f.n(p?.post_engagement)], [t("تفاعلات", "Reactions"), f.n(p?.reactions)],
        [t("تعليقات", "Comments"), f.n(p?.comments)], [t("حفظ", "Saves"), f.n(p?.saves)], [t("مشاركات", "Shares"), f.n(p?.shares)],
        [t("زيارات الحساب", "Profile visits"), f.n(p?.profile_visits)],
      ]} />
      {(p?.video_plays ?? 0) > 0 && (
        <Group title={t("الفيديو", "Video")} items={[
          [t("تشغيل", "Plays"), f.n(p?.video_plays)], ["25%", f.n(p?.video_p25)], ["50%", f.n(p?.video_p50)], ["75%", f.n(p?.video_p75)],
          ["95%", f.n(p?.video_p95)], ["100%", f.n(p?.video_p100)], ["ThruPlay", f.n(p?.thruplays)],
          [t("متوسط المشاهدة", "Average play time"), f.secs(rt.avg_video_seconds)],
        ]} />
      )}
      <Group title={t("التكلفة لكل نتيجة في التطبيق", "Cost per app result")} items={[
        [t("عميل", "Customer"), f.money(costPer(spend, row.customers))],
        ...RESULT_STEPS.map((k) => [stepLabel(k, ar), f.money(costPer(spend, row.funnel?.[k]))] as [string, ReactNode]),
      ]} />
      {(total?.quality_ranking || total?.engagement_rate_ranking || total?.conversion_rate_ranking) && (
        <Group title={t("ترتيب الإعلان", "Ad rankings")} items={[
          [t("الجودة", "Quality"), rankingLabel(total?.quality_ranking, ar) ?? "—"],
          [t("التفاعل", "Engagement rate"), rankingLabel(total?.engagement_rate_ranking, ar) ?? "—"],
          [t("التحويل", "Conversion rate"), rankingLabel(total?.conversion_rate_ranking, ar) ?? "—"],
        ]} />
      )}
      {actions.length > 0 && (
        <Group title={t("كل ما أبلغت عنه Meta", "Every action Meta reported")} items={actions.map(([k, v]) => [actionLabel(k, ar), f.d(v, 2)] as [string, ReactNode])} />
      )}
    </div>
  );
}

/** Day by day for the campaign (account days, newest first). */
export function DaysTable({ days, ar, f }: { days: (MetaSums & { day: string })[]; ar: boolean; f: Formats }) {
  const t = (a: string, e: string) => (ar ? a : e);
  if (!days.length) return <p className="alk-sidebar-note">{t("لا أيام بصرف في هذه الفترة.", "No days with delivery in this period.")}</p>;
  return (
    <div className="alk-table-wrap">
      <table className="alk-table alk-meta-table">
        <thead><tr>
          <th>{t("اليوم", "Day")}</th><th>{t("الصرف", "Spend")}</th><th>{t("الظهور", "Impressions")}</th><th>{t("نقرات الرابط", "Link clicks")}</th>
          <th>CTR</th><th>CPM</th><th>{t("محادثات", "Conversations")}</th><th>{t("تكلفة المحادثة", "Cost / conversation")}</th><th>{t("ردّ مرتين", "Depth 2")}</th>
        </tr></thead>
        <tbody>
          {days.map((d) => {
            const r = rates(d);
            return (
              <tr key={d.day}>
                <td><bdi dir="ltr">{d.day}</bdi></td><td>{f.money(d.spend)}</td><td>{f.n(d.impressions)}</td><td>{f.n(d.link_clicks)}</td>
                <td>{f.pct(r.ctr)}</td><td>{f.money(r.cpm)}</td><td>{f.n(d.conversations)}</td><td>{f.money(r.cost_per_conversation)}</td><td>{f.n(d.depth2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Where the ads showed: platform and position (feed, stories, reels…). */
export function PlacementsTable({ rows, ar, f }: { rows: MetaCampaignNumbers["placements"]; ar: boolean; f: Formats }) {
  const t = (a: string, e: string) => (ar ? a : e);
  if (!rows.length) return <p className="alk-sidebar-note">{t("لا أرقام للمواضع في هذه الفترة.", "No placement numbers in this period.")}</p>;
  const all = rows.reduce((a, r) => a + r.spend, 0);
  return (
    <div className="alk-table-wrap">
      <table className="alk-table alk-meta-table">
        <thead><tr>
          <th>{t("الموضع", "Placement")}</th><th>{t("الصرف", "Spend")}</th><th>{t("النسبة", "Share")}</th><th>{t("الظهور", "Impressions")}</th>
          <th>{t("نقرات الرابط", "Link clicks")}</th><th>CPM</th><th>{t("محادثات", "Conversations")}</th><th>{t("تكلفة المحادثة", "Cost / conversation")}</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.platform + r.position}>
              <td>{placementLabel(r.platform, r.position, ar)}</td><td>{f.money(r.spend)}</td><td>{f.pct(all ? (r.spend / all) * 100 : null)}</td>
              <td>{f.n(r.impressions)}</td><td>{f.n(r.link_clicks)}</td><td>{f.money(rates(r).cpm)}</td><td>{f.n(r.conversations)}</td>
              <td>{f.money(costPer(r.spend, r.conversations))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
