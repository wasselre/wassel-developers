/**
 * Platform first: choose the platforms, then the placements on each; the
 * format follows from what all of them accept (chosen only among those when
 * several fit), and the files to produce follow from the shapes and format.
 */
import { useState } from "react";
import { PLATFORM_ORDER, type Placement, type RequiredSize } from "@/lib/marketingOS/planning";
import {
  allowedFormats, FORMAT_LABEL, maxSlides, needsCaption, normalizeSpec, requiredFiles,
  type Format, type PostSpec,
} from "@/lib/marketingOS/formats";
import { marketingCodeText } from "@/lib/marketingOS/errors";

export const PLATFORM_NAMES: Record<string, [string, string]> = {
  instagram: ["Instagram", "إنستغرام"], facebook: ["Facebook", "فيسبوك"], tiktok: ["TikTok", "تيك توك"],
  snapchat: ["Snapchat", "سناب شات"], youtube: ["YouTube", "يوتيوب"], linkedin: ["LinkedIn", "لينكدإن"], x: ["X", "إكس"],
};
const platformName = (pl: string, ar: boolean) => (PLATFORM_NAMES[pl] ?? [pl, pl])[ar ? 1 : 0];
/** "Instagram story" under the Instagram heading reads "Story". */
const shortName = (p: Placement, ar: boolean) => {
  const full = ar ? p.name_ar : p.name_en;
  const short = full.replace(platformName(p.platform, ar), "").trim();
  return short ? short.charAt(0).toUpperCase() + short.slice(1) : full;
};
const mediaText = (media: string[], ar: boolean) =>
  media.length === 1 && media[0] === "video" ? (ar ? "فيديو" : "video")
    : media.length === 1 && media[0] === "image" ? (ar ? "صورة" : "image")
      : (ar ? "صورة أو فيديو" : "image or video");

/** "4:5 · 1440×1800 recommended · at least 1080 px wide" */
export const shapeText = (z: { aspect: string; width: number; height: number; min_width: number }, ar: boolean) =>
  ar ? `مقترح ${z.width}×${z.height} · عرض ${z.min_width} بكسل على الأقل` : `${z.width}×${z.height} recommended · at least ${z.min_width} px wide`;

/** The files a post needs: per shape, how many and of which media, with the placements it serves. */
export function RequiredFiles({ sizes, catalog, ar }: { sizes: RequiredSize[]; catalog: Placement[]; ar: boolean }) {
  if (!sizes.length) return <p className="text-xs text-charcoal/55 m-0">{ar ? "اختر منصة وموضعاً واحداً على الأقل؛ المقاسات تُحدد تلقائياً." : "Pick a platform and at least one placement; sizes follow automatically."}</p>;
  const name = (key: string) => { const p = catalog.find((x) => x.key === key); return p ? (ar ? p.name_ar : p.name_en) : key; };
  const total = sizes.reduce((n, z) => n + (z.count ?? 1), 0);
  return (
    <div className="grid gap-1">
      <span className="text-[11px] font-bold text-charcoal/60">{ar ? `الملفات المطلوبة (${total})` : `Files required (${total})`}</span>
      {sizes.map((s) => (
        <div key={s.aspect} className="text-[11px] leading-snug rounded-md bg-sand/20 px-2 py-1">
          <b dir="ltr" className="text-chocolate">{s.aspect}</b>
          <span className="text-charcoal/50"> · {(s.count ?? 1) > 1 ? `${s.count} × ` : ""}{mediaText(s.media, ar)}</span>
          <span className="block text-charcoal/50">{shapeText(s, ar)}</span>
          <span className="block text-charcoal/55">{s.placements.map(name).join(ar ? "، " : ", ")}</span>
        </div>
      ))}
    </div>
  );
}

/** Platforms as toggles; under each chosen platform, its placements. */
export function PlacementPicker({ catalog, value, onChange, allowed, ar }: {
  catalog: Placement[];
  value: string[];
  onChange: (next: string[]) => void;
  /** Placements a campaign allows; null or empty allows all. */
  allowed?: string[] | null;
  ar: boolean;
}) {
  // Platforms switched on before any of their placements is picked.
  const [opened, setOpened] = useState<string[]>([]);
  const offered = catalog.filter((p) => !allowed?.length || allowed.includes(p.key));
  const platforms = PLATFORM_ORDER.filter((pl) => offered.some((p) => p.platform === pl));
  const on = (pl: string) => opened.includes(pl) || offered.some((p) => p.platform === pl && value.includes(p.key));
  const togglePlatform = (pl: string) => {
    const keys = offered.filter((p) => p.platform === pl).map((p) => p.key);
    if (on(pl)) {
      setOpened((o) => o.filter((x) => x !== pl));
      onChange(value.filter((k) => !keys.includes(k)));
    } else if (keys.length === 1) {
      onChange([...value, keys[0]!]);
    } else {
      setOpened((o) => [...o, pl]);
    }
  };
  const togglePlacement = (p: Placement) => {
    if (!value.includes(p.key)) return onChange([...value, p.key]);
    // Unticking a platform's last placement keeps the platform open to pick another.
    if (!offered.some((x) => x.platform === p.platform && x.key !== p.key && value.includes(x.key))) {
      setOpened((o) => (o.includes(p.platform) ? o : [...o, p.platform]));
    }
    onChange(value.filter((k) => k !== p.key));
  };

  return (
    <div className="grid gap-1.5">
      <div role="group" aria-label={ar ? "المنصات" : "Platforms"} className="flex flex-wrap gap-1">
        {platforms.map((pl) => (
          <button key={pl} type="button" aria-pressed={on(pl)} onClick={() => togglePlatform(pl)}
            className={`rounded-full border px-2.5 py-0.5 text-[11px] ${on(pl) ? "bg-chocolate border-chocolate text-white" : "border-sand bg-white text-charcoal/70 hover:border-copper/50"}`}>
            {platformName(pl, ar)}
          </button>
        ))}
      </div>
      {platforms.filter(on).map((pl) => {
        const items = offered.filter((p) => p.platform === pl);
        const none = !items.some((p) => value.includes(p.key));
        return (
          <div key={pl} role="group" aria-label={platformName(pl, ar)} className="rounded-lg border border-sand/70 bg-white px-2 py-1.5">
            <span className="text-[11px] font-bold text-charcoal/60">{platformName(pl, ar)}</span>
            <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
              {items.map((p) => (
                <label key={p.key} className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                  <input type="checkbox" checked={value.includes(p.key)} onChange={() => togglePlacement(p)} />
                  {shortName(p, ar)}
                  <span className="text-[10px] text-charcoal/40" dir="ltr">{p.aspect}</span>
                </label>
              ))}
            </div>
            {none && <span className="block text-[11px] text-amber-700 mt-1">{ar ? "اختر موضعاً واحداً على الأقل." : "Choose at least one placement."}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** The format the placements allow: set for you when only one fits, otherwise chosen among those that do. */
export function FormatPicker<T extends PostSpec>({ catalog, spec, onChange, ar }: { catalog: Placement[]; spec: T; onChange: (next: T) => void; ar: boolean }) {
  if (!spec.placements.length || !catalog.length) return null;
  const allowed = allowedFormats(spec.placements, catalog);
  const label = (f: Format) => FORMAT_LABEL[f][ar ? 1 : 0];
  if (!allowed.length) return <p className="text-[11px] text-amber-700 m-0">{marketingCodeText("NO_COMMON_FORMAT", ar)}</p>;
  const most = maxSlides(spec.placements, catalog);
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold text-charcoal/60">{ar ? "الصيغة" : "Format"}</span>
        {allowed.length === 1 ? (
          <span className="text-[11px]">
            <b className="text-chocolate">{label(allowed[0]!)}</b>
            <span className="text-charcoal/50"> · {ar ? "تفرضها المواضع المختارة" : "set by the chosen placements"}</span>
          </span>
        ) : (
          <span role="radiogroup" aria-label={ar ? "الصيغة" : "Format"} className="inline-flex rounded-full border border-sand overflow-hidden">
            {allowed.map((f) => (
              <button key={f} type="button" role="radio" aria-checked={spec.format === f}
                onClick={() => onChange(normalizeSpec({ ...spec, format: f }, catalog))}
                className={`px-2.5 py-0.5 text-[11px] ${spec.format === f ? "bg-chocolate text-white" : "bg-white text-charcoal/70"}`}>
                {label(f)}
              </button>
            ))}
          </span>
        )}
        {spec.format === "carousel" && most && (
          <label className="inline-flex items-center gap-1 text-[11px]">
            {ar ? "الشرائح" : "Slides"}
            <input type="number" min={2} max={most} value={spec.slides ?? ""} aria-label={ar ? "عدد الشرائح" : "Number of slides"}
              onChange={(e) => onChange({ ...spec, slides: e.target.value ? Number(e.target.value) : undefined })}
              className="w-14 border border-sand rounded px-1 py-0.5" />
            <span className="text-charcoal/45" dir="ltr">2–{most}</span>
          </label>
        )}
      </div>
      {!needsCaption(spec.placements, catalog) && (
        <span className="text-[11px] text-charcoal/50">{ar ? "بدون تعليق: المواضع المختارة لا تعرض نصاً." : "No caption: the chosen placements show none."}</span>
      )}
    </div>
  );
}

/** Placements, format and the files they need, for one post. */
export function PostSpecEditor<T extends PostSpec>({ catalog, value, onChange, allowed, ar }: {
  catalog: Placement[];
  value: T;
  onChange: (next: T) => void;
  allowed?: string[] | null;
  ar: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      <PlacementPicker ar={ar} catalog={catalog} allowed={allowed} value={value.placements}
        onChange={(placements) => onChange(normalizeSpec({ ...value, placements }, catalog))} />
      <FormatPicker ar={ar} catalog={catalog} spec={value} onChange={onChange} />
      <RequiredFiles ar={ar} catalog={catalog} sizes={requiredFiles(value.placements, catalog, value.format, value.slides)} />
    </div>
  );
}
