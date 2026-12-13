/**
 * A post, an ad or a document as a person would meet it, for the screen of a DevicePreview: the app itself is drawn around
 * it (Saad, 13 Dec 2026), with a real phone's details and proportions. It says only what the page gives it: the account,
 * the place, the picture or video, the words, the real numbers. Where there is nothing yet it says so («كن أول من يُعجب
 * بهذا»), and it never makes up a like, a comment or a name.
 *
 * The picture or video is one element between two drawings (deviceScreens/): the kind, the platform and the device only
 * move it, so going from a feed post to a Reel, or from a phone to a laptop, never rebuilds it.
 */
import { isValidElement, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ShownDevice } from './DevicePreview';
import { lookFor } from './deviceScreens/looks';
import { documentScreen, pageScreen } from './deviceScreens/papers';
import { LAPTOP, PHONE, type PostNumbers, type ScreenComment, type ScreenFacts } from './deviceScreens/parts';
import { useScale } from './deviceScreens/scale';
import { formatDate, toDateValue } from './dates';
import { standardDirection, useStandardLanguage } from './language';
import { platformName, type PlatformKey } from './PlatformMark';
import './tokens.css';
import './PostPreview.css';

export type PreviewKind = 'feed' | 'story' | 'reel' | 'ad' | 'document' | 'page';
export type PreviewFormat = '4:5' | '9:16' | '1:1' | '16:9' | '1.91:1' | '16:19';
export interface PreviewMedia {
  type: 'image' | 'video';
  url: string;
  alt: string;
  /** A video's still, shown until it is played. */
  poster?: string;
}

export type PostComment = ScreenComment;

export interface PostPreviewProps {
  kind: PreviewKind;
  platform?: PlatformKey;
  /** The picture's shape; a document keeps each page's own shape. */
  format?: PreviewFormat;
  account: { name: string; handle?: string; avatarUrl?: string; /** Where the post is placed, «Riyadh, Saudi Arabia», when the app knows it. */ place?: string };
  /** Several pictures are a carousel, or a document's pages: arrows turn them. */
  media?: PreviewMedia[];
  /**
   * The page's own media element instead of `media`, such as a video whose loading the page follows. It is drawn exactly
   * as given: never copied, wrapped anew or moved, whatever the kind, the platform or the device.
   * A `<video>` is read as a video, with room kept for its controls; anything else is a picture. A wrapper around a
   * video must give the `<video>` itself.
   */
  mediaSlot?: ReactNode;
  headline?: string;
  caption?: string;
  /** The button an ad or a page shows. Drawn, not pressable. */
  cta?: string;
  sponsored?: boolean;
  /** Said where the picture will be, while there is none. Default «لا صورة بعد». */
  emptyText?: string;
  /** The post's real numbers once it is out. Leave out before that; nothing is made up in their place. */
  stats?: PostNumbers;
  /**
   * The post is already out, since this moment. Its date takes the place of «الآن», and the lines for no likes or comments
   * are written only when the number is really 0; an unknown number writes nothing. A sponsored post
   * shows no date at all, as in the apps: for it this only says that it is out.
   */
  publishedAt?: string | Date;
  /** The post's real comments, newest threads first. None yet: the app says so. */
  comments?: readonly PostComment[];
  /** Open the comments over the post, as a person would; PostWithComments gives the switch for it. */
  commentsOpen?: boolean;
  /** The comments are our own sample: said in the description too. */
  sampleComments?: boolean;
  /** Which picture or page shows; follow `onIndexChange` with it. Leave out to let the preview keep its own place. */
  index?: number;
  onIndexChange?: (index: number) => void;
}

const RATIO: Record<PreviewFormat, number> = { '4:5': 4 / 5, '9:16': 9 / 16, '1:1': 1, '16:9': 16 / 9, '1.91:1': 1.91, '16:19': 16 / 19 };
const TEXT = {
  ar: { empty: 'لا صورة بعد', sponsored: 'إعلان', next: 'التالي', previous: 'السابق', page: 'صفحة', picture: 'صورة', of: 'من', phone: 'على الهاتف', laptop: 'على الحاسوب', post: 'منشور', story: 'ستوري', reel: 'ريل', document: 'مستند', web: 'صفحة ويب', by: 'من', button: 'الزر', likes: 'إعجاب', comments: 'تعليق', sample: 'تعليقات تجريبية، ليست من عملاء', talk: 'التعليقات' },
  en: { empty: 'No picture yet', sponsored: 'Sponsored', next: 'Next', previous: 'Previous', page: 'Page', picture: 'Picture', of: 'of', phone: 'on a phone', laptop: 'on a laptop', post: 'post', story: 'story', reel: 'Reel', document: 'document', web: 'web page', by: 'by', button: 'Button', likes: 'likes', comments: 'comments', sample: 'Sample comments, not from customers', talk: 'Comments' },
} as const;

/** A muted video with its controls. It asks for the file only once it is on screen, and never plays by itself. */
function PreviewVideo({ media }: { media: PreviewMedia }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const video = ref.current;
    if (!video || seen) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const watch = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setSeen(true); });
    watch.observe(video);
    return () => watch.disconnect();
  }, [seen]);
  return <video ref={ref} src={seen ? media.url : undefined} poster={media.poster} aria-label={media.alt} controls muted playsInline preload={seen ? 'metadata' : 'none'} />;
}

export function PostPreview({
  kind, platform, format, account, media = [], mediaSlot, headline, caption, cta, sponsored = false, emptyText, stats, publishedAt, comments, commentsOpen = false, sampleComments = false, index, onIndexChange,
}: PostPreviewProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const [own, setOwn] = useState(0);
  const at = Math.min(Math.max(index ?? own, 0), Math.max(media.length - 1, 0));
  const go = (next: number) => { setOwn(next); onIndexChange?.(next); };
  // A 9:16 ad runs as a story; every other ad is a feed post with its button.
  const layout = kind === 'ad' ? (format === '9:16' ? 'story' : 'feed') : kind;
  const view = useContext(ShownDevice), canvas = view === 'phone' ? PHONE : LAPTOP;
  const full = layout === 'story' || layout === 'reel';
  const shape = format ?? (full ? '9:16' : layout === 'page' ? '16:9' : '4:5');
  const shown = media[at];
  const slotIsVideo = isValidElement(mediaSlot) && mediaSlot.type === 'video';
  const empty = !mediaSlot && !shown;
  // Open comments cover a phone's picture, and its arrows with it.
  const turning = !mediaSlot && media.length > 1 && !(commentsOpen && view === 'phone');
  const ref = useScale(canvas.width);
  const facts: ScreenFacts = {
    ar: language === 'ar', view, layout, app: platform ? platformName(platform, 'en') : '', name: account.name, handle: account.handle?.replace(/^@/, ''), avatarUrl: account.avatarUrl, place: account.place,
    sponsored, headline, caption, cta, ratio: RATIO[shape], empty, emptyText: emptyText ?? text.empty, video: slotIsVideo || shown?.type === 'video',
    still: mediaSlot ? undefined : shown?.type === 'video' ? shown.poster : shown?.url, pages: media.filter((item) => item.type === 'image').map((item) => item.url), at, count: mediaSlot ? 1 : media.length, stats, comments, commentsOpen,
    published: publishedAt === undefined ? undefined : formatDate(toDateValue(new Date(publishedAt)), new Date(), language),
  };
  const screen = layout === 'document' ? documentScreen(facts) : layout === 'page' ? pageScreen(facts) : lookFor(facts);
  const spot = (box: { x: number; y: number; w: number; h: number }): CSSProperties => ({ left: `${(box.x / canvas.width) * 100}%`, top: `${(box.y / canvas.height) * 100}%`, width: `${(box.w / canvas.width) * 100}%`, height: `${(box.h / canvas.height) * 100}%` });
  const round = screen.media.round ?? 0;
  const layer: CSSProperties = { width: canvas.width, height: canvas.height };
  // One plain description, instead of every drawn button.
  const what = layout === 'document' ? text.document : layout === 'page' ? text.web : layout === 'story' ? text.story : layout === 'reel' ? text.reel : text.post;
  const told = [
    `${language === 'ar' ? [what, platform && platformName(platform, 'ar')].filter(Boolean).join(' ') : [platform && platformName(platform, 'en'), what].filter(Boolean).join(' ')} ${text[view]}, ${text.by} ${account.name}`,
    sponsored && text.sponsored, !sponsored && facts.published, account.place, headline, caption, cta && `${text.button}: ${cta}`, empty && facts.emptyText,
    stats?.likes && `${stats.likes} ${text.likes}`, stats?.comments && `${stats.comments} ${text.comments}`,
    commentsOpen && comments?.length && `${sampleComments ? text.sample : text.talk}: ${comments.map((one) => `${one.byAccount ? account.name : one.name}, ${one.text}`).join('; ')}`,
  ].filter((part): part is string => Boolean(part)).map((part) => part.trim().replace(/[.。]$/, '')).join('. ');
  const Back = language === 'ar' ? ChevronRight : ChevronLeft;
  const Forward = language === 'ar' ? ChevronLeft : ChevronRight;
  return (
    <article ref={ref} className="standard-post" data-kind={kind} data-layout={layout} data-empty={empty || undefined} dir={standardDirection(language)} style={{ background: screen.back }}>
      <p className="standard-post__told">{told}</p>
      <div key="under" className="standard-post__drawn" style={layer} aria-hidden="true">{screen.under}</div>
      <div key="media" className="standard-post__media" style={{ ...spot(screen.media), borderRadius: round ? `${(round / screen.media.w) * 100}% / ${(round / screen.media.h) * 100}%` : undefined }}>
        {mediaSlot}
        {!mediaSlot && shown?.type === 'video' && <PreviewVideo key={shown.url} media={shown} />}
        {!mediaSlot && shown?.type === 'image' && <img src={shown.url} alt={shown.alt} decoding="async" />}
      </div>
      <div key="over" className="standard-post__drawn" style={layer} aria-hidden="true">{screen.over}</div>
      {turning && (
        <div className="standard-post__pages" style={spot(screen.arrows ?? screen.media)}>
          <button type="button" disabled={at === 0} aria-label={text.previous} onClick={() => go(at - 1)}><Back aria-hidden="true" /></button>
          <span role="status" className={screen.arrows ? undefined : 'standard-post__told'}>{layout === 'document' ? text.page : text.picture} <bdi>{at + 1}</bdi> {text.of} <bdi>{media.length}</bdi></span>
          <button type="button" disabled={at === media.length - 1} aria-label={text.next} onClick={() => go(at + 1)}><Forward aria-hidden="true" /></button>
        </div>
      )}
    </article>
  );
}
