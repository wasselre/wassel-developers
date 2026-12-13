import {
  paginateTableHtml,
  rasterizeSectionsToPdf,
} from "@/lib/projects/unitsPdf";
import { COMPANY_COLOR, companyMarkToken, companyProfileNow } from "@/lib/companyProfile/client";
import { CUSTOMER_COLORS, companyDisplayName } from "@/lib/companyProfile/format";
import type { UnitView } from "@/lib/projects/unitView";
import type { ProjectView } from "@/lib/projects/projectView";
const esc = (s: unknown) =>
  String(s ?? "—").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export async function buildInventoryTablePdf(
  units: UnitView[],
  projects: Map<string, ProjectView>,
  isAr: boolean,
): Promise<Blob> {
  const headers = isAr
    ? [
        "المشروع",
        "المبنى",
        "رقم الوحدة",
        "النوع",
        "الطابق",
        "المساحة م²",
        "سعر القائمة ر.س",
        "الحالة التجارية",
      ]
    : [
        "Project",
        "Building",
        "Unit number",
        "Type",
        "Floor",
        "Area m²",
        "List price SAR",
        "Commercial status",
      ];
  const companyName = companyDisplayName(await companyProfileNow(), isAr ? "ar" : "en");
  const html = `<div dir="${isAr ? "rtl" : "ltr"}" style="width:1123px;box-sizing:border-box;padding:30px;background:#fff;font-family:Tajawal,Arial,sans-serif;color:${CUSTOMER_COLORS.text}"><header style="display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid ${COMPANY_COLOR};padding-bottom:12px">${companyMarkToken(isAr, 60)}<h1 style="font-size:22px">${isAr ? "قائمة المخزون" : "Inventory"}</h1></header><table style="width:100%;table-layout:fixed;border-collapse:collapse;margin-top:18px;font-size:14px;line-height:1.5"><thead><tr>${headers.map((h) => `<th style="padding:10px;background:${CUSTOMER_COLORS.lineSoft};text-align:inherit">${h}</th>`).join("")}</tr></thead><tbody>${units.map((u) => `<tr>${[projects.get(u.projectId ?? "")?.name, u.building, [u.listNumber.number, u.listNumber.line], u.type ? (isAr ? u.type.label_ar : u.type.label_en) : null, u.floor ? (isAr ? u.floor.label_ar : u.floor.label_en) : null, u.area, u.totalPrice?.toLocaleString("en-US"), u.status ? (isAr ? u.status.label_ar : u.status.label_en) : null].map((v) => `<td style="padding:10px;border-bottom:1px solid ${CUSTOMER_COLORS.line};overflow-wrap:anywhere">${(Array.isArray(v) ? `${esc(v[0])}${v[1] ? `<div style="font-size:11px;color:${CUSTOMER_COLORS.text}99">${esc(v[1])}</div>` : ""}` : esc(v))}</td>`).join("")}</tr>`).join("")}</tbody></table><footer style="margin-top:15px;font-size:11px">${companyName ? `${esc(companyName)} · ` : ""}<span data-pdf-page></span> · ${units.length} ${isAr ? "وحدة" : "units"}</footer></div>`;
  return rasterizeSectionsToPdf(
    await paginateTableHtml(html, "landscape"),
    "landscape",
  );
}
