import { useEffect, useMemo, useState } from "react";
import {
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Building2, FolderOpen, LayoutDashboard, Layers, RefreshCw } from "lucide-react";
import { useAppStore } from "@/stores/appStore";
import {
  useCanAccessPage,
  useApplyViewScope,
  usePermission,
} from "@/hooks/usePermission";
import { useHas } from "@/lib/access/useAccess";
import {
  modelByName,
  resolveProjectView,
  optionsFor,
  fieldByCandidates,
  type ProjectView,
} from "@/lib/projects/projectView";
import { useSignedImage } from "@/lib/projects/useSignedImage";
import {
  inventoryTotals,
  linkedId,
  activeOffer,
  isOpenForSale,
  activeReservation,
  STATUS_OPTIONS,
} from "@/lib/inventory/commercial";
import {
  refreshInventory,
  inventoryAction,
  useInventoryState,
} from "@/lib/inventory/client";
import { getEntityFieldText } from "@/lib/recordTranslation/store";
import { normalizeForSearch } from "@/lib/recordSearch";
import UnitsInventory from "@/pages/Projects/components/UnitsInventory";
import ProjectMaterial from "./ProjectMaterial";
import { FilesTab } from "@/pages/Projects/components/ProjectExtraTabs";
import PaymentPlansTabPane from "@/pages/Records/components/PaymentPlansTabPane";
import RecordFormModal from "@/pages/Records/components/RecordFormModal";
import type { AppRecord } from "@/types";
import PartnerInventory from "./PartnerInventory";
import { ProjectRegaLicenceCard } from "@/pages/Marketing/compliance/ProjectRegaLicenceCard";

function ProjectImage({ view }: { view: ProjectView }) {
  const image = useSignedImage(view.imageRef);
  return image ? (
    <img
      src={image}
      alt={view.name ?? ""}
      className="w-full h-36 object-cover"
    />
  ) : (
    <div className="h-36 bg-gradient-to-br from-chocolate/10 to-sand/40 flex items-center justify-center">
      <Building2 className="text-copper/40" size={40} />
    </div>
  );
}
export default function InventoryHome() {
  const store = useAppStore();
  const isAr = store.language === "ar";
  const txt = (ar: string, en: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  const { section } = useParams();
  const [params, setParams] = useSearchParams();
  const backend = useInventoryState();
  const canSetDiscount = useHas("inventory", "prices.edit");
  const canViewPartners = useHas("inventory", "partner_inventory.view");
  const canManagePartners = useHas("inventory", "partner_inventory.manage");
  const canOverview = useCanAccessPage("pi_command_center");
  const canProjects = useCanAccessPage("pi_portfolio");
  const canMaterial = useCanAccessPage("project_material");
  const pm = modelByName(store.models, "all_projects");
  const um = modelByName(store.models, "units");
  const om = modelByName(store.models, "offer_prices");
  const rm = modelByName(store.models, "reservations");
  const projects = useApplyViewScope(
    pm,
    pm ? (store.records[pm.id] ?? []) : [],
  );
  const units = useApplyViewScope(um, um ? (store.records[um.id] ?? []) : []);
  const scopedOffers = useApplyViewScope(
    om,
    om ? (store.records[om.id] ?? []) : [],
  );
  const scopedReservations = useApplyViewScope(
    rm,
    rm ? (store.records[rm.id] ?? []) : [],
  );
  const canCreate = usePermission(pm?.id ?? "", "create");
  const canEdit = usePermission(pm?.id ?? "", "edit");
  const canCreateUnits = usePermission(um?.id ?? "", "create");
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("");
  const [construction, setConstruction] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  // `?tab=files` opens a project straight on its files (from Project material).
  const [projectTab, setProjectTab] = useState<"overview" | "units" | "files">(
    params.get("tab") === "files" ? "files" : "overview",
  );
  const [editRecord, setEditRecord] = useState<string | null | undefined>();
  const [newUnit, setNewUnit] = useState(false);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const isPartnerSection = section === "partners";
  useEffect(() => {
    if (isPartnerSection) return;
    void refreshInventory();
    // Record changes already arrive through realtime; this poll only catches
    // hold expiries and other users' inventory events/documents.
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshInventory();
    }, 5 * 60000);
    return () => window.clearInterval(interval);
  }, [isPartnerSection]);
  const views = useMemo(
    () =>
      projects.map((r) =>
        resolveProjectView(
          { models: store.models, records: store.records },
          r,
          { isAr, translate: getEntityFieldText },
        ),
      ),
    [projects, store.models, store.records, isAr],
  );
  const projectId = params.get("project") ?? "";
  const detailId = params.get("detail");
  useEffect(() => {
    if (!detailId) return;
    const requested = params.get("tab");
    setProjectTab(requested === "files" || requested === "units" ? requested : "overview");
  }, [detailId, params]);
  const detail = views.find((v) => v.id === detailId);
  const projectUnits = (id: string) =>
    units.filter((u) => linkedId(u.data.project_id) === id);
  const selectedUnits = projectId ? projectUnits(projectId) : units;
  const totals = inventoryTotals(selectedUnits);
  const tabs = [
    {
      key: "overview",
      page: "pi_command_center",
      label: txt("نظرة عامة", "Overview"),
      icon: LayoutDashboard,
      allowed: canOverview,
    },
    {
      key: "projects",
      page: "pi_portfolio",
      label: txt("المشاريع", "Projects"),
      icon: Building2,
      allowed: canProjects,
    },
    {
      key: "units",
      page: "pi_portfolio",
      label: txt("الوحدات", "Units"),
      icon: Layers,
      allowed: canProjects,
    },
    {
      key: "partners",
      page: "pi_portfolio",
      label: txt("مخزون الشركاء", "Partner inventory"),
      icon: Building2,
      allowed: canProjects && canViewPartners,
    },
    // What each project can send clients and what it is missing (docs/library.md).
    {
      key: "material",
      page: "project_material",
      label: txt("مواد المشاريع", "Project material"),
      icon: FolderOpen,
      allowed: canMaterial,
    },
  ].filter((t) => t.allowed);
  const active = tabs.some((t) => t.key === section) ? section : tabs[0]?.key;
  const jump = (tab: string, status?: string, project?: string) => {
    const next = new URLSearchParams();
    if (project ?? projectId) next.set("project", project ?? projectId);
    if (status) next.set("status", status);
    navigate(`/projects-inventory/${tab}?${next}`);
  };
  const serverNow = backend.serverTime
    ? Date.parse(backend.serverTime)
    : Date.now();
  const offers = scopedOffers.filter(
    (r) =>
      activeOffer(r, serverNow) &&
      selectedUnits.some(
        (u) => u.id === linkedId(r.data.unit_id) && isOpenForSale(u),
      ),
  );
  const reservations = scopedReservations.filter(
    (r) =>
      activeReservation(r, serverNow) &&
      Date.parse(String(r.data.expires_at)) < serverNow + 3 * 86400000 &&
      selectedUnits.some((u) => u.id === linkedId(r.data.unit_id)),
  );
  const q = normalizeForSearch(search);
  const filtered = views.filter(
    (v) =>
      (!q ||
        normalizeForSearch([v.name, v.city, v.district].join(" ")).includes(
          q,
        )) &&
      (!city || v.city === city) &&
      (!construction || v.construction?.value === construction) &&
      (!openOnly || inventoryTotals(projectUnits(v.id)).open > 0),
  );
  const money = (n: number) =>
    `${n.toLocaleString(isAr ? "ar-SA" : "en-US")} ${txt("ر.س", "SAR")}`;
  if (active && section !== active)
    return <Navigate to={`/projects-inventory/${active}`} replace />;
  return (
    <div className="p-4 md:p-6 space-y-5" dir={isAr ? "rtl" : "ltr"}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-chocolate">
            {txt("المشاريع والمخزون", "Projects & Inventory")}
          </h1>
          <p className="text-sm text-charcoal/50 mt-1">
            {txt(
              "المشاريع والوحدات والعروض والحجوزات",
              "Projects, units, offers and reservations",
            )}
          </p>
        </div>
        {active !== "partners" && <button
          disabled={backend.loading}
          className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-sm inline-flex items-center gap-2"
          onClick={() => void refreshInventory()}
        >
          <RefreshCw
            size={15}
            className={backend.loading ? "animate-spin" : ""}
          />
          {txt("تحديث", "Refresh")}
        </button>}
      </header>
      <nav
        className="flex flex-wrap gap-2 border-b border-sand"
        aria-label={txt("أقسام المخزون", "Inventory sections")}
      >
        {tabs.map((t) => (
          <button
            key={t.key}
            className={`px-4 py-3 text-sm inline-flex gap-2 items-center border-b-2 ${active === t.key ? "border-copper text-copper font-bold" : "border-transparent text-charcoal/50"}`}
            onClick={() => jump(t.key)}
          >
            <t.icon size={16} />
            {t.label}
          </button>
        ))}
      </nav>
      {active === "partners" && (
        <PartnerInventory isAr={isAr} canManage={canManagePartners} />
      )}
      {active !== "partners" && backend.error && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900"
        >
          {txt(
            "المخزون التجاري غير جاهز في قاعدة البيانات الحالية. بيانات السجلات للعرض فقط حتى تطبيق الترحيل والتحقق منه.",
            "The commercial inventory backend is unavailable. Existing records are read-only here until its migration is applied and verified.",
          )}
          <details className="text-xs mt-1">
            <summary>{txt("التفاصيل", "Details")}</summary>
            {backend.error}
          </details>
        </div>
      )}
      {!active && (
        <p>
          {txt(
            "لا توجد صلاحية لعرض هذا القسم.",
            "You do not have access to this section.",
          )}
        </p>
      )}
      {active && active !== "partners" && active !== "material" && !detail && (
        <label className="flex items-center gap-3 text-sm">
          {txt("المشروع", "Project")}
          <select
            aria-label={txt("تصفية المشروع", "Project filter")}
            className="form-input max-w-sm"
            value={projectId}
            onChange={(e) => {
              const next = new URLSearchParams(params);
              next.delete("detail");
              if (e.target.value) next.set("project", e.target.value);
              else next.delete("project");
              setParams(next);
            }}
          >
            {<option value="">{txt("جميع المشاريع", "All projects")}</option>}
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {active === "overview" && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            {[
              [txt("إجمالي الوحدات", "Total units"), totals.total, ""],
              [txt("متاحة للبيع", "Open for sale"), totals.open, "open"],
              [txt("محجوزة", "Reserved"), totals.reserved, "reserved"],
              [txt("مباعة", "Sold"), totals.sold, "sold"],
              [txt("موقوفة", "Blocked"), totals.blocked, "blocked"],
              [
                txt("قيمة المخزون المتاح", "Sellable inventory value"),
                money(totals.sellableValue),
                "open",
              ],
            ].map(([label, value, filter]) => (
              <button
                key={String(label)}
                onClick={() => jump("units", String(filter))}
                className="card p-4 text-start hover:border-copper/40"
              >
                <div className="text-xs text-charcoal/50">{label}</div>
                <div className="text-xl font-bold text-chocolate mt-2">
                  {value}
                </div>
              </button>
            ))}
          </div>
          <p className="text-xs text-charcoal/50">
            {txt(
              "قيمة المخزون من أسعار القائمة للوحدات المتاحة وتحت العرض؛ ليست إيرادات مبيعات.",
              "Inventory value uses list prices of Available and Under Offer units; it is not sales revenue.",
            )}{" "}
            {totals.missingPrices > 0 &&
              txt(
                `${totals.missingPrices} وحدة دون سعر قائمة.`,
                `${totals.missingPrices} units have no list price.`,
              )}{" "}
            {totals.unknown > 0 &&
              txt(
                `${totals.unknown} وحدة تحتاج مراجعة الحالة.`,
                `${totals.unknown} units need status review.`,
              )}
          </p>
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="text-start p-4 font-bold">
                {txt("مقارنة المشاريع", "Project comparison")}
              </caption>
              <thead>
                <tr className="text-xs text-charcoal/50">
                  {[
                    txt("المشروع", "Project"),
                    txt("الإجمالي", "Total"),
                    ...STATUS_OPTIONS.map((o) =>
                      isAr ? o.label_ar : o.label_en,
                    ),
                    txt("تقدم المبيعات", "Sales progress"),
                  ].map((l) => (
                    <th key={l} className="p-3 text-start">
                      {l}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {views
                  .filter((v) => !projectId || v.id === projectId)
                  .map((v) => {
                    const t = inventoryTotals(projectUnits(v.id));
                    return (
                      <tr key={v.id} className="border-t border-sand/40">
                        <td className="p-3">
                          <button
                            className="text-copper font-bold"
                            onClick={() => {
                              setProjectTab("overview");
                              navigate(
                                `/projects-inventory/projects?detail=${v.id}`,
                              );
                            }}
                          >
                            {v.name}
                          </button>
                        </td>
                        <td className="p-3">
                          <button onClick={() => jump("units", "", v.id)}>
                            {t.total}
                          </button>
                        </td>
                        {STATUS_OPTIONS.map((s) => (
                          <td key={s.value} className="p-3">
                            <button
                              className="text-copper"
                              onClick={() => jump("units", s.value, v.id)}
                            >
                              {t[s.value as keyof typeof t]}
                            </button>
                          </td>
                        ))}
                        <td className="p-3 min-w-32">
                          <div className="text-xs mb-1">
                            {t.total ? Math.round((t.sold / t.total) * 100) : 0}
                            %
                          </div>
                          <div className="h-1.5 bg-sand/40 rounded">
                            <div
                              className="h-full bg-copper rounded"
                              style={{
                                width: `${t.total ? (t.sold / t.total) * 100 : 0}%`,
                              }}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            {[
              [
                txt(
                  "الحجوزات التي تنتهي خلال ٣ أيام",
                  "Reservations expiring within 3 days",
                ),
                reservations,
              ],
              [
                txt("عروض بانتظار الرد", "Offers awaiting response"),
                offers.filter((o) => o.data.offer_status === "sent"),
              ],
            ].map(([title, records]) => (
              <section className="card p-4" key={String(title)}>
                <h2 className="font-bold text-sm mb-3">{String(title)}</h2>
                {(records as AppRecord[]).length === 0 && (
                  <p className="text-sm text-charcoal/40">
                    {txt("لا توجد سجلات", "No records")}
                  </p>
                )}
                {(records as AppRecord[]).map((r) => (
                  <button
                    key={r.id}
                    className="block w-full text-start border-t border-sand/30 py-2 text-sm"
                    onClick={() =>
                      navigate(
                        `/projects-inventory/units?unit=${linkedId(r.data.unit_id)}`,
                      )
                    }
                  >
                    {txt("الوحدة", "Unit")}{" "}
                    {String(
                      units.find((u) => u.id === linkedId(r.data.unit_id))?.data
                        .unit_number ?? "—",
                    )}{" "}
                    · {String(r.data.expires_at ?? r.data.valid_until)}
                  </button>
                ))}
              </section>
            ))}
          </div>
          {canSetDiscount && (
            <form
              className="card p-4 flex flex-wrap gap-3 items-center"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                setDiscountError(null);
                void inventoryAction("settings", undefined, undefined, {
                  discount_limit: Number(data.get("limit")),
                }).catch((e) => setDiscountError(String(e)));
              }}
            >
              <label className="text-xs">
                {txt(
                  "حد الخصم دون اعتماد (%)",
                  "Discount approval threshold (%)",
                )}
                <input
                  name="limit"
                  aria-label={txt("حد الخصم", "Discount threshold")}
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  required
                  key={backend.discountLimit}
                  defaultValue={backend.discountLimit}
                  className="form-input ms-2 w-20"
                />
              </label>
              <button
                disabled={!backend.ready}
                className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-xs"
              >
                {txt("حفظ", "Save")}
              </button>
              {discountError && (
                <span role="alert" className="text-xs text-red-700">
                  {discountError}
                </span>
              )}
            </form>
          )}
        </>
      )}
      {active === "projects" && !detail && (
        <>
          <div className="flex flex-wrap gap-2">
            <input
              aria-label={txt("بحث المشاريع", "Search projects")}
              placeholder={txt(
                "ابحث عن مشروع أو موقع",
                "Search project or location",
              )}
              className="form-input flex-1 min-w-48"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label={txt("المدينة", "City")}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="form-input"
            >
              <option value="">{txt("كل المدن", "All cities")}</option>
              {[...new Set(views.map((v) => v.city).filter(Boolean))].map(
                (c) => (
                  <option key={c!}>{c}</option>
                ),
              )}
            </select>
            <select
              aria-label={txt("الإنشاء", "Construction")}
              className="form-input"
              value={construction}
              onChange={(e) => setConstruction(e.target.value)}
            >
              <option value="">
                {txt("كل مراحل الإنشاء", "All construction stages")}
              </option>
              {[
                ...new Map(
                  views
                    .filter((v) => v.construction)
                    .map((v) => [v.construction!.value, v.construction!]),
                ).values(),
              ].map((c) => (
                <option key={c.value} value={c.value}>
                  {isAr ? c.label_ar : c.label_en}
                </option>
              ))}
            </select>
            <label className="flex gap-2 items-center text-xs">
              <input
                type="checkbox"
                checked={openOnly}
                onChange={(e) => setOpenOnly(e.target.checked)}
              />
              {txt("متاح للبيع", "Open for sale")}
            </label>
            {canCreate && (
              <button
                className="rounded-lg bg-copper text-white px-3 py-2 font-bold hover:bg-chocolate disabled:opacity-40 text-sm"
                onClick={() => setEditRecord(null)}
              >
                {txt("إضافة مشروع", "Add Project")}
              </button>
            )}
          </div>
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered
              .filter((v) => !projectId || v.id === projectId)
              .map((v) => {
                const t = inventoryTotals(projectUnits(v.id));
                return (
                  <button
                    className="card overflow-hidden text-start hover:shadow-md transition-shadow"
                    key={v.id}
                    onClick={() => {
                      setProjectTab("overview");
                      const next = new URLSearchParams(params);
                      next.set("detail", v.id);
                      setParams(next);
                    }}
                  >
                    <ProjectImage view={v} />
                    <div className="p-4 space-y-2">
                      <h2 className="text-lg font-bold text-chocolate">
                        {v.name}
                      </h2>
                      <p className="text-xs text-charcoal/50">
                        {[v.city, v.district].filter(Boolean).join(" · ") ||
                          "—"}
                      </p>
                      <p className="text-xs">
                        {v.construction
                          ? isAr
                            ? v.construction.label_ar
                            : v.construction.label_en
                          : "—"}{" "}
                        · {txt("التسليم", "Handover")}:{" "}
                        {String(v.raw.data.handover_date ?? "—")}
                      </p>
                      {v.raw.data.construction_progress != null && (
                        <p className="text-xs text-charcoal/60">
                          {txt("تقدم الإنشاء", "Construction progress")}:{" "}
                          {String(v.raw.data.construction_progress)}%
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2 text-xs">
                        <strong>
                          {txt("الإجمالي", "Total")}: {t.total}
                        </strong>
                        {STATUS_OPTIONS.map((s) => (
                          <span key={s.value}>
                            {isAr ? s.label_ar : s.label_en}:{" "}
                            {t[s.value as keyof typeof t]}
                          </span>
                        ))}
                      </div>
                    </div>
                  </button>
                );
              })}
          </div>
          {filtered.length === 0 && (
            <div className="card p-10 text-center text-charcoal/50">
              {txt("لا توجد مشاريع مطابقة.", "No matching projects.")}
            </div>
          )}
        </>
      )}
      {active === "projects" && detail && (
        <section className="space-y-4">
          <div className="flex justify-between">
            <button
              className="text-copper text-sm"
              onClick={() => {
                const next = new URLSearchParams(params);
                next.delete("detail");
                setParams(next);
              }}
            >
              {txt("العودة للمشاريع", "Back to projects")}
            </button>
            {canEdit && (
              <button
                onClick={() => setEditRecord(detail.id)}
                className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-xs"
              >
                {txt("تعديل المشروع", "Edit Project")}
              </button>
            )}
          </div>
          <h2 className="text-xl text-chocolate font-bold">{detail.name}</h2>
          <nav className="flex gap-2">
            {(["overview", "units", "files"] as const).map((t) => (
              <button
                key={t}
                className={
                  projectTab === t
                    ? "rounded-lg bg-copper text-white px-3 py-2 font-bold hover:bg-chocolate disabled:opacity-40 text-sm"
                    : "rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-sm"
                }
                onClick={() => {
                  setProjectTab(t);
                  const next = new URLSearchParams(params);
                  if (t === "overview") next.delete("tab");
                  else next.set("tab", t);
                  setParams(next, { replace: true });
                }}
              >
                {t === "overview"
                  ? txt("نظرة عامة", "Overview")
                  : t === "units"
                    ? txt("الوحدات", "Units")
                    : txt("الملفات", "Files")}
              </button>
            ))}
          </nav>
          {projectTab === "overview" && (
            <div className="grid lg:grid-cols-2 gap-4">
              <div className="lg:col-span-2">
                <ProjectRegaLicenceCard key={detail.raw.id} record={detail.raw} />
              </div>
              <section className="card p-5 space-y-4">
                <ProjectImage view={detail} />
                <p className="whitespace-pre-wrap text-sm">
                  {String(
                    detail.raw.data.description ??
                      detail.raw.data.project_description ??
                      "—",
                  )}
                </p>
                <dl className="text-sm space-y-3">
                  {[
                    [
                      txt("الموقع", "Location"),
                      [detail.city, detail.district]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      txt("الإنشاء", "Construction"),
                      detail.construction
                        ? isAr
                          ? detail.construction.label_ar
                          : detail.construction.label_en
                        : "—",
                    ],
                    [
                      txt("التقدم (%)", "Progress (%)"),
                      detail.raw.data.construction_progress,
                    ],
                    [
                      txt("التسليم المتوقع", "Expected handover"),
                      detail.raw.data.handover_date,
                    ],
                  ].map(([l, v]) => (
                    <div key={String(l)} className="flex justify-between">
                      <dt className="text-charcoal/50">{String(l)}</dt>
                      <dd>{String(v ?? "—")}</dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-2">
                  {optionsFor(
                    fieldByCandidates(pm, [
                      "preferred_amenities",
                      "facilities",
                    ]),
                    detail.raw.data.preferred_amenities ??
                      detail.raw.data.facilities,
                  ).map((o) => (
                    <span
                      className="rounded-full bg-cream px-2 py-1 text-xs"
                      key={o.value}
                    >
                      {isAr ? o.label_ar : o.label_en}
                    </span>
                  ))}
                </div>
                {detail.locationLink && (
                  <a
                    className="text-copper text-sm"
                    href={detail.locationLink}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {txt("فتح الموقع", "Open location")}
                  </a>
                )}
              </section>
              <section className="card p-5 space-y-4">
                <h3 className="font-bold">
                  {txt("ملخص المخزون", "Inventory summary")}
                </h3>
                {STATUS_OPTIONS.map((s) => (
                  <button
                    key={s.value}
                    className="flex justify-between w-full text-sm border-b border-sand/30 pb-2"
                    onClick={() => jump("units", s.value, detail.id)}
                  >
                    <span>{isAr ? s.label_ar : s.label_en}</span>
                    <strong>
                      {
                        inventoryTotals(projectUnits(detail.id))[
                          s.value as "available"
                        ]
                      }
                    </strong>
                  </button>
                ))}
                <PaymentPlansTabPane projectId={detail.id} />
              </section>
            </div>
          )}
          {projectTab === "units" && (
            <UnitsInventory
              key={detail.id}
              projectId={detail.id}
              projectName={detail.name}
              project={detail}
              isAr={isAr}
            />
          )}
          {projectTab === "files" && (
            <FilesTab record={detail.raw} isAr={isAr} />
          )}
        </section>
      )}
      {active === "material" && <ProjectMaterial isAr={isAr} />}
      {active === "units" && (
        <>
          {canCreateUnits && (
            <button
              className="rounded-lg bg-copper text-white px-3 py-2 font-bold hover:bg-chocolate disabled:opacity-40 text-sm"
              onClick={() => setNewUnit(true)}
            >
              {txt("إضافة وحدة", "Add Unit")}
            </button>
          )}
          <UnitsInventory
            key={`${projectId}:${params.get("status") ?? ""}:${params.get("unit") ?? ""}`}
            projectId={projectId || undefined}
            projectName={views.find((v) => v.id === projectId)?.name}
            isAr={isAr}
            initialStatus={params.get("status") ?? ""}
            initialUnitId={params.get("unit") ?? undefined}
          />
        </>
      )}
      {editRecord !== undefined && pm && (
        <RecordFormModal
          modelId={pm.id}
          recordId={editRecord}
          onClose={() => {
            setEditRecord(undefined);
            void refreshInventory();
          }}
        />
      )}
      {newUnit && um && (
        <RecordFormModal
          modelId={um.id}
          recordId={null}
          prefill={
            projectId
              ? { project_id: projectId, unit_status: "available" }
              : { unit_status: "available" }
          }
          onClose={() => {
            setNewUnit(false);
            void refreshInventory();
          }}
        />
      )}
    </div>
  );
}
