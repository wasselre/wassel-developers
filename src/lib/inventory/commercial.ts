import type { AppRecord } from "@/types";
import type { OptionView } from "@/lib/projects/projectView";

export const COMMERCIAL_STATUSES = [
  "available",
  "under_offer",
  "reserved",
  "sold",
  "blocked",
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
    value: "reserved",
    label_ar: "محجوزة",
    label_en: "Reserved",
    color: "#3B82F6",
  },
  { value: "sold", label_ar: "مباعة", label_en: "Sold", color: "#8B5CF6" },
  {
    value: "blocked",
    label_ar: "موقوفة",
    label_en: "Blocked",
    color: "#6B7280",
  },
];
export function linkedId(value: unknown): string | null {
  return typeof value === "string"
    ? value
    : Array.isArray(value) && typeof value[0] === "string"
      ? value[0]
      : null;
}
export function commercialStatus(unit: AppRecord): CommercialStatus | null {
  const v = unit.data.unit_status;
  // Legacy construction status is never interpreted as a management hold.
  if (v === "under_construction") return "available";
  return COMMERCIAL_STATUSES.includes(v as CommercialStatus)
    ? (v as CommercialStatus)
    : null;
}
export function isOpenForSale(unit: AppRecord): boolean {
  return ["available", "under_offer"].includes(commercialStatus(unit) ?? "");
}
export function inventoryTotals(units: AppRecord[]) {
  const counts = {
    available: 0,
    under_offer: 0,
    reserved: 0,
    sold: 0,
    blocked: 0,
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
    open: counts.available + counts.under_offer,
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
