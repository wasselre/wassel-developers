/** The design profile's settings as choices a person makes: eight groups, in the order they are drawn. */
import { PICTURE_LIGHTS, PICTURE_SUBJECTS } from "@/lib/studioDesigner/core";

export type L = { ar: string; en: string };
export type Opt = L & { v: string };
export type FieldDef =
  | (L & { kind: "choice"; path: string; options: Opt[]; hint?: L })
  | (L & { kind: "multi"; path: string; options: Opt[]; hint?: L })
  | (L & { kind: "bool"; path: string; hint?: L })
  | (L & { kind: "pct"; path: string; min: number; max: number; hint?: L })
  | (L & { kind: "px"; path: string; min: number; max: number; hint?: L })
  | (L & { kind: "zone"; path: string; hint?: L });

const COLORS: Opt[] = [
  { v: "light", ar: "فاتح", en: "Light" }, { v: "white", ar: "أبيض", en: "White" }, { v: "soft", ar: "فاتح ثانٍ", en: "Soft" },
  { v: "dark", ar: "داكن", en: "Dark" }, { v: "shade", ar: "شبه أسود", en: "Near black" },
];
const FACT_OPTS: Opt[] = [
  { v: "area", ar: "المساحة", en: "Area" }, { v: "bedrooms", ar: "الغرف", en: "Bedrooms" }, { v: "bathrooms", ar: "دورات المياه", en: "Bathrooms" },
  { v: "price", ar: "السعر", en: "Price" }, { v: "location", ar: "الموقع", en: "Location" }, { v: "handover", ar: "التسليم", en: "Handover" },
  { v: "units", ar: "الوحدات المتاحة", en: "Units left" }, { v: "payment", ar: "خطة الدفع", en: "Payment plan" }, { v: "feature", ar: "المزايا", en: "Features" },
  { v: "distance", ar: "المسافات", en: "Distances" },
];
const SUBJECT_L: Record<string, L> = {
  exterior: { ar: "المبنى من الخارج", en: "Exterior" }, facade: { ar: "واجهة قريبة", en: "Facade" }, aerial: { ar: "من الأعلى", en: "Aerial" },
  interior: { ar: "من الداخل", en: "Interior" }, courtyard: { ar: "فناء", en: "Courtyard" }, amenity: { ar: "مرافق", en: "Amenity" }, night: { ar: "ليلية", en: "Night" },
};
const LIGHT_L: Record<string, L> = { day: { ar: "نهار", en: "Day" }, golden: { ar: "ساعة ذهبية", en: "Golden hour" }, dusk: { ar: "غروب", en: "Dusk" }, night: { ar: "ليل", en: "Night" } };

/** `paid` marks the group whose choice can lead to a paid picture edit. */
export const GROUPS: (L & { note: L; paid?: true; fields: FieldDef[] })[] = [
  {
    ar: "الكلام", en: "The words", note: { ar: "أين تقع كتلة الكلام وكيف تبدو. الألوان أدوار تملؤها ألوان الشركة من صفحة الهوية.", en: "Where the block of words sits and how it looks. Colours are roles the company's own colours in Brand fill." },
    fields: [
      { kind: "choice", path: "words.anchor", ar: "المكان", en: "Place", options: [{ v: "top", ar: "في السماء فوق المبنى", en: "In the sky above the building" }, { v: "bottom", ar: "أسفل التصميم", en: "Low on the design" }] },
      { kind: "pct", path: "words.at", ar: "يبدأ من (المنشور)", en: "Starts at (feed)", min: 0.04, max: 0.45, hint: { ar: "نسبة من ارتفاع التصميم", en: "share of the height" } },
      { kind: "pct", path: "words.at_tall", ar: "يبدأ من (العمودي)", en: "Starts at (vertical)", min: 0.08, max: 0.45 },
      { kind: "choice", path: "words.align", ar: "المحاذاة", en: "Alignment", options: [{ v: "right", ar: "يمين", en: "Right" }, { v: "center", ar: "وسط", en: "Centre" }, { v: "left", ar: "يسار", en: "Left" }] },
      { kind: "pct", path: "words.width", ar: "العرض", en: "Width", min: 0.4, max: 0.9 },
      { kind: "choice", path: "words.color", ar: "لون الكلام", en: "Word colour", options: COLORS },
      { kind: "choice", path: "words.secondary", ar: "لون الأسطر الصغيرة", en: "Small lines colour", options: COLORS },
      { kind: "bool", path: "words.panel", ar: "لوح خلف الكلام", en: "A panel behind the words" },
    ],
  },
  {
    ar: "العنوان", en: "The headline", note: { ar: "جملة بيعية كبيرة، أو اسم المشروع كبيرًا وتحته سطر قصير.", en: "A big selling line, or the project's name big with a short line under it." },
    fields: [
      { kind: "choice", path: "headline.mode", ar: "العنوان", en: "Headline", options: [
        { v: "selling_line", ar: "جملة بيعية كبيرة", en: "A big selling line" }, { v: "project_name", ar: "اسم المشروع كبيرًا وجملة صغيرة تحته", en: "The project's name big, a small line under it" }] },
      { kind: "choice", path: "headline.font", ar: "الخط", en: "Font", options: [{ v: "Amiri", ar: "أميري (مزخرف)", en: "Amiri (calligraphic)" }, { v: "Tajawal", ar: "تجوال (بسيط)", en: "Tajawal (plain)" }] },
      { kind: "px", path: "headline.size", ar: "الحجم", en: "Size", min: 48, max: 130 },
      { kind: "px", path: "headline.max_words", ar: "أقصى كلمات الجملة", en: "Most words in the line", min: 2, max: 10 },
    ],
  },
  {
    ar: "الأسطر والسعر", en: "Lines and price", note: { ar: "أي أسطر تظهر، وأين السعر.", en: "Which lines appear, and where the price goes." },
    fields: [
      { kind: "bool", path: "lines.project", ar: "اسم المشروع (فوق الجملة)", en: "Project name (above the line)" },
      { kind: "bool", path: "lines.status", ar: "الحالة (جاهز / على الخارطة)", en: "Status (ready / off-plan)" },
      { kind: "bool", path: "lines.location", ar: "الموقع", en: "Location" },
      { kind: "bool", path: "lines.sub", ar: "سطر داعم", en: "Supporting line" },
      { kind: "bool", path: "lines.benefits", ar: "سطر مزايا في الأسفل", en: "Benefits line at the bottom" },
      { kind: "choice", path: "price.place", ar: "السعر", en: "Price", options: [
        { v: "with_words", ar: "مع الكلام في السماء", en: "With the words, in the sky" }, { v: "bottom", ar: "أسفل التصميم", en: "At the bottom" }, { v: "hidden", ar: "بلا سعر", en: "No price" }] },
      { kind: "px", path: "price.size", ar: "حجم السعر", en: "Price size", min: 36, max: 80 },
    ],
  },
  {
    ar: "التفاصيل", en: "Details", note: { ar: "المساحة والغرف والمزايا، من المعلومات الموثقة فقط.", en: "Area, rooms, features: from verified facts only." },
    fields: [
      { kind: "choice", path: "details.style", ar: "كيف تُرسم", en: "How they are drawn", options: [
        { v: "none", ar: "جمل بلا أيقونات", en: "Sentences, no icons" }, { v: "row", ar: "صف أيقونات", en: "Icon row" }, { v: "grid", ar: "شبكة أيقونات", en: "Icon grid" },
        { v: "card", ar: "بطاقة", en: "Card" }, { v: "band", ar: "شريط", en: "Band" }, { v: "big", ar: "أرقام كبيرة", en: "Big numbers" }, { v: "pills", ar: "كبسولات", en: "Pills" }] },
      { kind: "multi", path: "details.pick", ar: "أيها، بالترتيب", en: "Which, in order", options: FACT_OPTS },
      { kind: "px", path: "details.max", ar: "أقصى عدد", en: "At most", min: 1, max: 8 },
      { kind: "bool", path: "details.features_slide", ar: "شريحة مزايا في آخر الكاروسيل", en: "A features slide closing carousels" },
    ],
  },
  {
    ar: "الشعار والزخرفة", en: "Logo and decoration", note: { ar: "الشعار دائمًا شعار الشركة من صفحة الهوية.", en: "The logo is always the company's own, from Brand." },
    fields: [
      { kind: "choice", path: "logo.place", ar: "مكان الشعار", en: "Logo place", options: [
        { v: "top-right", ar: "أعلى اليمين", en: "Top right" }, { v: "top-center", ar: "أعلى الوسط", en: "Top centre" }, { v: "top-left", ar: "أعلى اليسار", en: "Top left" },
        { v: "bottom-left", ar: "أسفل اليسار", en: "Bottom left" }, { v: "bottom-right", ar: "أسفل اليمين", en: "Bottom right" }] },
      { kind: "pct", path: "logo.width", ar: "حجم الشعار", en: "Logo size", min: 0.12, max: 0.3 },
      { kind: "choice", path: "decoration.divider", ar: "فاصل تحت العنوان", en: "Divider under the headline", options: [{ v: "none", ar: "بلا", en: "None" }, { v: "rule", ar: "خط قصير بلون مميز", en: "A short accent line" }] },
      { kind: "bool", path: "decoration.frame", ar: "إطار رفيع", en: "A fine frame" },
      { kind: "bool", path: "footer.cta", ar: "دعوة للتواصل في الأسفل", en: "Call to action at the bottom" },
      { kind: "bool", path: "footer.domain", ar: "عنوان موقع الشركة", en: "The company's website address" },
      { kind: "bool", path: "footer.tall_edge", ar: "العمودي: الشعار والدعوة عند الحافة", en: "Vertical: logo and call at the edge", hint: { ar: "للمنشورات العادية لا الإعلانات", en: "for organic posts, not ads" } },
    ],
  },
  {
    ar: "التظليل", en: "Shading", note: { ar: "تظليل فوق الصورة ليُقرأ الكلام.", en: "Shading over the picture so the words read." },
    fields: [
      { kind: "choice", path: "shading.tone", ar: "اللون", en: "Tone", options: [
        { v: "shade", ar: "داكن", en: "Dark" }, { v: "night", ar: "أزرق ليلي", en: "Night blue" }, { v: "dark", ar: "لون الشركة الداكن", en: "The company's dark" }, { v: "light", ar: "ستار فاتح", en: "A light veil" }] },
      { kind: "pct", path: "shading.top", ar: "قوته في الأعلى", en: "Strength at the top", min: 0, max: 0.95 },
      { kind: "pct", path: "shading.top_reach", ar: "إلى أين ينزل", en: "How far down", min: 0.2, max: 0.9 },
      { kind: "pct", path: "shading.bottom", ar: "قوته في الأسفل", en: "Strength at the bottom", min: 0, max: 0.98 },
      { kind: "pct", path: "shading.bottom_reach", ar: "إلى أين يصعد", en: "How far up", min: 0.15, max: 0.8 },
    ],
  },
  {
    ar: "الصورة", en: "The picture", note: { ar: "أي صور المشروع يختار، وأين يضع المبنى.", en: "Which of the project's pictures it picks, and where it puts the building." },
    fields: [
      { kind: "multi", path: "picture.subjects", ar: "نوع الصورة", en: "Picture kind", options: PICTURE_SUBJECTS.map((v) => ({ v, ...SUBJECT_L[v]! })) },
      { kind: "multi", path: "picture.light", ar: "الإضاءة", en: "Light", options: PICTURE_LIGHTS.map((v) => ({ v, ...LIGHT_L[v]! })) },
      { kind: "bool", path: "picture.bright", ar: "صورة نهارية مشرقة فقط", en: "Bright daylight pictures only" },
      { kind: "zone", path: "picture.zone_feed", ar: "مكان المبنى (المنشور)", en: "Building place (feed)", hint: { ar: "أعلى المبنى وقاعدته", en: "its top and base" } },
      { kind: "zone", path: "picture.zone_tall", ar: "مكان المبنى (العمودي)", en: "Building place (vertical)" },
    ],
  },
  {
    ar: "الكلام على المبنى", en: "Words on the building", paid: true, note: { ar: "ما يحدث إذا وقع الكلام على المبنى. إضافة السماء تعديل مدفوع للصورة، يعمل فقط حين يفعّله مسؤول الذكاء الاصطناعي.", en: "What happens when words land on the building. More sky is a paid picture edit that runs only when an AI manager switches it on." },
    fields: [
      { kind: "choice", path: "fixes.words_off_building", ar: "إذا وقع", en: "When they do", options: [
        { v: "stop", ar: "يتوقف التصميم لشخص", en: "The design stops for a person" }, { v: "warn", ar: "تنبيه فقط", en: "A warning only" }] },
      { kind: "bool", path: "fixes.more_sky", ar: "أصلحه بإضافة سماء", en: "Fix it with more sky" },
      { kind: "pct", path: "fixes.min_building", ar: "أصغر حجم للمبنى", en: "Smallest building size", min: 0.5, max: 0.95 },
    ],
  },
];

export function getAt(o: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((a, k) => (a && typeof a === "object" ? (a as Record<string, unknown>)[k] : undefined), o);
}
export function setAt<T>(o: T, path: string, v: unknown): T {
  const [head, ...rest] = path.split(".");
  const cur = (o as Record<string, unknown>)[head!];
  return { ...o, [head!]: rest.length ? setAt(cur ?? {}, rest.join("."), v) : v } as T;
}
