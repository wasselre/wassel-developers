import { describe, it, expect } from "vitest";
import type { AppModel, AppRecord } from "@/types";
import { inventoryTotals, activeOffer, activeReservation, commercialStatus, isOpenForSale, statusTone } from "./commercial";
import { resolveProjectView } from "@/lib/projects/projectView";
const record = (data: Record<string, unknown>) =>
  ({ id: "fixture", model_id: "units", data }) as AppRecord;
describe("commercial inventory", () => {
  it("counts offers as open while excluding held/sold prices from inventory value", () => {
    const result = inventoryTotals(
      ["available", "under_offer", "reserved", "sold", "blocked"].map(
        (unit_status) => record({ unit_status, total_price: 100 }),
      ),
    );
    expect(result).toMatchObject({
      total: 5,
      open: 2,
      available: 1,
      under_offer: 1,
      reserved: 1,
      sold: 1,
      blocked: 1,
      sellableValue: 200,
    });
  });
  it("separates construction, unknown states and missing prices", () => {
    expect(
      inventoryTotals([
        record({ unit_status: "under_construction", total_price: "100" }),
        record({ unit_status: "available", total_price: "" }),
        record({ unit_status: "unexpected", total_price: 100 }),
      ]),
    ).toMatchObject({
      open: 2,
      unknown: 1,
      sellableValue: 100,
      missingPrices: 1,
    });
  });
  it("shows a unit whose lease closes its sale as leased, never open", () => {
    const leased = (unit_status: string) => record({ unit_status, total_price: 100, sale_closed_by_lease: true, leased_until: "2027-03-31" });
    expect(inventoryTotals([leased("available"), leased("under_offer"), leased("reserved"), record({ unit_status: "leased", total_price: 100 })]))
      .toMatchObject({ leased: 2, reserved: 1, available: 0, under_offer: 0, open: 0, sellableValue: 0, unknown: 1 });
    expect(isOpenForSale(leased("available"))).toBe(false);
    expect(commercialStatus(leased("available"))).toBe("leased");
  });
  it("shows a unit under repair apart, not open; a lease comes first", () => {
    const repair = record({ unit_status: "available", total_price: 100, sale_paused_for_repair: true });
    expect(commercialStatus(repair)).toBe("under_repair");
    expect(isOpenForSale(repair)).toBe(false);
    expect(commercialStatus(record({ unit_status: "under_offer", sale_paused_for_repair: true, sale_closed_by_lease: true }))).toBe("leased");
    expect(commercialStatus(record({ unit_status: "blocked", sale_paused_for_repair: true }))).toBe("blocked");
    expect(inventoryTotals([repair])).toMatchObject({ under_repair: 1, open: 0, sellableValue: 0 });
    expect(commercialStatus(record({ unit_status: "requested_reservation", sale_paused_for_repair: true }))).toBe("under_repair");
    const unfit = record({ unit_status: "available", sale_paused_for_repair: true, sale_paused_unfit: true });
    expect(commercialStatus(unfit)).toBe("not_usable");
    expect(inventoryTotals([unfit])).toMatchObject({ not_usable: 1, open: 0 });
    expect(commercialStatus(record({ unit_status: "requested_reservation", sale_closed_by_lease: true }))).toBe("leased");
  });
  it("shows requested reservations separately and keeps them open until confirmation", () => {
    expect(inventoryTotals([record({unit_status:"requested_reservation",total_price:100}),record({unit_status:"reserved",total_price:200})])).toMatchObject({requested_reservation:1,reserved:1,open:1,sellableValue:100,unknown:0});
  });
  it("ignores drafts and expired offers/reservations", () => {
    const now = Date.parse("2026-10-06T00:00:00Z");
    expect(
      activeOffer(
        record({ offer_status: "draft", valid_until: "2026-10-07" }),
        now,
      ),
    ).toBe(false);
    expect(
      activeOffer(
        record({ offer_status: "sent", valid_until: "2026-10-05" }),
        now,
      ),
    ).toBe(false);
    expect(
      activeOffer(
        record({ offer_status: "accepted", valid_until: "2026-10-07" }),
        now,
      ),
    ).toBe(true);
    expect(
      activeReservation(
        record({ reservation_status: "confirmed", expires_at: "2026-10-05" }),
        now,
      ),
    ).toBe(false);
  });
  it("uses canonical master totals and preserves empty ranges instead of stale stored values", () => {
    const project = record({
      legacy_available: 99,
      legacy_price: { min: 1, max: 2 },
      inventory_counts: {
        total: 3,
        open: 0,
        reserved: 1,
        sold: 1,
        blocked: 1,
        price_range: null,
        area_range: null,
      },
    });
    const model = {
      id: "projects",
      name: "all_projects",
      schema: {
        sections: [
          {
            fields: [
              {
                name: "legacy_available",
                rollup_kind: "units_available_count",
              },
              { name: "legacy_price", rollup_kind: "price_range" },
            ],
          },
        ],
      },
    } as AppModel;
    const view = resolveProjectView({ models: [model], records: {} }, project);
    expect(view).toMatchObject({
      unitCount: 3,
      availableUnits: 0,
      reservedUnits: 1,
      soldUnits: 1,
      priceRange: null,
      areaRange: null,
    });
  });
});

describe("statusTone", () => {
  it("shows open, waiting, closed and stopped units apart, as the unit strip does", () => {
    expect(["available", "under_offer", "requested_reservation", "reserved", "under_repair", "sold", "leased", "blocked", "not_usable", undefined]
      .map((s) => statusTone(s))).toEqual(["success", "sand", "sand", "sand", "sand", "quiet", "quiet", "danger", "danger", "quiet"]);
  });
});
