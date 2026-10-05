import {
  paginateTableHtml,
  rasterizeSectionsToPdf,
} from "@/lib/projects/unitsPdf";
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
        "الوحدة",
        "النوع",
        "الطابق",
        "المساحة م²",
        "سعر القائمة ر.س",
        "الحالة التجارية",
      ]
    : [
        "Project",
        "Building",
        "Unit",
        "Type",
        "Floor",
        "Area m²",
        "List price SAR",
        "Commercial status",
      ];
  const html = `<div dir="${isAr ? "rtl" : "ltr"}" style="width:1123px;box-sizing:border-box;padding:30px;background:#fff;font-family:'Alkhoyool Arabic',Arial,sans-serif;color:#3a2d57"><header style="display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #c2a285;padding-bottom:12px"><img src="/assets/alkhoyool-logo.png" style="height:60px"/><h1 style="font-size:22px">${isAr ? "قائمة المخزون" : "Inventory"}</h1></header><table style="width:100%;table-layout:fixed;border-collapse:collapse;margin-top:18px;font-size:14px;line-height:1.5"><thead><tr>${headers.map((h) => `<th style="padding:10px;background:#e3ccb8;text-align:inherit">${h}</th>`).join("")}</tr></thead><tbody>${units.map((u) => `<tr>${[projects.get(u.projectId ?? "")?.name, u.building, u.unitNumber ?? u.code, u.type ? (isAr ? u.type.label_ar : u.type.label_en) : null, u.floor ? (isAr ? u.floor.label_ar : u.floor.label_en) : null, u.area, u.totalPrice?.toLocaleString("en-US"), u.status ? (isAr ? u.status.label_ar : u.status.label_en) : null].map((v) => `<td style="padding:10px;border-bottom:1px solid #e3ccb8;overflow-wrap:anywhere">${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table><footer style="margin-top:15px;font-size:11px">Alkhoyool · <span data-pdf-page></span> · ${units.length} ${isAr ? "وحدة" : "units"}</footer></div>`;
  return rasterizeSectionsToPdf(
    await paginateTableHtml(html, "landscape"),
    "landscape",
  );
}
