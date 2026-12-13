/**
 * The content record's placements, its format and the final files they need —
 * per distinct shape, the format's media and how many (a carousel's slides) —
 * marked off as fitting finals are uploaded.
 */
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fits, loadPlacements, type Placement } from "@/lib/marketingOS/planning";
import { FORMAT_LABEL, requiredFiles, type Format } from "@/lib/marketingOS/formats";
import { shapeText } from "./PlacementPicker";
import { useStudio, Status } from "./StudioWorkspace";
import { StudioCard } from "./studio/pieces";
import "./studio/requestPage/requestPage.css";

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
      <StudioCard title={s.text("المنصات والملفات المطلوبة", "Platforms & files required")}>
        <p className="rp-shapes__warn" data-danger role="alert">{s.text("تعذّر تحميل المنصات: ", "Platforms could not be loaded: ")}{catalogError}</p>
      </StudioCard>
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

  const sources = chosen.filter((p) => p.source_url);
  const title = s.text("المنصات والملفات المطلوبة", "Platforms & files required");
  return (
    <StudioCard
      title={title}
      tools={<Status tone={have === needed ? "success" : "attention"}><bdi dir="ltr">{have} / {needed}</bdi></Status>}
      help={{ topic: title, text: (
        <>
          <p>{format === "carousel"
            ? s.text("ارفع شرائح الكاروسيل بالعدد المطلوب لكل شكل. أي مقاس بنفس الشكل وبالعرض الأدنى يُقبل.", "Upload the carousel slides, the number asked for each shape. Any size with that shape and the minimum width is accepted.")
            : s.text("ارفع ملفاً نهائياً واحداً لكل شكل. أي مقاس بنفس الشكل وبالعرض الأدنى يُقبل؛ المقاس المقترح للأفضل جودة.", "Upload one final file per shape. Any size with that shape and the minimum width is accepted; the recommended size gives the best quality.")}</p>
          {sources.length > 0 && (
            <p>{s.text("المصادر: ", "Sources: ")}{sources.map((p, i) => (
              <span key={p.key}>{i > 0 && " · "}<a href={p.source_url!} target="_blank" rel="noreferrer" className="standard-link">{s.ar ? p.name_ar : p.name_en}</a></span>
            ))}</p>
          )}
        </>
      ) }}
    >
      {filesError && (
        <p className="rp-shapes__warn" data-danger role="alert">
          {s.text("تعذّرت قراءة الملفات النهائية — العدد قد يكون ناقصاً: ", "Could not read the final files — the count may be short: ")}{filesError}
        </p>
      )}
      <ul className="rp-shapes">
        {counted.map(({ z, n }) => {
          const need = z.count ?? 1, done = n >= need;
          const [w = 1, h = 1] = z.aspect.split(":").map(Number);
          return (
            <li key={z.aspect}>
              <span className="rp-shapes__box" aria-hidden="true"><span style={{ aspectRatio: `${w} / ${h}` }} data-wide={w > h || undefined} data-done={done || undefined}>{done && <Check />}</span></span>
              <span className="rp-shapes__text">
                <b><bdi dir="ltr">{z.aspect}</bdi></b> · {need > 1 ? <><bdi dir="ltr">{Math.min(n, need)}/{need}</bdi> </> : ""}{mediaText(z.media)} · {z.placements.map(name).join(s.ar ? "، " : ", ")}
                <span className="standard-visually-hidden">{done ? s.text("مكتمل", "Ready") : s.text("ناقص", "Missing")}</span>
                <small>{shapeText(z, ar)}</small>
              </span>
            </li>
          );
        })}
      </ul>
      {wrongKind.length > 0 && (
        <p className="rp-shapes__warn" data-danger>
          {s.text(`ملفات من نوع لا يناسب صيغة «${FORMAT_LABEL[format!][1]}»: `, `Files of a type that does not suit the ${FORMAT_LABEL[format!][0].toLowerCase()} format: `)}
          <bdi dir="ltr">{wrongKind.map((u) => `${u.width}×${u.height} ${u.kind}`).join(", ")}</bdi>
        </p>
      )}
      {extra.length > 0 && (
        <p className="rp-shapes__warn">
          {s.text("ملفات لا تناسب أي شكل مطلوب: ", "Files that fit no required shape: ")}<bdi dir="ltr">{extra.map((u) => `${u.width}×${u.height}`).join(", ")}</bdi>
        </p>
      )}
    </StudioCard>
  );
}
