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
 * per-ad rows with their details, the day-by-day and placement tables. The
 * panel (StudioAdLeads.tsx) loads and lays them out.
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

/** One ad row: Meta's ad (if Meta reports it) and its ManyChat link (if linked). */
export interface AdRow { key: string; ad: MetaObject | null; link: AdLink | null; funnel: Funnel | null | undefined }

/** Ads grouped by ad set, each set with its Meta object; links Meta does not report (yet) at the end. */
export function adGroups(meta: MetaCampaignNumbers | null, links: AdLink[], funnels: Record<string, Funnel | null>) {
  const objects = meta?.objects ?? [];
  const ads = objects.filter((o) => o.level === "ad");
  const used = new Set<string>();
  const rows: AdRow[] = ads.map((ad) => {
    const link = links.find((l) => l.meta_ad_id === ad.meta_id) ?? null;
    if (link) used.add(link.id);
    return { key: ad.meta_id, ad, link, funnel: link ? funnels[link.id] : undefined };
  });
  for (const l of links) if (!used.has(l.id)) rows.push({ key: "link-" + l.id, ad: null, link: l, funnel: funnels[l.id] });
  const sets = objects.filter((o) => o.level === "adset");
  const groups: { set: MetaObject | null; rows: AdRow[] }[] = sets.map((set) => ({ set, rows: rows.filter((r) => r.ad?.adset_meta_id === set.meta_id) }));
  const rest = rows.filter((r) => !r.ad || !sets.some((s) => s.meta_id === r.ad?.adset_meta_id));
  if (rest.length) groups.push({ set: null, rows: rest });
  // Spend first within a set: what Meta is putting money on.
  for (const g of groups) g.rows.sort((a, b) => (b.ad?.period?.spend ?? -1) - (a.ad?.period?.spend ?? -1));
  return groups.filter((g) => g.rows.length || g.set);
}

function Delivery({ o, ar }: { o: MetaObject; ar: boolean }) {
  return (
    <>
      <Status tone={deliveryTone(o.effective_status)}>{deliveryLabel(o.effective_status, ar)}</Status>
      {o.issues.length > 0 && <> <Status tone="danger">{ar ? "تنبيه" : "Issue"}</Status></>}
    </>
  );
}

/** The per-ad table: Meta's numbers, then the customers and what came of them, then the costs. */
export function AdsTable({ groups, ar, f, canManage, onEdit }: {
  groups: ReturnType<typeof adGroups>; ar: boolean; f: Formats; canManage: boolean; onEdit: (l: AdLink) => void;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const t = (a: string, e: string) => (ar ? a : e);
  const cols = 21 + (canManage ? 1 : 0);
  return (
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
            <th>{t("الإعلان", "Ad")}</th>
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
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.set?.meta_id ?? "rest"}>
              <tr className="alk-meta-group">
                <td colSpan={cols}>
                  {g.set ? (
                    <>
                      <strong>{g.set.name ?? g.set.meta_id}</strong> <Delivery o={g.set} ar={ar} />
                      {learningLabel(g.set.learning_stage, ar) && <> <Status tone="purple">{learningLabel(g.set.learning_stage, ar)}</Status></>}
                      <span className="alk-meta-muted">
                        {g.set.daily_budget != null && <> · {t("الميزانية اليومية", "Daily budget")} {f.money(g.set.daily_budget)}</>}
                        {g.set.budget_remaining != null && <> · {t("المتبقي", "Remaining")} {f.money(g.set.budget_remaining)}</>}
                        {g.set.period && <> · {t("الصرف", "Spend")} {f.money(g.set.period.spend)}</>}
                      </span>
                    </>
                  ) : (
                    <span className="alk-meta-muted">{t("إعلانات لم تظهر في Meta بعد أو خارج مجموعات هذه الحملة", "Ads Meta has not reported yet, or outside this campaign's ad sets")}</span>
                  )}
                </td>
              </tr>
              {g.rows.map((r) => {
                const p = r.ad?.period ?? null;
                const rt = rates(p);
                const spend = p?.spend ?? null;
                const customers = r.link?.contacts ?? null;
                const isOpen = !!open[r.key];
                return (
                  <Fragment key={r.key}>
                    <tr>
                      <td className="alk-title-cell">
                        <button className="alk-meta-name" aria-expanded={isOpen} onClick={() => setOpen({ ...open, [r.key]: !isOpen })}>
                          <span aria-hidden>{isOpen ? "▾" : ar ? "◂" : "▸"}</span> <strong>{r.link?.label ?? r.ad?.name ?? r.key}</strong>
                        </button>
                        {r.link && !r.link.active && <> <Status tone="attention">{t("متوقف", "Off")}</Status></>}
                        <div className="alk-sidebar-note">
                          {r.ad?.name && r.link && r.ad.name !== r.link.label && <>{r.ad.name} · </>}
                          <bdi dir="ltr">{r.ad?.meta_id ?? r.link?.meta_ad_id}</bdi>
                          {!r.link && <> · {t("غير مربوط بوسم", "no ManyChat tag")}</>}
                        </div>
                      </td>
                      <td>{r.ad ? <Delivery o={r.ad} ar={ar} /> : "—"}</td>
                      <td>{f.money(spend)}</td>
                      <td>{f.money(r.ad?.today?.spend ?? (r.ad ? 0 : null))}</td>
                      <td>{f.n(p?.impressions)}</td>
                      <td>{f.n(p?.link_clicks)}</td>
                      <td>{f.pct(rt.ctr)}</td>
                      <td>{f.money(rt.cpm)}</td>
                      <td>{f.n(p?.conversations)}</td>
                      <td>{f.money(rt.cost_per_conversation)}</td>
                      <td>{f.n(customers)}</td>
                      <td>{f.n(r.link?.new_clients)}</td>
                      {RESULT_STEPS.map((k) => <td key={k}>{f.n(r.funnel?.[k])}</td>)}
                      <td>{f.money(costPer(spend, customers))}</td>
                      <td>{f.money(costPer(spend, r.funnel?.["5_booked"]))}</td>
                      <td>{f.money(costPer(spend, r.funnel?.["7_reserved"]))}</td>
                      <td>{r.link ? dateText(r.link.last_at, ar, true) : "—"}</td>
                      {canManage && <td>{r.link && <button className="alk-btn" onClick={() => onEdit(r.link!)}>{t("تعديل", "Edit")}</button>}</td>}
                    </tr>
                    {isOpen && (
                      <tr className="alk-meta-details-row">
                        <td colSpan={cols}><AdDetails row={r} ar={ar} f={f} /></td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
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

/** Everything Meta reports for one ad, and what each app result cost. */
export function AdDetails({ row, ar, f }: { row: AdRow; ar: boolean; f: Formats }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const p = row.ad?.period ?? null;
  const total = row.ad?.total ?? null;
  const rt = rates(p);
  const spend = p?.spend ?? null;
  if (!row.ad) return <p className="alk-sidebar-note">{t("لا أرقام من Meta لهذا الإعلان بعد (رقم الإعلان غير موجود في الحساب أو لم يُعرض بعد).",
    "No Meta numbers for this ad yet (the ad ID is not in the account, or it has not run).")}</p>;
  const actions = Object.entries(p?.actions ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className="alk-meta-details">
      <Group title={t("التوصيل", "Delivery")} items={[
        [t("الحالة", "Status"), <Delivery o={row.ad} ar={ar} />],
        [t("الوصول (منذ البداية)", "Reach (since start)"), f.n(total?.reach)],
        [t("التكرار (منذ البداية)", "Frequency (since start)"), f.d(total?.frequency)],
        [t("الظهور", "Impressions"), f.n(p?.impressions)],
        ["CPM", f.money(rt.cpm)],
        [t("أيام بصرف", "Days with delivery"), f.n(p?.days)],
        ...(row.ad.issues.map((i, n) => [`${t("تنبيه", "Issue")} ${n + 1}`, i.summary ?? i.message ?? "—"] as [string, ReactNode])),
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
        [t("عميل", "Customer"), f.money(costPer(spend, row.link?.contacts))],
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
