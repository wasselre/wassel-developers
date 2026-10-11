import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { PLATFORM_ORDER, requiredSizes, type Placement, type RequiredSize } from "@/lib/marketingOS/planning";

export const PLATFORM_NAMES: Record<string, [string, string]> = {
  instagram: ["Instagram", "إنستغرام"], facebook: ["Facebook", "فيسبوك"], tiktok: ["TikTok", "تيك توك"],
  snapchat: ["Snapchat", "سناب شات"], youtube: ["YouTube", "يوتيوب"], linkedin: ["LinkedIn", "لينكدإن"], x: ["X", "إكس"],
};

const mediaText = (media: string[], ar: boolean) =>
  media.length === 1 && media[0] === "video" ? (ar ? "فيديو فقط" : "video only")
    : media.length === 1 && media[0] === "image" ? (ar ? "صورة فقط" : "image only")
      : media.length === 0 ? (ar ? "لا نوع مشترك" : "no shared type")
        : (ar ? "صورة أو فيديو" : "image or video");

/** "4:5 · 1440×1800 recommended · at least 1080 px wide" */
export const shapeText = (z: { aspect: string; width: number; height: number; min_width: number }, ar: boolean) =>
  ar ? `مقترح ${z.width}×${z.height} · عرض ${z.min_width} بكسل على الأقل` : `${z.width}×${z.height} recommended · at least ${z.min_width} px wide`;

/** The files a set of placements needs: one per distinct shape, with the placements it serves. */
export function RequiredFiles({ sizes, catalog, ar }: { sizes: RequiredSize[]; catalog: Placement[]; ar: boolean }) {
  if (!sizes.length) return <p className="text-xs text-charcoal/55 m-0">{ar ? "اختر منصة واحدة على الأقل؛ المقاسات تُحدد تلقائياً." : "Pick at least one placement; sizes follow automatically."}</p>;
  const name = (key: string) => { const p = catalog.find((x) => x.key === key); return p ? (ar ? p.name_ar : p.name_en) : key; };
  return (
    <div className="grid gap-1">
      <span className="text-[11px] font-bold text-charcoal/60">{ar ? `الملفات المطلوبة (${sizes.length})` : `Files required (${sizes.length})`}</span>
      {sizes.map((s) => (
        <div key={s.aspect} className="text-[11px] leading-snug rounded-md bg-sand/20 px-2 py-1">
          <b dir="ltr" className="text-chocolate">{s.aspect}</b>
          <span className="text-charcoal/50"> · {mediaText(s.media, ar)}</span>
          <span className="block text-charcoal/50">{shapeText(s, ar)}</span>
          <span className="block text-charcoal/55">{s.placements.map(name).join(ar ? "، " : ", ")}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Multi-select dropdown of platforms → placements. The sizes the selection
 * needs are listed underneath. Only the placements in `allowed` are offered
 * when given (paid content follows its campaign).
 */
export function PlacementPicker({ catalog, value, onChange, allowed, ar, compact = false }: {
  catalog: Placement[];
  value: string[];
  onChange: (next: string[]) => void;
  allowed?: string[] | null;
  ar: boolean;
  /** Narrow layout for planner cards. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const offered = catalog.filter((p) => !allowed?.length || allowed.includes(p.key));
  const platforms = PLATFORM_ORDER.filter((pl) => offered.some((p) => p.platform === pl));
  const selected = catalog.filter((p) => value.includes(p.key)).sort((a, b) => a.sort - b.sort);
  const sizes = requiredSizes(value, catalog);
  const toggle = (key: string) => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);
  const togglePlatform = (pl: string) => {
    const keys = offered.filter((p) => p.platform === pl).map((p) => p.key);
    onChange(keys.every((k) => value.includes(k)) ? value.filter((k) => !keys.includes(k)) : [...new Set([...value, ...keys])]);
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc, true); };
  }, [open]);

  return (
    <div className="grid gap-1.5" ref={root}>
      <div className="relative">
        <div onClick={() => setOpen(!open)}
          className="w-full flex items-center gap-1.5 min-h-[36px] rounded-lg border border-sand bg-white px-2 py-1 cursor-pointer hover:border-copper/50">
          <span className="flex-1 flex flex-wrap gap-1">
            {selected.length ? selected.map((p) => (
              <span key={p.key} className="inline-flex items-center gap-1 rounded-full bg-chocolate text-white text-[11px] ps-2 pe-1 py-0.5">
                {ar ? p.name_ar : p.name_en}
                <button type="button" aria-label={`${ar ? "إزالة" : "Remove"} ${ar ? p.name_ar : p.name_en}`} className="rounded-full hover:bg-white/20"
                  onClick={(e) => { e.stopPropagation(); toggle(p.key); }}><X size={11} /></button>
              </span>
            )) : <span className="text-xs text-charcoal/45">{ar ? "اختر المنصات" : "Choose platforms"}</span>}
          </span>
          <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-label={ar ? "المنصات" : "Platforms"}
            onClick={(e) => { e.stopPropagation(); setOpen(!open); }} className="shrink-0 text-charcoal/50">
            <ChevronDown size={14} className={`transition ${open ? "rotate-180" : ""}`} />
          </button>
        </div>
        {open && (
          <div id={listId} role="listbox" aria-multiselectable="true"
            className="absolute z-30 mt-1 start-0 w-full min-w-[240px] max-h-[320px] overflow-y-auto rounded-xl border border-sand bg-white shadow-lg p-1">
            {platforms.map((pl) => {
              const items = offered.filter((p) => p.platform === pl);
              const all = items.every((p) => value.includes(p.key));
              return (
                <div key={pl} className="py-0.5">
                  {items.length > 1 ? (
                    <button type="button" onClick={() => togglePlatform(pl)}
                      className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-bold text-charcoal/60 hover:text-chocolate">
                      <span>{(PLATFORM_NAMES[pl] ?? [pl, pl])[ar ? 1 : 0]}</span>
                      <span className="font-normal">{all ? (ar ? "إلغاء الكل" : "Clear all") : (ar ? "الكل" : "All")}</span>
                    </button>
                  ) : null}
                  {items.map((p) => {
                    const on = value.includes(p.key);
                    return (
                      <button key={p.key} type="button" role="option" aria-selected={on} onClick={() => toggle(p.key)}
                        className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs ${on ? "bg-sand/30" : "hover:bg-sand/15"}`}>
                        <span className={`grid place-items-center w-4 h-4 rounded border shrink-0 ${on ? "bg-chocolate border-chocolate text-white" : "border-sand"}`}>{on && <Check size={11} />}</span>
                        <span className="flex-1">{ar ? p.name_ar : p.name_en}</span>
                        <span className="text-[10px] text-charcoal/45" dir="ltr">{p.aspect}</span>
                        {p.media.length === 1 && <span className="text-[10px] text-charcoal/45">{mediaText(p.media, ar)}</span>}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className={compact ? "" : "mt-0.5"}><RequiredFiles sizes={sizes} catalog={catalog} ar={ar} /></div>
    </div>
  );
}
