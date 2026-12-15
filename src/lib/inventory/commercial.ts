import type { AppRecord } from "@/types";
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
export const STATUS_OPTIONS: OptionView[] = [
  {
    value: "available",
    label_ar: "متاحة",
    label_en: "Available",
    color: "#10B981",
  },
  {
    value: "under_offer",
    label_ar: "تحت العرض",
    label_en: "Under Offer",
    color: "#F59E0B",
  },
  {
    value: "requested_reservation",
    label_ar: "طلب حجز",
    label_en: "Requested reservation",
    color: "#F59E0B",
  },
  {
    value: "reserved",
    label_ar: "حجز مؤكد",
    label_en: "Confirmed reservation",
    color: "#3B82F6",
  },
  { value: "sold", label_ar: "مباعة", label_en: "Sold", color: "#8B5CF6" },
  {
    value: "blocked",
    label_ar: "موقوفة",
    label_en: "Blocked",
    color: "#6B7280",
  },
  // Read, not set: the database marks a unit whose approved or active lease closes its sale offer
  // (sale_closed_by_lease, 20261222800000_unit_parts_block_offer.sql).
  { value: "leased", label_ar: "مؤجرة", label_en: "Leased", color: null },
  // Read, not set: under repair, both offers wait (sale_paused_for_repair, 20261223100000).
  { value: "under_repair", label_ar: "تحت الصيانة", label_en: "Under repair", color: null },
  // Read, not set: not fit for use (PM readiness blocked), not necessarily being repaired (sale_paused_unfit, 20261223500000).
  { value: "not_usable", label_ar: "غير صالحة للاستخدام", label_en: "Not fit for use", color: null },
];
export function linkedId(value: unknown): string | null {
  return typeof value === "string"
    ? value
    : Array.isArray(value) && typeof value[0] === "string"
      ? value[0]
      : null;
}
const LIST_STATUS = new Set<string>(COMMERCIAL_STATUSES);
/**
 * The unit's sale status, as the database reads it (app_private.unit_list_status, kept on every unit record as
 * sale_status: 20261223500000_unit_sale_status_everywhere.sql). Every screen reads availability here, never the
 * raw status (scripts/product/check-unit-status.mjs). A record without the key yet is read the same way.
 */
export function commercialStatus(unit: AppRecord): CommercialStatus | null {
  const stored = unit.data.sale_status;
  if (typeof stored === "string") return LIST_STATUS.has(stored) ? (stored as CommercialStatus) : null;
  const v = unit.data.unit_status; // unit-status-ok: the same reading as unit_list_status, for a record without sale_status
  // A legacy construction status is never read as a hold.
  if (v === "blocked" || (unit.data.management_hold === true || unit.data.management_hold === "true") && v !== "under_construction") return "blocked";
  const open = v === "available" || v === "under_construction" || v === "متاح" || v === "متاحة" || v === "under_offer";
  // A lease closes the sale offer; a repair or an unfit unit pauses it, a request not yet firm included.
  if (open && unit.data.sale_closed_by_lease === true) return "leased";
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
