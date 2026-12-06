/**
 * The content record's placements, its format and the final files they need —
 * per distinct shape, the format's media and how many (a carousel's slides) —
 * marked off as fitting finals are uploaded.
 */
import { useEffect, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fits, loadPlacements, type Placement } from "@/lib/marketingOS/planning";
import { FORMAT_LABEL, requiredFiles, type Format } from "@/lib/marketingOS/formats";
import { shapeText } from "./PlacementPicker";
import { useStudio, Status } from "./StudioWorkspace";

export interface UploadedFile { width: number; height: number; kind?: string | null }

export function ContentFilesPanel({ placements, finalFileIds, format = null, slides = null }: {
  placements: string[];
  finalFileIds: string[];
  format?: Format | null;
  slides?: number | null;
}) {
  const s = useStudio();
  const [catalog, setCatalog] = useState<Placement[]>([]);
  const [uploaded, setUploaded] = useState<UploadedFile[]>([]);
  // A failed read is shown, never counted as "no files uploaded".
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const idsKey = finalFileIds.join(",");
  useEffect(() => { void loadPlacements().then(setCatalog).catch((e) => setCatalogError(e instanceof Error ? e.message : String(e))); }, []);
  useEffect(() => {
    let active = true;
    setFilesError(null);
    if (!supabase || !finalFileIds.length) { setUploaded([]); return; }
    void supabase.from("files").select("id,width_px,height_px,kind").in("id", finalFileIds).then(({ data, error }) => {
      if (!active) return;
      if (error) { setFilesError(error.message); return; }
      const rows = data ?? [];
      setUploaded(rows.map((f) => ({ width: Number(f.width_px), height: Number(f.height_px), kind: f.kind as string | null })));
      if (rows.length < finalFileIds.length) setFilesError(s.text("بعض الملفات النهائية غير مرئية لك.", "Some final files are not visible to you."));
    });
    return () => { active = false; };
  }, [idsKey]);

  if (placements.length && catalogError) {
    return (
      <section className="app-card">
        <div className="app-section-head"><h3>{s.text("المنصات والملفات المطلوبة", "Platforms & files required")}</h3></div>
        <p className="app-notice danger" role="alert">{s.text("تعذّر تحميل المنصات: ", "Platforms could not be loaded: ")}{catalogError}</p>
      </section>
    );
  }
  return <ContentFilesView placements={placements} catalog={catalog} uploaded={uploaded} ar={s.ar} filesError={filesError} format={format} slides={slides} />;
}

export function ContentFilesView({ placements, catalog, uploaded, ar, filesError = null, format = null, slides = null }: {
  placements: string[];
  catalog: Placement[];
  uploaded: UploadedFile[];
  ar: boolean;
  /** The final files could not all be read; the count below is then incomplete. */
  filesError?: string | null;
  /** Content made before formats has none: one file per shape, any media. */
  format?: Format | null;
  slides?: number | null;
}) {
  const s = { ar, text: (a: string, e: string) => (ar ? a : e) };
  if (!placements.length || !catalog.length) return null;
  const sizes = requiredFiles(placements, catalog, format, slides);
  const media = format ? (format === "video" ? "video" : "image") : null;
  const usable = uploaded.filter((u) => !media || !u.kind || u.kind === media);
  const wrongKind = uploaded.filter((u) => media && u.kind && u.kind !== media);
  const counted = sizes.map((z) => ({ z, n: usable.filter((u) => fits(u.width, u.height, z)).length }));
  const needed = sizes.reduce((n, z) => n + (z.count ?? 1), 0);
  const have = counted.reduce((n, c) => n + Math.min(c.n, c.z.count ?? 1), 0);
  const extra = usable.filter((u) => !sizes.some((z) => fits(u.width, u.height, z)));
  const chosen = catalog.filter((p) => placements.includes(p.key));
  const name = (key: string) => { const p = catalog.find((x) => x.key === key); return p ? (s.ar ? p.name_ar : p.name_en) : key; };
  const mediaText = (m: string[]) => m.length === 1 && m[0] === "video" ? s.text("فيديو", "video")
    : m.length === 1 && m[0] === "image" ? s.text("صورة", "image") : s.text("صورة أو فيديو", "image or video");

  return (
    <section className="app-card">
      <div className="app-section-head">
        <h3>{s.text("المنصات والملفات المطلوبة", "Platforms & files required")}</h3>
        <Status tone={have === needed ? "success" : "attention"}>{have} / {needed} {s.text("ملفات", "files")}</Status>
      </div>
      {filesError && (
        <p className="app-notice danger" role="alert" style={{ marginBottom: 10 }}>
          {s.text("تعذّرت قراءة الملفات النهائية — العدد قد يكون ناقصاً: ", "Could not read the final files — the count may be short: ")}{filesError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 mb-3">
        {format && (
          <span className="rounded-full border border-chocolate text-chocolate text-xs px-2.5 py-0.5">
            {FORMAT_LABEL[format][s.ar ? 1 : 0]}{format === "carousel" && slides ? s.text(` · ${slides} شرائح`, ` · ${slides} slides`) : ""}
          </span>
        )}
        {chosen.map((p) => <span key={p.key} className="rounded-full bg-chocolate text-white text-xs px-2.5 py-0.5">{s.ar ? p.name_ar : p.name_en}</span>)}
      </div>
      <div className="grid gap-2">
        {counted.map(({ z, n }) => {
          const need = z.count ?? 1;
          return (
            <div key={z.aspect} className="flex items-start gap-2 rounded-lg border border-sand px-3 py-2">
              {n >= need ? <CheckCircle2 size={16} className="text-emerald-600 mt-0.5 shrink-0" /> : <Circle size={16} className="text-charcoal/30 mt-0.5 shrink-0" />}
              <div className="text-sm">
                <b dir="ltr">{z.aspect}</b>
                <span className="text-charcoal/55"> · {need > 1 ? `${Math.min(n, need)}/${need} ` : ""}{mediaText(z.media)} · {shapeText(z, ar)}</span>
                <span className="block text-xs text-charcoal/60">{z.placements.map(name).join(s.ar ? "، " : ", ")}</span>
              </div>
            </div>
          );
        })}
      </div>
      {wrongKind.length > 0 && (
        <p className="app-notice danger" style={{ marginTop: 10 }}>
          {s.text(`ملفات من نوع لا يناسب صيغة «${FORMAT_LABEL[format!][1]}»: `, `Files of a type that does not suit the ${FORMAT_LABEL[format!][0].toLowerCase()} format: `)}
          <span dir="ltr">{wrongKind.map((u) => `${u.width}×${u.height} ${u.kind}`).join(", ")}</span>
        </p>
      )}
      {extra.length > 0 && (
        <p className="app-notice" style={{ marginTop: 10 }}>
          {s.text("ملفات لا تناسب أي شكل مطلوب: ", "Files that fit no required shape: ")}<span dir="ltr">{extra.map((u) => `${u.width}×${u.height}`).join(", ")}</span>
        </p>
      )}
      <p className="app-sidebar-note" style={{ marginTop: 10 }}>
        {format === "carousel"
          ? s.text("ارفع شرائح الكاروسيل بالعدد المطلوب لكل شكل. أي مقاس بنفس الشكل وبالعرض الأدنى يُقبل.", "Upload the carousel slides, the number asked for each shape. Any size with that shape and the minimum width is accepted.")
          : s.text("ارفع ملفاً نهائياً واحداً لكل شكل. أي مقاس بنفس الشكل وبالعرض الأدنى يُقبل؛ المقاس المقترح للأفضل جودة.", "Upload one final file per shape. Any size with that shape and the minimum width is accepted; the recommended size gives the best quality.")}{" "}
        {chosen.filter((p) => p.source_url).length > 0 && (
          <span>{s.text("المصادر: ", "Sources: ")}{chosen.filter((p) => p.source_url).map((p, i) => (
            <span key={p.key}>{i > 0 && " · "}<a href={p.source_url!} target="_blank" rel="noreferrer" className="standard-link">{s.ar ? p.name_ar : p.name_en}</a></span>
          ))}</span>
        )}
      </p>
    </section>
  );
}
