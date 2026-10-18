/**
 * The content record's platforms and the final files they need — one per
 * distinct shape, marked off as fitting finals are uploaded.
 */
import { useEffect, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fits, loadPlacements, requiredSizes, type Placement } from "@/lib/marketingOS/planning";
import { shapeText } from "./PlacementPicker";
import { useStudio, Status } from "./StudioWorkspace";

export function ContentFilesPanel({ placements, finalFileIds }: { placements: string[]; finalFileIds: string[] }) {
  const s = useStudio();
  const [catalog, setCatalog] = useState<Placement[]>([]);
  const [uploaded, setUploaded] = useState<Array<{ width: number; height: number }>>([]);
  // A failed read is shown, never counted as "no files uploaded".
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const idsKey = finalFileIds.join(",");
  useEffect(() => { void loadPlacements().then(setCatalog).catch((e) => setCatalogError(e instanceof Error ? e.message : String(e))); }, []);
  useEffect(() => {
    let active = true;
    setFilesError(null);
    if (!supabase || !finalFileIds.length) { setUploaded([]); return; }
    void supabase.from("files").select("id,width_px,height_px").in("id", finalFileIds).then(({ data, error }) => {
      if (!active) return;
      if (error) { setFilesError(error.message); return; }
      const rows = data ?? [];
      setUploaded(rows.map((f) => ({ width: Number(f.width_px), height: Number(f.height_px) })));
      if (rows.length < finalFileIds.length) setFilesError(s.text("بعض الملفات النهائية غير مرئية لك.", "Some final files are not visible to you."));
    });
    return () => { active = false; };
  }, [idsKey]);

  if (placements.length && catalogError) {
    return (
      <section className="alk-card">
        <div className="alk-section-head"><h3>{s.text("المنصات والملفات المطلوبة", "Platforms & files required")}</h3></div>
        <p className="alk-notice danger" role="alert">{s.text("تعذّر تحميل المنصات: ", "Platforms could not be loaded: ")}{catalogError}</p>
      </section>
    );
  }
  return <ContentFilesView placements={placements} catalog={catalog} uploaded={uploaded} ar={s.ar} filesError={filesError} />;
}

export function ContentFilesView({ placements, catalog, uploaded, ar, filesError = null }: {
  placements: string[];
  catalog: Placement[];
  uploaded: Array<{ width: number; height: number }>;
  ar: boolean;
  /** The final files could not all be read; the count below is then incomplete. */
  filesError?: string | null;
}) {
  const s = { ar, text: (a: string, e: string) => (ar ? a : e) };
  if (!placements.length || !catalog.length) return null;
  const sizes = requiredSizes(placements, catalog);
  const chosen = catalog.filter((p) => placements.includes(p.key));
  const done = sizes.filter((z) => uploaded.some((u) => fits(u.width, u.height, z))).length;
  const extra = uploaded.filter((u) => !sizes.some((z) => fits(u.width, u.height, z)));
  const name = (key: string) => { const p = catalog.find((x) => x.key === key); return p ? (s.ar ? p.name_ar : p.name_en) : key; };
  const media = (m: string[]) => m.length === 1 && m[0] === "video" ? s.text("فيديو فقط", "video only")
    : m.length === 1 && m[0] === "image" ? s.text("صورة فقط", "image only") : s.text("صورة أو فيديو", "image or video");

  return (
    <section className="alk-card">
      <div className="alk-section-head">
        <h3>{s.text("المنصات والملفات المطلوبة", "Platforms & files required")}</h3>
        <Status tone={done === sizes.length ? "success" : "attention"}>{done} / {sizes.length} {s.text("ملفات", "files")}</Status>
      </div>
      {filesError && (
        <p className="alk-notice danger" role="alert" style={{ marginBottom: 10 }}>
          {s.text("تعذّرت قراءة الملفات النهائية — العدد قد يكون ناقصاً: ", "Could not read the final files — the count may be short: ")}{filesError}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5 mb-3">
        {chosen.map((p) => <span key={p.key} className="rounded-full bg-chocolate text-white text-xs px-2.5 py-0.5">{s.ar ? p.name_ar : p.name_en}</span>)}
      </div>
      <div className="grid gap-2">
        {sizes.map((z) => {
          const ok = uploaded.some((u) => fits(u.width, u.height, z));
          return (
            <div key={z.aspect} className="flex items-start gap-2 rounded-lg border border-sand px-3 py-2">
              {ok ? <CheckCircle2 size={16} className="text-emerald-600 mt-0.5 shrink-0" /> : <Circle size={16} className="text-charcoal/30 mt-0.5 shrink-0" />}
              <div className="text-sm">
                <b dir="ltr">{z.aspect}</b>
                <span className="text-charcoal/55"> · {media(z.media)} · {shapeText(z, ar)}</span>
                <span className="block text-xs text-charcoal/60">{z.placements.map(name).join(s.ar ? "، " : ", ")}</span>
              </div>
            </div>
          );
        })}
      </div>
      {extra.length > 0 && (
        <p className="alk-notice" style={{ marginTop: 10 }}>
          {s.text("ملفات لا تناسب أي شكل مطلوب: ", "Files that fit no required shape: ")}<span dir="ltr">{extra.map((u) => `${u.width}×${u.height}`).join(", ")}</span>
        </p>
      )}
      <p className="alk-sidebar-note" style={{ marginTop: 10 }}>
        {s.text("ارفع ملفاً نهائياً واحداً لكل شكل. أي مقاس بنفس الشكل وبالعرض الأدنى يُقبل؛ المقاس المقترح للأفضل جودة.", "Upload one final file per shape. Any size with that shape and the minimum width is accepted; the recommended size gives the best quality.")}{" "}
        {chosen.filter((p) => p.source_url).length > 0 && (
          <span>{s.text("المصادر: ", "Sources: ")}{chosen.filter((p) => p.source_url).map((p, i) => (
            <span key={p.key}>{i > 0 && " · "}<a href={p.source_url!} target="_blank" rel="noreferrer" className="underline">{s.ar ? p.name_ar : p.name_en}</a></span>
          ))}</span>
        )}
      </p>
    </section>
  );
}
