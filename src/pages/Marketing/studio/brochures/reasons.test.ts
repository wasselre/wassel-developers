// AI-24 r1: the brochure page's words. Arabic counting, translated failures (never the worker's text),
// and the project search beyond seven projects.
import { describe, expect, it, vi } from "vitest";
import { WriterError } from "@/lib/studioWriter/client";
import { REASON, brochuresText, matchProjects, pagesText, reasonText, unlessOff } from "./reasons";

describe("brochure words", () => {
  it("counts pages and brochures in Arabic", () => {
    expect([1, 2, 3, 10, 11].map((n) => pagesText(n, true))).toEqual(["صفحة واحدة", "صفحتان", "3 صفحات", "10 صفحات", "11 صفحة"]);
    expect([1, 4].map((n) => pagesText(n, false))).toEqual(["1 page", "4 pages"]);
    expect([1, 2, 3].map((n) => brochuresText(n, true))).toEqual(["بروشور واحد", "بروشوران", "3 بروشورات"]);
  });

  it("every reason kind has words in both languages, and an unknown kind falls back", () => {
    for (const r of Object.values(REASON)) { expect(r.ar).toBeTruthy(); expect(r.en).toBeTruthy(); }
    expect(reasonText(null, false)).toBe(REASON.other.en);
    expect(reasonText("no_pictures", true)).toContain("صور");
  });

  it("finds projects case-insensitively, the chosen one first, at most seven", () => {
    const all = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, project_name: i % 2 ? `North Tower ${i}` : `South ${i}` }));
    expect(matchProjects(all, "north", "", 7).every((p) => p.project_name.startsWith("North"))).toBe(true);
    expect(matchProjects(all, "NORTH", "p3", 7)[0]!.id).toBe("p3");
    expect(matchProjects(all, "", "", 7)).toHaveLength(7);
  });
});

describe("unlessOff (ST-BW-7)", () => {
  it("turns «brochures_off» into the quiet value and reports it once", async () => {
    const onOff = vi.fn();
    const off = new WriterError("The brochure designer is not switched on for this company yet.", "مصمم البروشورات غير مفعّل لهذه الشركة بعد.", "brochures_off");
    await expect(unlessOff(Promise.reject(off), { brochures: [] }, onOff)).resolves.toEqual({ brochures: [] });
    expect(onOff).toHaveBeenCalledTimes(1);
  });

  it("keeps every other failure", async () => {
    const onOff = vi.fn();
    await expect(unlessOff(Promise.reject(new WriterError("x", null, "not_ready")), null, onOff)).rejects.toThrow("x");
    await expect(unlessOff(Promise.reject(new Error("network")), null, onOff)).rejects.toThrow("network");
    expect(onOff).not.toHaveBeenCalled();
  });
});
