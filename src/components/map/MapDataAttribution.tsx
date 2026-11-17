/**
 * Credit for the outlines drawn over a map. Part of the reference geography comes from
 * OpenStreetMap (ODbL 1.0), which requires «© OpenStreetMap contributors» wherever its data is
 * shown (docs/geography.md). Placed inside a map's relative container, bottom-start, above the
 * base map's own credits.
 */
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

export default function MapDataAttribution({ className = '' }: { className?: string }) {
  return (
    <div
      className={`pointer-events-auto absolute bottom-6 inset-s-1 z-10 rounded bg-white/85 px-1.5 py-0.5 text-[10px] leading-tight text-charcoal/70 ${className}`}
      dir="ltr"
    >
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="hover:underline">
        {OSM_ATTRIBUTION}
      </a>
    </div>
  );
}
