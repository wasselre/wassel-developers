/**
 * The content record's platforms and the final files they need — one per
 * distinct size, marked off as matching finals are uploaded.
 */
import { useEffect, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { loadPlacements, requiredSizes, type Placement } from "@/lib/marketingOS/planning";
import { useStudio, Status } from "./StudioWorkspace";

export function ContentFilesPanel({ placements, finalFileIds }: { placements: string[]; finalFileIds: string[] }) {
  const s = useStudio();
  const [catalog, setCatalog] = useState<Placement[]>([]);
  const [uploaded, setUploaded] = useState<Array<{ width: number; height: number }>>([]);
  const idsKey = finalFileIds.join(",");
  useEffect(() => { void loadPlacements().then(setCatalog).catch(() => setCatalog([])); }, []);
  useEffect(() => {
    let active = true;
    if (!supabase || !finalFileIds.length) { setUploaded([]); return; }
    void supabase.from("files").select("width_px,height_px").in("id", finalFileIds).then(({ data }) => {
      if (active) setUploaded((data ?? []).map((f) => ({ width: Number(f.width_px), height: Number(f.height_px) })));
    });
    return () => { active = false; };
  }, [idsKey]);

  return <ContentFilesView placements={placements} catalog={catalog} uploaded={uploaded} ar={s.ar} />;
}

export function ContentFilesView({ placements, catalog, uploaded, ar }: {
  placements: string[];
  catalog: Placement[];
  uploaded: Array<{ width: number; height: number }>;
  ar: boolean;
}) {
  const s = { ar, text: (a: string, e: string) => (ar ? a : e) };
  if (!placements.length || !catalog.length) return null;
  const sizes = requiredSizes(placements, catalog);
  const chosen = catalog.filter((p) => placements.includes(p.key));
  const done = sizes.filter((z) => uploaded.some((u) => u.width === z.width && u.height === z.height)).length;
  const name = (key: string) => { const p = catalog.find((x) => x.key === key); return p ? (s.ar ? p.name_ar : p.name_en) : key; };
  const media = (m: string[]) => m.length === 1 && m[0] === "video" ? s.text("فيديو فقط", "video only")
    : m.length === 1 && m[0] === "image" ? s.text("صورة فقط", "image only") : s.text("صورة أو فيديو", "image or video");

  return (
    <section className="alk-card">
      <div className="alk-section-head">
        <h3>{s.text("المنصات والملفات المطلوبة", "Platforms & files required")}</h3>
        <Status tone={done === sizes.length ? "success" : "attention"}>{done} / {sizes.length} {s.text("ملفات", "files")}</Status>
      </div>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {chosen.map((p) => <span key={p.key} className="rounded-full bg-chocolate text-white text-xs px-2.5 py-0.5">{s.ar ? p.name_ar : p.name_en}</span>)}
      </div>
      <div className="grid gap-2">
        {sizes.map((z) => {
          const ok = uploaded.some((u) => u.width === z.width && u.height === z.height);
          return (
            <div key={`${z.width}x${z.height}`} className="flex items-start gap-2 rounded-lg border border-sand px-3 py-2">
              {ok ? <CheckCircle2 size={16} className="text-emerald-600 mt-0.5 shrink-0" /> : <Circle size={16} className="text-charcoal/30 mt-0.5 shrink-0" />}
              <div className="text-sm">
                <b dir="ltr">{z.width}×{z.height}</b>
                <span className="text-charcoal/55"> · {z.aspect} · {media(z.media)}</span>
                <span className="block text-xs text-charcoal/60">{z.placements.map(name).join(s.ar ? "، " : ", ")}</span>
              </div>
            </div>
          );
        })}
      </div>
      <p className="alk-sidebar-note" style={{ marginTop: 10 }}>
        {s.text("ارفع ملفاً نهائياً واحداً لكل مقاس بالبكسل تماماً؛ يُرفض أي مقاس آخر.", "Upload one final file per size at these exact pixels; any other size is refused.")}
      </p>
    </section>
  );
}
