import { money as sar } from '@/components/ui/standard/format';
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
import { Status } from "./StudioWorkspace";
import "./metaNumbers.css";

/**
 * Meta's numbers next to the app's (docs/ad-attribution.md): formatting, the
 * campaign → ad set → ad tree with each row's details, the day-by-day and
 * placement tables. The panel (StudioAdLeads.tsx) loads and lays them out.
 */
export type Funnel = Record<FunnelStep, number>;
export const RESULT_STEPS: FunnelStep[] = ["2_contacted", "3_reached", "5_booked", "6_visited", "7_reserved"];

export function formats(ar: boolean, currency: string | null) {
  // Latin digits in Arabic too (B6.1).
  const locale = ar ? "ar-SA-u-nu-latn" : "en-US";
  const nf = (d: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: d, minimumFractionDigits: 0 });
  let money: Intl.NumberFormat;
  try { money = new Intl.NumberFormat(locale, { style: "currency", currency: currency || "SAR", maximumFractionDigits: 2, minimumFractionDigits: 2 }); }
  catch { money = nf(2); }
  return {
    n: (v: number | null | undefined) => (v == null ? "—" : nf(0).format(v)),
    d: (v: number | null | undefined, digits = 2) => (v == null ? "—" : nf(digits).format(v)),
    pct: (v: number | null | undefined) => (v == null ? "—" : `${nf(2).format(v)}%`),
    money: (v: number | null | undefined) => (v == null ? "—" : (currency || "SAR") === "SAR" ? sar(v, ar ? "ar" : "en") : money.format(v)),
    secs: (v: number | null | undefined) => (v == null ? "—" : `${nf(1).format(v)} ${ar ? "ث" : "s"}`),
  };
}
export type Formats = ReturnType<typeof formats>;

/**
 * One row of the tree: a Meta campaign, ad set or ad (obj, when Meta reports
 * it), the link of an ad, and the app's results for its customers.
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

/** Running / stopped / problem, as one coloured dot and a word. */
function StatusDot({ o, ar }: { o: MetaObject | null; ar: boolean }) {
  if (!o) return <span className="app-dot-label"><i className="app-dot neutral" />{ar ? "غير موجود في Meta" : "Not in Meta"}</span>;
  const tone = o.issues.length ? "danger" : deliveryTone(o.effective_status);
  return <span className="app-dot-label"><i className={`app-dot ${tone}`} />{deliveryLabel(o.effective_status, ar)}</span>;
}

/**
 * The simple list: the campaign, its ad sets and their ads with only what
 * matters — spent, WhatsApp chats, customers, bookings, visits, reservations
 * and the cost of one customer. Tap an ad set to see its ads; tap a name for
 * everything Meta reports about it.
 */
export function SimpleTree({ tree, ar, f, canManage, onEdit }: {
  tree: TreeNode[]; ar: boolean; f: Formats; canManage: boolean; onEdit: (l: AdLink) => void;
}) {
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const t = (a: string, e: string) => (ar ? a : e);
  const COLS = 8;
  const rows: ReactNode[] = [];
  const walk = (n: TreeNode, depth: number) => {
    const o = n.obj;
    const spend = o?.period?.spend ?? null;
    const isShown = n.level === "campaign" || !!shown[n.key];
    const isOpen = !!open[n.key];
    // A budget shows where it is set: on the campaign or on each ad set (Meta sends 0 for the other).
    const budget = o?.daily_budget ? t(`${f.money(o.daily_budget)} يومياً`, `${f.money(o.daily_budget)} a day`)
      : o?.lifetime_budget ? t(`ميزانية ${f.money(o.lifetime_budget)}`, `budget ${f.money(o.lifetime_budget)}`) : null;
    const sub = n.level === "campaign"
      ? [t(`حملة · ${f.n(n.children.length)} مجموعات`, `Campaign · ${n.children.length} ad sets`), budget].filter(Boolean).join(" · ")
      : n.level === "adset"
        ? [t(`مجموعة · ${f.n(n.children.length)} إعلانات`, `Ad set · ${n.children.length} ads`), budget].filter(Boolean).join(" · ")
        : n.link ? null : t("لم يصل عميل من هذا الإعلان بعد", "No customer from this ad yet");
    rows.push(
      <tr key={n.key} className={`app-simple-row app-tree-${n.level}`}>
        <td>
          <div className="app-tree-name" style={{ paddingInlineStart: depth * 20 }}>
            {n.level === "adset" && n.children.length > 0 ? (
              <button className="app-tree-fold" aria-expanded={isShown} aria-label={isShown ? t("إخفاء الإعلانات", "Hide ads") : t("إظهار الإعلانات", "Show ads")}
                onClick={() => setShown({ ...shown, [n.key]: !isShown })}>{isShown ? "▾" : ar ? "◂" : "▸"}</button>
            ) : <span className="app-tree-fold-space" />}
            <div>
              <button className="app-meta-name" aria-expanded={isOpen} onClick={() => setOpen({ ...open, [n.key]: !isOpen })}>
                <strong>{n.name}</strong>
              </button>
              <div className="app-simple-sub"><StatusDot o={o} ar={ar} />{sub && <span>{sub}</span>}</div>
            </div>
          </div>
        </td>
        <td>{f.money(spend)}</td>
        <td>{f.n(o?.period?.conversations ?? (o ? 0 : null))}</td>
        <td>{f.n(n.customers)}</td>
        <td>{f.n(n.funnel?.["5_booked"])}</td>
        <td>{f.n(n.funnel?.["6_visited"])}</td>
        <td>{f.n(n.funnel?.["7_reserved"])}</td>
        <td><strong>{f.money(costPer(spend, n.customers))}</strong></td>
      </tr>,
    );
    if (isOpen) {
      rows.push(
        <tr key={n.key + ":details"} className="app-meta-details-row">
          <td colSpan={COLS}>
            {canManage && n.link && (
              <div className="app-actions" style={{ marginBottom: 8 }}>
                <button className="app-btn" onClick={() => onEdit(n.link!)}>{t("تعديل ربط الإعلان", "Edit the ad link")}</button>
              </div>
            )}
            <AdDetails row={n} ar={ar} f={f} />
          </td>
        </tr>,
      );
    }
    if (isShown) for (const c of n.children) walk(c, depth + 1);
  };
  for (const n of tree) walk(n, 0);
  return (
    <div className="app-table-wrap app-meta-wrap">
      <table className="app-table app-simple-table">
        <thead>
          <tr>
            <th>{t("الإعلانات", "Ads")}</th>
            <th>{t("الصرف", "Spent")}</th>
            <th>{t("محادثات", "Chats")}</th>
            <th>{t("عملاء", "Customers")}</th>
            <th>{t("مواعيد", "Bookings")}</th>
            <th>{t("زيارات", "Visits")}</th>
            <th>{t("حجوزات", "Reservations")}</th>
            <th>{t("تكلفة العميل", "Cost per customer")}</th>
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

function Group({ title, items }: { title: string; items: [string, ReactNode][] }) {
  return (
    <div className="app-meta-group-box">
      <h4>{title}</h4>
      <dl>{items.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
    </div>
  );
}

/**
 * Everything Meta reports for one campaign, ad set or ad, and what each app
 * result cost; `appItems` replaces the last part with the caller's app numbers.
 */
export function AdDetails({ row, ar, f, appItems }: {
  row: Pick<TreeNode, "obj" | "customers" | "funnel">; ar: boolean; f: Formats; appItems?: [string, ReactNode][];
}) {
  const t = (a: string, e: string) => (ar ? a : e);
  const p = row.obj?.period ?? null;
  const total = row.obj?.total ?? null;
  const rt = rates(p);
  const spend = p?.spend ?? null;
  if (!row.obj) return <p className="app-sidebar-note">{t("لا أرقام من Meta لهذا بعد (رقم الإعلان غير موجود في الحساب أو لم يُعرض بعد).",
    "No Meta numbers for this yet (the ad ID is not in the account, or it has not run).")}</p>;
  const actions = Object.entries(p?.actions ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="app-meta-details">
      <Group title={t("التوصيل", "Delivery")} items={[
        [t("الحالة", "Status"), <Delivery o={row.obj} ar={ar} />],
        ...(learningLabel(row.obj.learning_stage, ar) ? [[t("التعلّم", "Learning"), learningLabel(row.obj.learning_stage, ar)] as [string, ReactNode]] : []),
        ...(row.obj.budget_remaining != null && (row.obj.daily_budget != null || row.obj.lifetime_budget != null) ? [[t("المتبقي من الميزانية", "Budget remaining"), f.money(row.obj.budget_remaining)] as [string, ReactNode]] : []),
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
      <Group title={t("المحادثات كما تعدّها Meta", "Messaging, as Meta counts it")} items={[
        [t("محادثات بدأت", "Conversations started"), f.n(p?.conversations)], [t("تكلفة المحادثة", "Cost per conversation"), f.money(rt.cost_per_conversation)],
        [t("أول رد", "First replies"), f.n(p?.first_replies)], [t("ردّ مرتين", "Replied twice (depth 2)"), f.n(p?.depth2)],
        [t("ردّ 3 مرات", "Replied 3 times (depth 3)"), f.n(p?.depth3)], [t("نسبة من ردّ", "Share who replied"), f.pct(rt.reply_rate)],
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
      {appItems ? <Group title={t("من التطبيق", "From the app")} items={appItems} /> : (
        <Group title={t("التكلفة لكل نتيجة في التطبيق", "Cost per app result")} items={[
          [t("عميل", "Customer"), f.money(costPer(spend, row.customers))],
          ...RESULT_STEPS.map((k) => [stepLabel(k, ar), f.money(costPer(spend, row.funnel?.[k]))] as [string, ReactNode]),
        ]} />
      )}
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
  if (!days.length) return <p className="app-sidebar-note">{t("لا أيام بصرف في هذه الفترة.", "No days with delivery in this period.")}</p>;
  return (
    <div className="app-table-wrap">
      <table className="app-table app-meta-table">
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
  if (!rows.length) return <p className="app-sidebar-note">{t("لا أرقام للمواضع في هذه الفترة.", "No placement numbers in this period.")}</p>;
  const all = rows.reduce((a, r) => a + r.spend, 0);
  return (
    <div className="app-table-wrap">
      <table className="app-table app-meta-table">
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
