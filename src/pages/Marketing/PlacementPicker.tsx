import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { MarketingFieldControl } from './StandardControls';
import { FormatPicker as SizePicker } from '@/components/ui/standard/FormatPicker';
import { isPlatformKey, PlatformMark } from '@/components/ui/standard/PlatformMark';
import { placementSizes } from './lib/sizeChoices';
import './studio/requests/requests.css';
/**
 * Platform first: choose the platforms, then the placements on each; the
 * format follows from what all of them accept (chosen only among those when
 * several fit), and the files to produce follow from the shapes and format.
 * Each placement is drawn in its own shape by the kit's size picker; `compact`
 * draws the same choices for a narrow card, such as one day of a batch.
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
const mediaText = (media: string[], ar: boolean) =>
  media.length === 1 && media[0] === "video" ? (ar ? "فيديو" : "video")
    : media.length === 1 && media[0] === "image" ? (ar ? "صورة" : "image")
      : (ar ? "صورة أو فيديو" : "image or video");

/** "4:5 · 1440×1800 recommended · at least 1080 px wide" */
export const shapeText = (z: { aspect: string; width: number; height: number; min_width: number }, ar: boolean) =>
  ar ? `مقترح ${z.width}×${z.height} · عرض ${z.min_width} بكسل على الأقل` : `${z.width}×${z.height} recommended · at least ${z.min_width} px wide`;

/** The files a post needs, a line per shape: how many, of which media, at what size and for which placements. */
export function RequiredFiles({ sizes, catalog, ar }: { sizes: RequiredSize[]; catalog: Placement[]; ar: boolean }) {
  if (!sizes.length) return <p className="rq-spec__line">{ar ? "اختر منصة وموضعاً واحداً على الأقل؛ المقاسات تُحدد تلقائياً." : "Pick a platform and at least one placement; sizes follow automatically."}</p>;
  const name = (key: string) => { const p = catalog.find((x) => x.key === key); return p ? (ar ? p.name_ar : p.name_en) : key; };
  const total = sizes.reduce((n, z) => n + (z.count ?? 1), 0);
  return (
    <div className="rq-files">
      <span className="rq-spec__label">{ar ? `الملفات المطلوبة (${total})` : `Files required (${total})`}</span>
      <ul>
        {sizes.map((s) => (
          <li key={s.aspect}>
            <strong><bdi dir="ltr">{s.aspect}</bdi> · {(s.count ?? 1) > 1 ? `${s.count} × ` : ""}{mediaText(s.media, ar)}</strong>
            <span> · {shapeText(s, ar)} · {s.placements.map(name).join(ar ? "، " : ", ")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Platforms as toggles; under them, the placements of the chosen platforms, each drawn in its shape. */
export function PlacementPicker({ catalog, value, onChange, allowed, ar, compact = false }: {
  catalog: Placement[];
  value: string[];
  onChange: (next: string[]) => void;
  /** Placements a campaign allows; null or empty allows all. */
  allowed?: string[] | null;
  ar: boolean;
  /** For a narrow card: the platforms as marks alone, each size as one short row. */
  compact?: boolean;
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

  const open = platforms.filter(on);
  const shown = open.flatMap((pl) => offered.filter((p) => p.platform === pl));
  return (
    <div className={`rq-spec${compact ? " rq-spec--compact" : ""}`}>
      <div className="rq-platforms" role="group" aria-label={ar ? "المنصات" : "Platforms"}>
        {platforms.map((pl) => {
          const marked = isPlatformKey(pl);
          return (
            <button key={pl} type="button" className="rq-platform" aria-pressed={on(pl)} aria-label={platformName(pl, ar)} title={compact ? platformName(pl, ar) : undefined} onClick={() => togglePlatform(pl)}>
              {marked && <PlatformMark platform={pl} size={24} />}
              {(!compact || !marked) && <span>{platformName(pl, ar)}</span>}
            </button>
          );
        })}
      </div>
      {shown.length > 0 && (
        <SizePicker multiple hideLabel label={ar ? "المواضع" : "Placements"} options={placementSizes(shown, ar)} value={value.filter((key) => shown.some((p) => p.key === key))}
          onChange={(next) => { const changed = shown.find((p) => value.includes(p.key) !== next.includes(p.key)); if (changed) togglePlacement(changed); }} />
      )}
      {open.filter((pl) => !offered.some((p) => p.platform === pl && value.includes(p.key))).map((pl) => (
        <p key={pl} className="rq-spec__line rq-spec__line--warn">{platformName(pl, ar)}: {ar ? "اختر موضعاً واحداً على الأقل." : "Choose at least one placement."}</p>
      ))}
    </div>
  );
}

/** The format the placements allow: set for you when only one fits, otherwise chosen among those that do. */
export function FormatPicker<T extends PostSpec>({ catalog, spec, onChange, ar }: { catalog: Placement[]; spec: T; onChange: (next: T) => void; ar: boolean }) {
  if (!spec.placements.length || !catalog.length) return null;
  const allowed = allowedFormats(spec.placements, catalog);
  const label = (f: Format) => FORMAT_LABEL[f][ar ? 1 : 0];
  if (!allowed.length) return <p className="rq-spec__line rq-spec__line--warn">{marketingCodeText("NO_COMMON_FORMAT", ar)}</p>;
  const most = maxSlides(spec.placements, catalog);
  return (
    <div className="rq-format">
      <div className="rq-format__row">
        <span className="rq-spec__label">{ar ? "الصيغة" : "Format"}</span>
        {allowed.length === 1 ? (
          <span><strong>{label(allowed[0]!)}</strong> · {ar ? "تفرضها المواضع المختارة" : "set by the chosen placements"}</span>
        ) : (
          <ChoiceButtons label={ar ? 'الصيغة' : 'Format'} value={spec.format ?? ''} options={allowed.map((format) => ({ value: format, label: label(format) }))}
            onChange={(format) => onChange(normalizeSpec({ ...spec, format: format as Format }, catalog))} />
        )}
      </div>
      {spec.format === "carousel" && most && (
        <div className="rq-format__slides">
          <MarketingFieldControl label={`${ar ? "الشرائح" : "Slides"} (2–${most})`} child={<input type="number" min={2} max={most} value={spec.slides ?? ""} aria-label={ar ? "عدد الشرائح" : "Number of slides"}
            onChange={(e) => onChange({ ...spec, slides: e.target.value ? Number(e.target.value) : undefined })} />} />
        </div>
      )}
      {!needsCaption(spec.placements, catalog) && (
        <p className="rq-spec__line">{ar ? "بدون تعليق: المواضع المختارة لا تعرض نصاً." : "No caption: the chosen placements show none."}</p>
      )}
    </div>
  );
}

/** Placements, format and the files they need, for one post. */
export function PostSpecEditor<T extends PostSpec>({ catalog, value, onChange, allowed, ar, compact = false }: {
  catalog: Placement[];
  value: T;
  onChange: (next: T) => void;
  allowed?: string[] | null;
  ar: boolean;
  compact?: boolean;
}) {
  return (
    <div className={`rq-spec${compact ? " rq-spec--compact" : ""}`}>
      <PlacementPicker compact={compact} ar={ar} catalog={catalog} allowed={allowed} value={value.placements}
        onChange={(placements) => onChange(normalizeSpec({ ...value, placements }, catalog))} />
      <FormatPicker ar={ar} catalog={catalog} spec={value} onChange={onChange} />
      <RequiredFiles ar={ar} catalog={catalog} sizes={requiredFiles(value.placements, catalog, value.format, value.slides)} />
    </div>
  );
}
