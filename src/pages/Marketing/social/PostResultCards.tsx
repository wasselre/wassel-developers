/**
 * Post results as picture cards, with the chosen post shown in a phone or a laptop beside them. The pictures are the
 * final files of each post's content, already in the workspace's data: nothing extra is asked for but their private
 * links, signed once for the whole page by one ThumbSigner. A post without a picture says so.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Activity, Bookmark, ExternalLink, Eye, Heart, MessageCircle, MousePointerClick, Share2, Smartphone, Users, type LucideIcon } from "lucide-react";
import type { Asset, WorkspaceData } from "@/lib/marketingOS/app";
import { Button } from "@/components/ui/standard/Button";
import { DevicePreview, type Device } from "@/components/ui/standard/DevicePreview";
import { HelpButton } from "@/components/ui/standard/HelpButton";
import { Overlay } from "@/components/ui/standard/Overlay";
import { PlatformMark, isPlatformKey } from "@/components/ui/standard/PlatformMark";
import { PostPreview, type PostPreviewProps, type PreviewFormat, type PreviewKind } from "@/components/ui/standard/PostPreview";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import Thumb, { ThumbSigner, useThumbSigner, type ThumbAsset } from "../components/Thumb";
import { useLatchedUrl } from "../lib/assetUrls";
import { dateText, useStudio } from "../StudioWorkspace";
import type { ResultPost } from "./SocialResults";
import { platformName } from "./SocialPage";
import "./postResults.css";

/** Cards are for a glance: the newest posts. The List holds them all. */
export const CARD_LIMIT = 9;

/** The newest posts, plus every older one whose numbers could not be read. */
export function cardPosts(posts: ResultPost[], hasProblem: (post: ResultPost) => boolean): ResultPost[] {
  return [...posts].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at)).filter((post, index) => index < CARD_LIMIT || hasProblem(post));
}

function previewKind(post: ResultPost): PreviewKind {
  const place = post.placement ?? "";
  if (/stor(y|ies)/.test(place) || post.platform === "snapchat") return "story";
  return /reel|short/.test(place) || post.platform === "tiktok" ? "reel" : "feed";
}

/** The final files a post was made from: those drawn for its place first, in the approved order. */
export function postFiles(data: Partial<Pick<WorkspaceData, "content" | "links" | "assets">> | undefined, post: ResultPost): Asset[] {
  const tall = previewKind(post) !== "feed";
  const links = (data?.links ?? []).filter((link) => link.content_id === post.content_id && !link.superseded_at);
  const files = (role: string) => links.filter((link) => link.role === role).flatMap((link) => data?.assets?.find((asset) => asset.id === link.asset_id && asset.file_id) ?? []);
  const found = (tall ? ["final_vertical", "final", "final_square"] : ["final", "final_square", "final_vertical"]).map(files).find((list) => list.length) ?? [];
  const fitting = found.filter((asset) => (asset.aspect_ratio === "9:16") === tall);
  const approval = data?.content?.find((content) => content.id === post.content_id)?.data.app_approval as { files?: { file_id?: string }[] } | undefined;
  const order = new Map((approval?.files ?? []).map((file, index) => [file.file_id, index]));
  const place = (asset: Asset) => order.get(asset.file_id ?? "") ?? order.size;
  return [...(fitting.length ? fitting : found)].sort((a, b) => place(a) - place(b));
}

const thumbAsset = (asset: Asset): ThumbAsset => ({ file_id: asset.file_id, url: null, thumb_url: null, kind: asset.kind as ThumbAsset["kind"], mime_type: asset.mime_type });
const FORMATS: readonly string[] = ["4:5", "9:16", "1:1", "16:9", "1.91:1", "16:19"] satisfies PreviewFormat[];
const isFormat = (value: string | null | undefined): value is PreviewFormat => Boolean(value && FORMATS.includes(value));

export interface ResultLabels { views: string; engagement: string; likes: string; comments: string; saves: string; reach: string; shares: string; clicks: string; facebookLikes: string }

export interface PostResultCardsProps {
  posts: ResultPost[];
  /** How many posts the List holds. */
  total: number;
  labels: ResultLabels;
  /** The same rule as the List's columns: Meta's numbers, and Facebook's own, only while their switches are on. */
  metaOn: boolean;
  facebookOn: boolean;
  facebookNote: string;
  number: (value: number | null) => string;
  /** When the numbers were read, or why there are none. */
  notes: (post: ResultPost) => ReactNode;
  commentsButton: (post: ResultPost) => ReactNode;
  commentsPanel: (post: ResultPost) => ReactNode;
  onShowAll: () => void;
}

export function PostResultCards(props: PostResultCardsProps) {
  const { posts } = props;
  const { data } = useStudio();
  const files = useMemo(() => new Map(posts.map((post) => [post.publication_id, postFiles(data, post)])), [posts, data]);
  const signed = useMemo(() => [...files.values()].flat().map(thumbAsset), [files]);
  return <ThumbSigner rows={signed}><Cards {...props} files={files} /></ThumbSigner>;
}

/** A tablet with the side menu open has no room for the device beside the cards: it opens on demand, as on a phone. */
const TIGHT = "(max-width: 1023px)";
function useNoRoomBeside() {
  const [tight, setTight] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(TIGHT).matches);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(TIGHT);
    const update = () => setTight(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return tight;
}

function Cards({ posts, total, labels, metaOn, facebookOn, facebookNote, number, notes, commentsButton, commentsPanel, onShowAll, files }: PostResultCardsProps & { files: Map<string, Asset[]> }) {
  const s = useStudio();
  const phone = useNarrowScreen();
  const narrow = useNoRoomBeside() || phone;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [device, setDevice] = useState<Device>("phone");
  const chosen = posts.find((post) => post.publication_id === chosenId) ?? posts[0];
  if (!chosen) return null;
  const preview = (
    <DevicePreview switchable device={device} onDeviceChange={setDevice} label={s.text(`معاينة المنشور: ${chosen.title}`, `Post preview: ${chosen.title}`)}>
      <ChosenPost key={chosen.publication_id} post={chosen} files={files.get(chosen.publication_id) ?? []} />
    </DevicePreview>
  );
  return (
    <div className="post-results" data-device={narrow ? undefined : device}>
      {!narrow && <div className="post-results__preview">{preview}</div>}
      <div className="post-results__main">
        <ul className="post-results__cards" aria-label={s.text("المنشورات", "Posts")}>
          {posts.map((post) => {
            const panel = commentsPanel(post);
            const facebook = facebookOn && post.platform === "facebook";
            const big: Metric[] = [["views", Eye, labels.views, post.views], ...(metaOn ? [["reach", Users, labels.reach, post.reach] as Metric] : [])];
            const small: Metric[] = [
              ["engagement", Activity, labels.engagement, post.engagement],
              ["likes", Heart, facebook ? labels.facebookLikes : labels.likes, post.likes],
              ...(metaOn ? [["comments", MessageCircle, labels.comments, post.comments], ["saves", Bookmark, labels.saves, post.saves], ["shares", Share2, labels.shares, post.shares]] as Metric[] : []),
              ...(facebookOn ? [["clicks", MousePointerClick, labels.clicks, post.clicks] as Metric] : []),
            ];
            return [
              <li key={post.publication_id} className="post-card" data-post={post.publication_id} data-chosen={(!narrow && post === chosen) || undefined}>
                <div className="post-card__top">
                  {/* Its ::after covers the card, so pressing anywhere chooses the post; links and buttons sit above it. */}
                  <button type="button" className="post-card__choose" aria-label={s.text(`معاينة: ${post.title}`, `Preview: ${post.title}`)}
                    {...(narrow ? { "aria-haspopup": "dialog" as const } : { "aria-pressed": post === chosen })}
                    onClick={() => { setChosenId(post.publication_id); if (narrow) setSheet(true); }}>
                    <Picture post={post} files={files.get(post.publication_id) ?? []} />
                    <span className="post-card__cue"><Smartphone aria-hidden="true" />{s.text("معاينة", "Preview")}</span>
                  </button>
                  <div className="post-card__who">
                    <h3 className="post-card__title">
                      {post.external_url
                        ? <a href={post.external_url} target="_blank" rel="noopener noreferrer"><LiveTitle title={post.title} /></a>
                        : <bdi>{post.title}</bdi>}
                    </h3>
                    <p className="post-card__place">
                      {isPlatformKey(post.platform) && <PlatformMark platform={post.platform} size={24} />}
                      <span>{platformName(post.platform, s.ar)}</span>
                    </p>
                    <p className="post-card__date">{dateText(post.published_at, s.ar)}</p>
                    <Metrics metrics={big} number={number} size="big" />
                  </div>
                </div>
                <Metrics metrics={small} number={number} size="small" />
                <div className="post-card__foot">
                  <div className="post-card__notes">{notes(post)}</div>
                  {facebook && <HelpButton topic={s.text("التفاعل في فيسبوك", "Engagement on Facebook")}><p>{facebookNote}</p></HelpButton>}
                  {commentsButton(post)}
                </div>
              </li>,
              panel && <li key={`${post.publication_id}-comments`} className="post-results__comments linkedin-comments-row"><div className="linkedin-comments-cell">{panel}</div></li>,
            ];
          })}
        </ul>
        {posts.length < total && (
          <div className="post-results__more">
            <span>{s.text("المعروض", "Showing")} <bdi>{posts.length}</bdi> {s.text("من", "of")} <bdi>{total}</bdi></span>
            <Button tone="secondary" onClick={onShowAll}>{s.text("عرض الكل", "Show all")}</Button>
          </div>
        )}
      </div>
      {narrow && <Overlay open={sheet} onClose={() => setSheet(false)} title={s.text("معاينة المنشور", "Post preview")} phonePresentation="sheet">{preview}</Overlay>}
    </div>
  );
}

/** A live post's name with the "opens outside" arrow, which never drops to a line of its own. */
export function LiveTitle({ title }: { title: string }) {
  const words = title.trim().split(" ");
  const last = words.pop() ?? "";
  return <bdi>{words.length > 0 && `${words.join(" ")} `}<span className="post-title__end">{last} <ExternalLink size={14} aria-hidden="true" /></span></bdi>;
}

type Metric = [key: string, icon: LucideIcon, label: string, value: number | null];

function Metrics({ metrics, number, size }: { metrics: Metric[]; number: (value: number | null) => string; size: "big" | "small" }) {
  return (
    <dl className={`post-card__metrics post-card__metrics--${size}`}>
      {metrics.map(([key, Icon, label, value]) => (
        <div key={key} data-metric={key}>
          <dt><Icon aria-hidden="true" /><span>{label}</span></dt>
          <dd><bdi>{number(value)}</bdi></dd>
        </div>
      ))}
    </dl>
  );
}

/** What stands where a picture would be: nothing while its link is being signed, else the plain reason. */
function useMissingPicture(files: Asset[]): string | null {
  const s = useStudio();
  const signer = useThumbSigner();
  if (!files.length) return s.text("لا صورة", "No picture");
  if (signer?.error) return s.text("تعذّر عرض الصورة", "Picture not shown");
  if (files[0]!.kind === "video") return s.text("فيديو", "Video");
  return signer && !signer.loading && !signer.thumbFor(thumbAsset(files[0]!)) ? s.text("لا صورة", "No picture") : null;
}

function Picture({ post, files }: { post: ResultPost; files: Asset[] }) {
  const missing = useMissingPicture(files);
  return (
    <Thumb asset={files[0] ? thumbAsset(files[0]) : null} ratio="4 / 5" alt={post.title} className="post-card__picture" style={{ borderRadius: 0, border: 0 }}
      fallback={<span className="post-card__missing">{isPlatformKey(post.platform) && <PlatformMark platform={post.platform} />}{missing && <span>{missing}</span>}</span>} />
  );
}

/** Only the numbers the app has read: a missing one is left out, never sent as a zero. */
function postNumbers(post: ResultPost): PostPreviewProps["stats"] {
  const known = ([["likes", post.likes], ["comments", post.comments], ["shares", post.shares], ["saves", post.saves], ["views", post.views]] as const).filter(([, value]) => value != null);
  return known.length ? Object.fromEntries(known) : undefined;
}

/** The chosen post as people met it: its account, its files, its approved words and its real numbers. */
function ChosenPost({ post, files }: { post: ResultPost; files: Asset[] }) {
  const s = useStudio();
  const signer = useThumbSigner();
  const kind = previewKind(post);
  const first = files[0];
  // A signed link is renewed every few minutes; a playing video keeps the one it started with.
  const video = first?.kind === "video" ? first : null;
  const { url: videoUrl } = useLatchedUrl(video ? signer?.urlFor(thumbAsset(video)) ?? null : null, video?.file_id ?? null);
  const media = video
    ? videoUrl ? [{ type: "video" as const, url: videoUrl, alt: post.title }] : []
    : files.flatMap((asset) => {
      const url = asset.kind === "video" ? null : signer?.thumbFor(thumbAsset(asset));
      return url ? [{ type: "image" as const, url, alt: post.title }] : [];
    });
  const content = s.data?.content?.find((item) => item.id === post.content_id);
  const approved = content?.data.app_approval as { caption?: unknown } | undefined;
  const caption = approved?.caption ?? content?.data.caption;
  const accountId = s.data?.publications?.find((item) => item.id === post.publication_id)?.account_id;
  const handle = s.data?.accounts?.find((item) => item.id === accountId)?.handle || s.instagram.routes?.find((item) => item.platform === post.platform)?.handle;
  return (
    <PostPreview kind={kind} platform={isPlatformKey(post.platform) ? post.platform : undefined} format={isFormat(first?.aspect_ratio) ? first.aspect_ratio : undefined}
      account={{ name: handle || platformName(post.platform, s.ar), handle: handle && !/\s/.test(handle) ? handle : undefined }} stats={postNumbers(post)} publishedAt={post.published_at} media={media} headline={media.length ? undefined : post.title}
      // A Story carries no caption on any platform.
      caption={kind !== "story" && typeof caption === "string" && caption ? caption : undefined}
      emptyText={files.length ? signer?.error ? s.text("تعذّر عرض الصورة", "The picture could not be shown") : s.text("جارٍ تحميل الصورة…", "Loading the picture…") : s.text("لا صورة لهذا المنشور في التطبيق", "The app has no picture for this post")} />
  );
}
