import type { AppRecord } from "@/types";
import type { StatusTone } from "@/components/ui/standard/Chips";
import type { OptionView } from "@/lib/projects/projectView";

export const COMMERCIAL_STATUSES = [
  "available",
  "under_offer",
  "requested_reservation",
  "reserved",
  "sold",
  "blocked",
  "leased",
  "under_repair",
  "not_usable",
] as const;
export type CommercialStatus = (typeof COMMERCIAL_STATUSES)[number];
// No colours here: a unit status chip takes its tone from statusTone() (design standard P11.1).
export const STATUS_OPTIONS: OptionView[] = [
  {
    value: "available",
    label_ar: "متاحة",
    label_en: "Available",
    color: null,
  },
  {
    value: "under_offer",
    label_ar: "تحت العرض",
    label_en: "Under Offer",
    color: null,
  },
  {
    value: "requested_reservation",
    label_ar: "طلب حجز",
    label_en: "Requested reservation",
    color: null,
  },
  {
    value: "reserved",
    label_ar: "حجز مؤكد",
    label_en: "Confirmed reservation",
    color: null,
  },
  { value: "sold", label_ar: "مباعة", label_en: "Sold", color: null },
  {
    value: "blocked",
    label_ar: "موقوفة",
    label_en: "Blocked",
    color: null,
  },
  // Read, not set: the database marks a unit whose approved or active lease closes its sale offer
  // (sale_closed_by_lease, 20261222800000_unit_parts_block_offer.sql).
  { value: "leased", label_ar: "مؤجرة", label_en: "Leased", color: null },
  // Read, not set: under repair, both offers wait (sale_paused_for_repair, 20261223100000).
  { value: "under_repair", label_ar: "تحت الصيانة", label_en: "Under repair", color: null },
  // Read, not set: not fit for use (PM readiness blocked), not necessarily being repaired (sale_paused_unfit, 20261223500000).
  { value: "not_usable", label_ar: "غير صالحة للاستخدام", label_en: "Not fit for use", color: null },
];
// The chip tone of a unit's sale status (design standard P11.1), as the unit strip shows it: open in green,
// waiting in sand, closed quiet, stopped in danger; a status it does not know stays quiet.
export function statusTone(status: string | null | undefined): StatusTone {
  switch (status) {
    case "available": return "success";
    case "sold": case "leased": return "quiet";
    case "blocked": case "not_usable": return "danger";
    case "under_offer": case "requested_reservation": case "reserved": case "under_repair": return "sand";
    default: return "quiet";
  }
}
export function linkedId(value: unknown): string | null {
  return typeof value === "string"
    ? value
    : Array.isArray(value) && typeof value[0] === "string"
      ? value[0]
      : null;
}
/**
 * The unit's sale status, read exactly as the database's app_private.unit_list_status
 * (20261223500000_unit_sale_status_everywhere.sql), which the server keeps on every unit as sale_status. Every
 * screen reads availability here, never the raw status (scripts/product/check-unit-status.mjs). It reads the
 * record itself rather than the stored key, so a status just edited on this device shows at once.
 */
export function commercialStatus(unit: AppRecord): CommercialStatus | null {
  const v = unit.data.unit_status; // unit-status-ok: the one browser reading, the same as unit_list_status
  // A legacy construction status is never read as a hold.
  if (v === "blocked" || (unit.data.management_hold === true || unit.data.management_hold === "true") && v !== "under_construction") return "blocked";
  const open = v === "available" || v === "under_construction" || v === "متاح" || v === "متاحة" || v === "under_offer";
  // A lease closes the sale offer; a repair or an unfit unit pauses it, a request not yet firm included in both.
  if ((open || v === "requested_reservation") && unit.data.sale_closed_by_lease === true) return "leased";
  if ((open || v === "requested_reservation") && unit.data.sale_paused_for_repair === true)
    return unit.data.sale_paused_unfit === true ? "not_usable" : "under_repair";
  if (open) return v === "under_offer" ? "under_offer" : "available";
  if (v === "requested_reservation") return "requested_reservation";
  if (v === "reserved" || v === "محجوز" || v === "محجوزة") return "reserved";
  if (v === "sold" || v === "مباع" || v === "مباعة") return "sold";
  return null;
}
export function isOpenForSale(unit: AppRecord): boolean {
  return ["available", "under_offer", "requested_reservation"].includes(commercialStatus(unit) ?? "");
}
export function inventoryTotals(units: AppRecord[]) {
  const counts = {
    available: 0,
    under_offer: 0,
    requested_reservation: 0,
    reserved: 0,
    sold: 0,
    blocked: 0,
    leased: 0,
    under_repair: 0,
    not_usable: 0,
    unknown: 0,
  };
  let value = 0;
  let missingPrices = 0;
  for (const unit of units) {
    const status = commercialStatus(unit);
    counts[status ?? "unknown"]++;
    if (isOpenForSale(unit)) {
      const price = Number(unit.data.total_price);
      if (unit.data.total_price != null && Number.isFinite(price) && price > 0)
        value += price;
      else missingPrices++;
    }
  }
  return {
    ...counts,
    total: units.length,
    open: counts.available + counts.under_offer + counts.requested_reservation,
    sellableValue: value,
    missingPrices,
  };
}
export function activeOffer(record: AppRecord, now = Date.now()): boolean {
  return (
    ["sent", "accepted", "signed"].includes(String(record.data.offer_status)) &&
    Date.parse(String(record.data.valid_until)) > now
  );
}
export function activeReservation(
  record: AppRecord,
  now = Date.now(),
): boolean {
  return (
    record.data.reservation_status === "confirmed" &&
    Date.parse(String(record.data.expires_at)) > now
  );
}
