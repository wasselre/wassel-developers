/**
 * Words for the brochure designer (AI-24 r1): why something failed, in plain words with what to do next
 * (SPEC W4, never the worker's own text), and Arabic counting of pages.
 */
import { NOT_IN_PLAN } from "@/lib/aiPlanText";
import type { ReasonKind } from "@/lib/studioBrochures/client";
import { WriterError } from "@/lib/studioWriter/client";

export const REASON: Record<ReasonKind, { ar: string; en: string }> = {
  not_in_plan: NOT_IN_PLAN,
  stopped: { ar: "توقف العمل قبل أن يكتمل. لم يُحفظ شيء ناقص؛ ابدأه من جديد.", en: "The work stopped before it finished. Nothing half-done was kept; start it again." },
  no_brand: { ar: "أضف اسم الشركة في صفحة «الهوية» في الاستوديو، ثم ابدأ من جديد.", en: "Add the company's name on the Studio's Brand page, then start again." },
  budget: { ar: "نفدت ميزانية القراءة قبل أن تكتمل. ما قُرئ محفوظ؛ ابدأ قراءة جديدة بميزانية أكبر.", en: "The reading's budget ran out before it finished. What was read is kept; start a new reading with a larger budget." },
  no_pictures: { ar: "لا صور صالحة للمشروع (صور بلا كتابة ولا شعار). أضف صورًا للمشروع في الملفات، ثم اصنعه من جديد.", en: "The project has no usable pictures (pictures without words or a logo). Add pictures to the project in Files, then make it again." },
  too_little: { ar: "معلومات المشروع وصوره لا تكفي لثلاث صفحات. أكمل بيانات المشروع ووحداته، ثم اصنعه من جديد.", en: "The project's facts and pictures do not fill three pages. Complete the project and its units, then make it again." },
  bad_pdf: { ar: "تعذّرت قراءة صفحات هذا الملف. ارفع نسخة PDF أخرى منه.", en: "This file's pages could not be drawn. Upload another PDF copy of it." },
  too_few_read: { ar: "لم يُقرأ ما يكفي من البروشورات للمقارنة. اختر بروشورين جاهزين أو أكثر وابدأ من جديد.", en: "Too few brochures could be read to compare. Choose two or more ready brochures and start again." },
  provider: { ar: "لم تستجب خدمة الذكاء الاصطناعي بعد عدة محاولات. لم يُرسل شيء؛ حاول بعد قليل.", en: "The AI service did not answer after several tries. Nothing was sent; try again in a while." },
  other: { ar: "تعثّر العمل. لم يُرسل شيء؛ حاول مرة أخرى، وإن تكرر فأخبر مسؤول النظام.", en: "Something went wrong. Nothing was sent; try again, and if it happens again tell your system administrator." },
};

export const reasonText = (kind: ReasonKind | null | undefined, ar: boolean): string => {
  const r = REASON[kind ?? "other"] ?? REASON.other;
  return ar ? r.ar : r.en;
};

/** "صفحة واحدة", "صفحتان", "3 صفحات", "11 صفحة"; "1 page", "3 pages". */
export function pagesText(n: number, ar: boolean): string {
  if (!ar) return n === 1 ? "1 page" : `${n} pages`;
  if (n === 1) return "صفحة واحدة";
  if (n === 2) return "صفحتان";
  if (n >= 3 && n <= 10) return `${n} صفحات`;
  return `${n} صفحة`;
}

/** Arabic counting of brochures, for the read button. */
export function brochuresText(n: number, ar: boolean): string {
  if (!ar) return n === 1 ? "1 brochure" : `${n} brochures`;
  if (n === 1) return "بروشور واحد";
  if (n === 2) return "بروشوران";
  if (n >= 3 && n <= 10) return `${n} بروشورات`;
  return `${n} بروشورًا`;
}

/** Up to 7 choices are chips; more open a search (SPEC P4.1, P4.2). Case-insensitive, the chosen one first. */
export function matchProjects<T extends { id: string; project_name: string }>(all: T[], query: string, chosen: string, limit = 7): T[] {
  const q = query.trim().toLocaleLowerCase();
  const hits = q ? all.filter((p) => p.project_name.toLocaleLowerCase().includes(q)) : all;
  const first = hits.filter((p) => p.id === chosen);
  return [...first, ...hits.filter((p) => p.id !== chosen)].slice(0, limit);
}

/**
 * A read the endpoint refuses because the brochure designer is not switched on («brochures_off», 409) gives `instead`
 * and calls `onOff`, so the page says it once in its sand note rather than also as a red failure (ST-BW-7). Any
 * other failure still fails.
 */
export function unlessOff<T>(read: Promise<T>, instead: T, onOff: () => void): Promise<T> {
  return read.catch((e: unknown) => {
    if (e instanceof WriterError && e.code === "brochures_off") { onOff(); return instead; }
    throw e;
  });
}
