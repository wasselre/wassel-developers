/**
 * A post in the shared phone or laptop, for the schedule pop-up and a publication's details: the files that will be sent
 * (or were), the approved caption, and the account they go to. It only draws; it changes and sends nothing.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DevicePreview } from "@/components/ui/standard/DevicePreview";
import { PostPreview, type PreviewFormat, type PreviewKind, type PreviewMedia } from "@/components/ui/standard/PostPreview";
import { isPlatformKey } from "@/components/ui/standard/PlatformMark";
import type { Asset, WorkspaceData } from "@/lib/marketingOS/app";
import { fitsPlacement } from "@/lib/marketingOS/formats";
import type { Placement } from "@/lib/marketingOS/planning";
import { supabase } from "@/lib/supabase";
import { isImageAsset, useAssetUrls, useLatchedUrl, type AssetUrlResolver } from "./lib/assetUrls";
import { useStudio } from "./StudioWorkspace";
import { MarketingButton } from "./StandardControls";
import "./publishing.css";

/** A library file as the signing helper reads it: always by its file, never by an older public link. */
export type PreviewFile = Pick<Asset, "id" | "title" | "file_id" | "mime_type"> & { kind: "photo" | "design" | "video" | "document"; url: null; thumb_url: null };
export const previewFile = (asset: Asset): PreviewFile => ({
  id: asset.id, title: asset.title, file_id: asset.file_id, mime_type: asset.mime_type, kind: asset.kind as PreviewFile["kind"], url: null, thumb_url: null,
});

const FORMATS: readonly string[] = ["4:5", "9:16", "1:1", "16:9", "1.91:1", "16:19"];

/**
 * Which of the app's screens the post is on. A vertical TikTok video fills the screen, whole and edge to edge, as it will
 * in the app; the drawing keeps clear of the video's own controls and cannot be pressed.
 */
export function previewLayout(placement: Pick<Placement, "key" | "platform" | "aspect" | "shows_caption"> | undefined): { kind: PreviewKind; format?: PreviewFormat } {
  const format = placement && FORMATS.includes(placement.aspect) ? (placement.aspect as PreviewFormat) : undefined;
  if (!placement || format !== "9:16") return { kind: "feed", format };
  if (placement.platform === "tiktok") return { kind: "reel", format };
  return { kind: placement.shows_caption === false ? "story" : /reel|short/.test(placement.key) ? "reel" : "feed", format };
}

/** Each file's size and kind, as the library has them: what decides which of a post's files a placement takes. */
export interface FileShape { width: number; height: number; kind: string | null }
export function useFileShapes(assets: ReadonlyArray<{ file_id: string | null } | undefined>, onError: (error: unknown) => void) {
  const [shapes, setShapes] = useState<Record<string, FileShape>>({});
  const key = assets.map((a) => a?.file_id ?? "").join(",");
  const [read, setRead] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const ids = key.split(",").filter(Boolean);
    if (!supabase || !ids.length) { setShapes({}); setRead(key); return; }
    void supabase.from("files").select("id,width_px,height_px,kind").in("id", ids).then(({ data, error }) => {
      if (!active) return;
      setRead(key);
      if (error) { onError(error); return; }
      setShapes(Object.fromEntries((data ?? []).map((f) => [f.id as string, { width: Number(f.width_px), height: Number(f.height_px), kind: f.kind as string | null }])));
    });
    return () => { active = false; };
    // The files decide the read; the caller's error handler is the same on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { shapes, reading: read !== key };
}

/** A work's finished files, in the order the workspace reads them: the order they are sent in. */
export function finalAssets(data: Pick<WorkspaceData, "assets" | "links">, contentId: string): Asset[] {
  return data.links
    .filter((l) => l.content_id === contentId && !l.superseded_at && l.role.startsWith("final"))
    .flatMap((l) => data.assets.find((a) => a.id === l.asset_id) ?? []);
}

/** Only the files of the chosen placement's shape are sent; a post with no placement sends them all. */
export function filesForPlacement(assets: Asset[], shapes: Record<string, FileShape>, placement: Placement | undefined): Asset[] {
  if (!placement) return assets;
  return assets.filter((a) => {
    const d = a.file_id ? shapes[a.file_id] : undefined;
    return Boolean(d && (!d.kind || placement.media.includes(d.kind)) && fitsPlacement(d.width, d.height, placement));
  });
}

/** The words that will be sent, whole. Longer than its room, the caption gets a box of its own and scrolls inside it. */
function FullCaption({ label, children }: { label: string; children: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const look = () => setLong(node.scrollHeight > node.clientHeight + 1);
    const watch = new ResizeObserver(look);
    watch.observe(node);
    look();
    return () => watch.disconnect();
  }, [children]);
  return <p ref={ref} className="publication-preview__caption" data-long={long || undefined} dir="auto" tabIndex={0} aria-label={label} role="group">{children}</p>;
}

export interface PublicationPreviewProps {
  platform: string;
  placement?: Placement;
  /** The destination account as the platform names it, or the words that say there is none. */
  account: string;
  caption: string;
  /** In the order they are sent. */
  files: PreviewFile[];
  /** The page's one signing batch for these files. */
  signed: AssetUrlResolver;
  /** The files are still being read. */
  reading?: boolean;
  /** Why there is no file to show, when the page knows better than "no finished file". */
  none?: string;
  /** The page's own element in place of the files (TikTok's video, whose loading opens the posting panel). */
  mediaSlot?: ReactNode;
  /** The post is out, since then: the drawing writes its date, and no line about likes it does not know. */
  publishedAt?: string;
}

export function PublicationPreview({ platform, placement, account, caption, files, signed, reading = false, none, mediaSlot, publishedAt }: PublicationPreviewProps) {
  const s = useStudio();
  const video = files.find((file) => file.kind === "video");
  // Links are renewed every four minutes; a playing video keeps its first one, or it would start again.
  const { url: videoUrl } = useLatchedUrl(video ? signed.urlFor(video) : null, video?.file_id ?? null);
  const media = files.map((file): PreviewMedia | null => {
    const url = file === video ? videoUrl : signed.urlFor(file);
    const type = file.kind === "video" ? "video" : isImageAsset(file) ? "image" : null;
    return url && type ? { type, url, alt: file.title } : null;
  }).filter((item): item is PreviewMedia => item !== null);
  const waiting = reading || (files.length > 0 && signed.loading && media.length < files.length);
  const failed = !mediaSlot && !waiting && files.length > 0 && media.length < files.length;
  const said = waiting && !none ? s.text("جارٍ فتح الملفات…", "Opening the files…")
    : failed ? s.text("تعذر فتح ملفات هذا المنشور.", "This post's files could not be opened.")
      : none ?? s.text("لا ملف نهائياً لهذا الموضع بعد.", "No finished file for this placement yet.");
  return (
    <div className="publication-preview">
      <DevicePreview switchable label={s.text("كيف سيظهر المنشور", "How the post will look")} className="publication-preview__device">
        <PostPreview
          {...previewLayout(placement)}
          platform={isPlatformKey(platform) ? platform : undefined}
          // The account as the platform names it: a Page name has spaces, so it is no web address.
          account={{ name: account, handle: /\s/.test(account) ? undefined : account }}
          // A carousel with a missing picture is not shown as if it were whole.
          media={waiting || failed ? [] : media}
          mediaSlot={mediaSlot}
          emptyText={said}
          caption={caption}
          publishedAt={publishedAt}
        />
      </DevicePreview>
      {/* The app cuts a long caption, as the real one does; what will be sent is read here, whole. */}
      {caption && <FullCaption label={s.text("النص كاملاً", "The full caption")}>{caption}</FullCaption>}
      {failed && (
        <MarketingButton type="button" className="app-btn" onClick={signed.retry}>
          {s.text("إعادة تحميل المعاينة", "Reload preview")}
        </MarketingButton>
      )}
    </div>
  );
}

/**
 * A handed-over post as it was sent: the files in its own record, in their order. An older one with no such record shows
 * the work's finished files for its placement. One signing batch, only while its details are open.
 */
export function HandedOverPreview({ data, contentId, fileIds, ...post }: Omit<PublicationPreviewProps, "files" | "signed" | "mediaSlot"> & {
  data: Pick<WorkspaceData, "assets" | "links">; contentId: string; fileIds?: string[];
}) {
  const recorded = Boolean(fileIds?.length);
  const assets = recorded ? [] : finalAssets(data, contentId);
  const { shapes, reading } = useFileShapes(assets, (error) => console.error("publication preview: the files' sizes could not be read", error));
  const files = recorded
    // A file that is no longer in the library is kept in its place, so the preview says it cannot be opened.
    ? fileIds!.map((id) => { const asset = data.assets.find((a) => a.file_id === id); return asset ? previewFile(asset) : { id, title: "", file_id: id, mime_type: null, kind: "document" as const, url: null, thumb_url: null }; })
    : filesForPlacement(assets, shapes, post.placement).flatMap((a) => (a.file_id ? [previewFile(a)] : []));
  return <PublicationPreview {...post} caption={post.placement?.shows_caption === false ? "" : post.caption} files={files} reading={reading} signed={useAssetUrls(files)} />;
}
