import { PLATFORM_ORDER, requiredSizes, type Placement } from "@/lib/marketingOS/planning";

const PLATFORM_NAMES: Record<string, [string, string]> = {
  instagram: ["Instagram", "إنستغرام"], facebook: ["Facebook", "فيسبوك"], tiktok: ["TikTok", "تيك توك"],
  snapchat: ["Snapchat", "سناب شات"], youtube: ["YouTube", "يوتيوب"], linkedin: ["LinkedIn", "لينكدإن"], x: ["X", "إكس"],
};

/**
 * Platforms → placements, with the sizes they require. Only the placements in
 * `allowed` are offered when given (paid content follows its campaign).
 */
export function PlacementPicker({ catalog, value, onChange, allowed, ar, compact = false }: {
  catalog: Placement[];
  value: string[];
  onChange: (next: string[]) => void;
  allowed?: string[] | null;
  ar: boolean;
  compact?: boolean;
}) {
  const offered = catalog.filter((p) => !allowed?.length || allowed.includes(p.key));
  const platforms = PLATFORM_ORDER.filter((pl) => offered.some((p) => p.platform === pl));
  const sizes = requiredSizes(value, catalog);
  const toggle = (key: string) => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);
  return (
    <div className="grid gap-2">
      <div className={compact ? "flex flex-wrap gap-1.5" : "grid gap-2"}>
        {platforms.map((pl) => (
          <div key={pl} className={compact ? "contents" : "flex flex-wrap items-center gap-1.5"}>
            {!compact && <span className="text-xs font-bold text-charcoal/60 w-20 shrink-0">{(PLATFORM_NAMES[pl] ?? [pl, pl])[ar ? 1 : 0]}</span>}
            {offered.filter((p) => p.platform === pl).map((p) => {
              const on = value.includes(p.key);
              return (
                <button key={p.key} type="button" aria-pressed={on} onClick={() => toggle(p.key)}
                  title={`${p.width}×${p.height} · ${p.aspect}`}
                  className={`px-2.5 py-1 rounded-full border text-xs transition ${on ? "bg-chocolate text-white border-chocolate" : "bg-white text-charcoal/70 border-sand hover:border-copper/50"}`}>
                  {ar ? p.name_ar : p.name_en}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {!compact && (
        <p className="text-xs text-charcoal/55">
          {sizes.length
            ? <>{ar ? "الملفات المطلوبة: " : "Files required: "}{sizes.map((s) => <b key={`${s.width}x${s.height}`} className="me-2">{s.width}×{s.height} <span className="font-normal text-charcoal/40">({s.aspect})</span></b>)}</>
            : (ar ? "اختر مكاناً واحداً على الأقل؛ المقاسات تُحدد تلقائياً." : "Pick at least one placement; sizes follow automatically.")}
        </p>
      )}
    </div>
  );
}
