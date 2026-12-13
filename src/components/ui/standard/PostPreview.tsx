/**
 * A post, an ad or a document as a person would meet it, for the screen of a DevicePreview. It shows only what the app
 * gives it: the account, the picture or video, the words. It is Wassel's drawing, labelled «معاينة» by the device, and
 * never claims to be the platform's exact look: no platform colours, and no counts of likes or views.
 *
 * Every kind is the same parts in the same order (who, picture, pages, icons, words) and the CSS arranges them, so going
 * from a feed post to a Reel, or from a phone to a laptop, never rebuilds the picture or the video.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, Heart, ImageIcon, MessageCircle, Send } from 'lucide-react';
import { standardDirection, useStandardLanguage } from './language';
import { PlatformMark, type PlatformKey } from './PlatformMark';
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

export interface PostPreviewProps {
  kind: PreviewKind;
  platform?: PlatformKey;
  /** The picture's shape; a document keeps each page's own shape. */
  format?: PreviewFormat;
  account: { name: string; handle?: string; avatarUrl?: string };
  /** Several pictures are a carousel, or a document's pages: arrows turn them. */
  media?: PreviewMedia[];
  /**
   * The page's own media element instead of `media`, such as a video whose loading the page follows. It is drawn exactly
   * as given: never copied, wrapped anew or moved, whatever the kind, the platform or the device.
   */
  mediaSlot?: ReactNode;
  headline?: string;
  caption?: string;
  /** The button an ad or a page shows. Drawn, not pressable. */
  cta?: string;
  sponsored?: boolean;
  /** Said where the picture will be, while there is none. Default «لا صورة بعد». */
  emptyText?: string;
  /** Which picture or page shows; follow `onIndexChange` with it. Leave out to let the preview keep its own place. */
  index?: number;
  onIndexChange?: (index: number) => void;
}

const RATIO: Record<PreviewFormat, string> = { '4:5': '4 / 5', '9:16': '9 / 16', '1:1': '1 / 1', '16:9': '16 / 9', '1.91:1': '1.91 / 1', '16:19': '16 / 19' };
const TEXT = {
  ar: { empty: 'لا صورة بعد', sponsored: 'إعلان', next: 'التالي', previous: 'السابق', page: 'صفحة', picture: 'صورة', of: 'من' },
  en: { empty: 'No picture yet', sponsored: 'Sponsored', next: 'Next', previous: 'Previous', page: 'Page', picture: 'Picture', of: 'of' },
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
  kind, platform, format, account, media = [], mediaSlot, headline, caption, cta, sponsored = false, emptyText, index, onIndexChange,
}: PostPreviewProps) {
  const language = useStandardLanguage();
  const text = TEXT[language];
  const [own, setOwn] = useState(0);
  const at = Math.min(Math.max(index ?? own, 0), Math.max(media.length - 1, 0));
  const go = (next: number) => { setOwn(next); onIndexChange?.(next); };
  // A 9:16 ad runs as a story; every other ad is a feed post with its button.
  const layout = kind === 'ad' ? (format === '9:16' ? 'story' : 'feed') : kind;
  const full = layout === 'story' || layout === 'reel';
  const shape = format ?? (full ? '9:16' : layout === 'page' ? '16:9' : '4:5');
  const shown = media[at];
  const empty = !mediaSlot && !shown;
  const turning = !mediaSlot && media.length > 1;
  const Back = language === 'ar' ? ChevronRight : ChevronLeft;
  const Forward = language === 'ar' ? ChevronLeft : ChevronRight;
  return (
    <article className="standard-post" data-kind={kind} data-layout={layout} data-empty={empty || undefined} dir={standardDirection(language)}>
      <header className="standard-post__who">
        <span className="standard-post__avatar" aria-hidden="true">
          {account.avatarUrl ? <img src={account.avatarUrl} alt="" /> : <span>{[...account.name.trim()][0] ?? ''}</span>}
        </span>
        <span className="standard-post__names">
          <bdi className="standard-post__name">{account.name}</bdi>
          {(sponsored || account.handle) && (
            <span className="standard-post__under">{sponsored ? text.sponsored : <bdi dir="ltr">@{account.handle!.replace(/^@/, '')}</bdi>}</span>
          )}
        </span>
        {platform && <PlatformMark platform={platform} size={24} named />}
      </header>
      <div className="standard-post__media" style={{ '--post-ratio': RATIO[shape] } as CSSProperties}>
        {mediaSlot}
        {!mediaSlot && shown?.type === 'video' && <PreviewVideo key={shown.url} media={shown} />}
        {!mediaSlot && shown?.type === 'image' && <img src={shown.url} alt={shown.alt} decoding="async" />}
        {empty && (
          <div className="standard-post__empty">
            {headline ? <strong dir="auto">{headline}</strong> : <ImageIcon aria-hidden="true" />}
            <span>{emptyText ?? text.empty}</span>
          </div>
        )}
      </div>
      {turning && (
        <div className="standard-post__pages">
          <button type="button" disabled={at === 0} aria-label={text.previous} onClick={() => go(at - 1)}><Back aria-hidden="true" /></button>
          <span role="status">{layout === 'document' ? text.page : text.picture} <bdi>{at + 1}</bdi> {text.of} <bdi>{media.length}</bdi></span>
          <button type="button" disabled={at === media.length - 1} aria-label={text.next} onClick={() => go(at + 1)}><Forward aria-hidden="true" /></button>
        </div>
      )}
      <div className="standard-post__icons" aria-hidden="true"><Heart /><MessageCircle /><Send /><Bookmark /></div>
      {(caption || cta || (headline && !empty)) && (
        <div className="standard-post__words">
          {headline && !empty && <strong className="standard-post__headline" dir="auto">{headline}</strong>}
          {caption && <p className="standard-post__caption" dir="auto">{caption}</p>}
          {cta && <span className="standard-post__cta">{cta}</span>}
        </div>
      )}
    </article>
  );
}
