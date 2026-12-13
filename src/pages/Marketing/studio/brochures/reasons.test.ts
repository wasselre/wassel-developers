// AI-24 r1: the brochure page's words. Arabic counting and translated failures (never the worker's text).
import { describe, expect, it, vi } from "vitest";
import { WriterError } from "@/lib/studioWriter/client";
import { REASON, brochuresText, pagesText, reasonText, unlessOff } from "./reasons";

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
