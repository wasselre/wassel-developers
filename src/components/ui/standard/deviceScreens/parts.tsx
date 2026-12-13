/**
 * What every drawn app screen shares: the canvas's measures, the phone's status bar and home bar, the browser window,
 * and the small pictures. A phone's screen is drawn 390 px wide and a laptop's 1,180 px wide, then scaled as one piece
 * (PostPreview), so the words keep a real phone's proportions at any size. Everything here is drawing: hidden from
 * screen readers, which get PostPreview's one description instead.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import './deviceScreens.css';

export const PHONE = { width: 390, height: 849 } as const;
export const LAPTOP = { width: 1180, height: 762 } as const;
/** The browser's tabs and address line on the laptop. */
export const BROWSER = 88;

export interface PostNumbers { likes?: number; comments?: number; reposts?: number; shares?: number; saves?: number; views?: number }

/** One comment; `byAccount` is the account's own answer, under the comment before it. */
export interface ScreenComment { name: string; text: string; when?: string; byAccount?: boolean; avatarUrl?: string }

/** Everything a drawn screen may say. Nothing is added to it: what the page did not give is left out or said to be empty. */
export interface ScreenFacts {
  ar: boolean;
  view: 'phone' | 'laptop';
  layout: 'feed' | 'story' | 'reel' | 'document' | 'page';
  /** The app's name on its own bar; none when the page named no platform. */
  app: string;
  name: string;
  handle?: string;
  avatarUrl?: string;
  place?: string;
  sponsored: boolean;
  headline?: string;
  caption?: string;
  cta?: string;
  /** Width ÷ height of the picture. */
  ratio: number;
  empty: boolean;
  emptyText: string;
  video: boolean;
  /** A still of the picture itself, for the soft fill above a full-screen one. */
  still?: string;
  pages: string[];
  at: number;
  count: number;
  stats?: PostNumbers;
  /** The post is out: its date, ready to show. */
  published?: string;
  /** Undefined: the page does not follow comments. */
  comments?: readonly ScreenComment[];
  /** The comments are open over the post. */
  commentsOpen: boolean;
}
export interface Box { x: number; y: number; w: number; h: number; round?: number }
export interface DrawnScreen {
  /** Where the real picture or video lies on the canvas. */
  media: Box;
  under?: ReactNode;
  over: ReactNode;
  /** The app's own background. */
  back: string;
  /** Where our own arrows turn the pages; on the picture's edges when left out. */
  arrows?: Box;
}

export const WORDS = {
  ar: {
    now: 'الآن', more: 'المزيد', sponsored: 'مُموّل', first: 'كن أول من', likeThis: 'يُعجب بهذا', likes: 'إعجاب', noComments: 'لا توجد تعليقات بعد.', start: 'ابدأ المحادثة.',
    addComment: 'إضافة تعليق…', post: 'نشر', follow: 'متابعة', audio: 'الصوت الأصلي', like: 'إعجاب', comment: 'تعليق', repost: 'إعادة نشر', send: 'إرسال', sendMessage: 'إرسال رسالة…',
    home: 'الرئيسية', search: 'بحث', reels: 'ريلز', messages: 'الرسائل', notifications: 'الإشعارات', create: 'إنشاء', profile: 'الملف الشخصي', comments: 'التعليقات', reply: 'رد', author: 'صاحب المنشور', done: 'تم',
  },
  en: {
    now: 'Just now', more: 'more', sponsored: 'Sponsored', first: 'Be the first to', likeThis: 'like this', likes: 'likes', noComments: 'No comments yet.', start: 'Start the conversation.',
    addComment: 'Add a comment…', post: 'Post', follow: 'Follow', audio: 'Original audio', like: 'Like', comment: 'Comment', repost: 'Repost', send: 'Send', sendMessage: 'Send message…',
    home: 'Home', search: 'Search', reels: 'Reels', messages: 'Messages', notifications: 'Notifications', create: 'Create', profile: 'Profile', comments: 'Comments', reply: 'Reply', author: 'Author', done: 'Done',
  },
} as const;

/**
 * When the post says it was posted: its date once it is out, «الآن» while it is only a preview. A sponsored post says
 * nothing: the apps write only «مُموّل» there, and an ad's real start may not be known.
 */
export const when = (facts: ScreenFacts) => (facts.sponsored ? null : facts.published ?? WORDS[facts.ar ? 'ar' : 'en'].now);
/** Whether the app may say there is none of it yet. For a post that is out, only a real 0 says so; unknown says nothing. */
export const knownNone = (facts: ScreenFacts, key: keyof PostNumbers) => (facts.published ? facts.stats?.[key] === 0 : !facts.stats?.[key]);

const SHAPES = {
  heart: <path d="M12 20.500S3 15 3 8.700A4.700 4.700 0 0 1 12 6.600 4.700 4.700 0 0 1 21 8.700C21 15 12 20.500 12 20.500z" />,
  comment: <path d="M20.700 17A9.500 9.500 0 1 0 17 20.700L21.500 21.500z" />,
  send: <path d="M21.500 3L2.500 8.500l8 4.500zM21.500 3l-8.500 18-2.500-8z" />,
  save: <path d="M19 21l-7-6-7 6V3.500h14z" />,
  repost: <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />,
  home: <path d="M3 10.500L12 3l9 7.500V21h-6v-6H9v6H3z" />,
  search: <><circle cx="11" cy="11" r="7.500" /><path d="M21 21l-4.500-4.500" /></>,
  plus: <><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M12 8v8M8 12h8" /></>,
  reel: <><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M3 8.500h18M8.500 3l3 5.500M14.500 3l3 5.500M10 12.200l5 2.800-5 2.800z" /></>,
  down: <path d="M6 9l6 6 6-6" />,
  camera: <><path d="M3 8h4l2-3h6l2 3h4v12H3z" /><circle cx="12" cy="13.500" r="4" /></>,
  back: <path d="M15 5l-7 7 7 7" />,
  forward: <path d="M9 5l7 7-7 7" />,
  reload: <path d="M20 12a8 8 0 1 1-2.500-5.800M20 3v4h-4" />,
  share: <path d="M12 15V3.500M8 7l4-4 4 4M6 11H4.500v10h15V11H18" />,
  close: <path d="M5 5l14 14M19 5L5 19" />,
  picture: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="1.600" /><path d="M3.500 17.500l5-4.500 4 3.500 3.500-3 4.500 4" /></>,
  lock: <><rect x="5.500" y="11" width="13" height="9" rx="2" /><path d="M8.500 11V8a3.500 3.500 0 0 1 7 0v3" /></>,
  tabs: <><rect x="3.500" y="7.500" width="13" height="13" rx="3" /><path d="M7.500 7.500v-1a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-1" /></>,
  open: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 4 19V8a1.500 1.500 0 0 1 1.500-1.500H10" />,
  phone: <path d="M5 3.500h4l1.700 4.700-2.300 1.700a12 12 0 0 0 5.700 5.700l1.700-2.300 4.700 1.700v4a1.800 1.800 0 0 1-2 1.800A17 17 0 0 1 3.200 5.500 1.800 1.800 0 0 1 5 3.500z" />,
  camcorder: <><rect x="2.500" y="6" width="13" height="12" rx="3" /><path d="M15.500 10.500l6-3.500v10l-6-3.500" /></>,
  reply: <path d="M10 5l-6 6 6 6M4 11h9a7 7 0 0 1 7 7v1" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2.500" /><path d="M16 8V6.500A2.500 2.500 0 0 0 13.500 4h-7A2.500 2.500 0 0 0 4 6.500v7A2.500 2.500 0 0 0 6.500 16H8" /></>,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  play: <><circle cx="12" cy="12" r="9" /><path d="M10 8.500l5.500 3.500-5.500 3.500z" /></>,
  file: <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" />,
  pin: <><path d="M12 21s7-6.500 7-11.500a7 7 0 0 0-14 0C5 14.500 12 21 12 21z" /><circle cx="12" cy="9.500" r="2.500" /></>,
  add: <path d="M12 4.500v15M4.500 12h15" />,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14.500a5 5 0 0 0 8 0M9 9.500h.01M15 9.500h.01" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3" /></>,
  book: <path d="M12 6.500C10 5 6.500 4.500 3 5v14c3.500-.5 7 0 9 1.500 2-1.500 5.500-2 9-1.500V5c-3.500-.5-7 0-9 1.500zM12 6.500v14" />,
} as const;
export type ShapeName = keyof typeof SHAPES;

export function Shape({ name, size = 24, filled = false, width = 2, flip = false }: { name: ShapeName; size?: number; filled?: boolean; width?: number; flip?: boolean }) {
  return (
    <svg className={flip ? 'drawn-shape drawn-shape--flip' : 'drawn-shape'} viewBox="0 0 24 24" width={size} height={size} fill={filled ? 'currentColor' : 'none'} stroke="currentColor"
      strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" focusable="false">{SHAPES[name]}</svg>
  );
}
export function Dots({ size = 20 }: { size?: number }) {
  return <svg className="drawn-shape" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" focusable="false"><circle cx="5" cy="12" r="1.800" /><circle cx="12" cy="12" r="1.800" /><circle cx="19" cy="12" r="1.800" /></svg>;
}

/** The account's own picture, or its first letter. */
export function Avatar({ facts, size, ring = false }: { facts: Pick<ScreenFacts, 'name' | 'avatarUrl'>; size: number; ring?: boolean }) {
  const face = (
    <span className="drawn-avatar" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {facts.avatarUrl ? <img src={facts.avatarUrl} alt="" /> : [...facts.name.trim()][0]?.toUpperCase() ?? ''}
    </span>
  );
  return ring ? <span className="drawn-ring"><span>{face}</span></span> : face;
}

/** The phone's own line at the top: the time, the signal, Wi-Fi and the battery. Not mirrored, as the island is not. */
export function StatusBar() {
  return (
    <div className="drawn-status" dir="ltr">
      <span>9:41</span>
      <span>
        <svg width="18" height="12" fill="currentColor" focusable="false"><rect y="8" width="3" height="4" rx="1" /><rect x="5" y="5.500" width="3" height="6.500" rx="1" /><rect x="10" y="3" width="3" height="9" rx="1" /><rect x="15" width="3" height="12" rx="1" /></svg>
        <svg width="17" height="12" viewBox="0 0 17 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" focusable="false"><path d="M1.500 4.200a10 10 0 0 1 14 0M4 7a6.500 6.500 0 0 1 9 0" /><circle cx="8.500" cy="10" r=".8" fill="currentColor" /></svg>
        <svg width="27" height="13" focusable="false"><rect x=".5" y=".5" width="22" height="12" rx="3.500" fill="none" stroke="currentColor" opacity=".5" /><rect x="2" y="2" width="17" height="9" rx="2" fill="currentColor" /><rect x="24" y="4.500" width="2" height="4" rx="1" fill="currentColor" opacity=".5" /></svg>
      </span>
    </div>
  );
}
export const HomeBar = () => <i className="drawn-homebar" />;

/** A browser window around a site, for the laptop. */
export function Browser({ title, address }: { title: string; address: string }) {
  return (
    <div className="drawn-browser" dir="ltr">
      <div className="drawn-browser__tabs"><span className="drawn-browser__lights"><i /><i /><i /></span><span className="drawn-browser__tab"><bdi>{title}</bdi></span></div>
      <div className="drawn-browser__bar"><Shape name="back" size={18} /><span className="drawn-browser__off"><Shape name="forward" size={18} /></span><Shape name="reload" size={17} /><span className="drawn-browser__address">{address}</span></div>
    </div>
  );
}

/** Words with their #tags in the app's link colour. */
function Tagged({ text }: { text: string }) {
  return <>{text.split(/(#[\p{L}\p{N}_]+)/u).map((part, at) => (part.startsWith('#') && part.length > 1 ? <span key={at} className="drawn-tag">{part}</span> : part))}</>;
}
/** A caption in whole lines. Longer than its lines, it ends in «…» with the app's «more» beside it. */
export function Caption({ by, text, lines, more }: { by?: string; text: string; lines: number; more: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => { const node = ref.current; if (node) setCut(node.scrollHeight > node.clientHeight + 2); }, [text, by, lines]);
  return (
    <div className="drawn-caption">
      <p ref={ref} dir="auto" style={{ WebkitLineClamp: lines } as CSSProperties}>{by && <><bdi className="drawn-strong">{by}</bdi> </>}<Tagged text={text} /></p>
      {cut && <span className="drawn-more">{more}</span>}
    </div>
  );
}

/** Which picture of several, as small dots: seven at most, as the apps do. */
export function PageDots({ at, count }: { at: number; count: number }) {
  if (count < 2) return null;
  const shown = Math.min(count, 7), on = count <= 7 ? at : Math.round((at / (count - 1)) * 6);
  return <span className="drawn-dots">{Array.from({ length: shown }, (_, key) => <i key={key} data-on={key === on || undefined} />)}</span>;
}

/** Where the picture will be, while there is none. */
export function NoPicture({ facts, box }: { facts: ScreenFacts; box: Box }) {
  if (!facts.empty) return null;
  // A low box (a wide picture) takes smaller words, and only as many lines as fit: a long title ends in "…".
  const low = box.h < 230, lines = Math.max(1, Math.min(4, Math.floor(low ? (box.h - 104) / 27 : (box.h - 144) / 32.4)));
  return (
    <div className="drawn-empty" data-low={low || undefined} style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
      <Shape name="picture" size={40} width={1.5} />
      {facts.headline && <strong dir="auto" style={{ WebkitLineClamp: lines }}>{facts.headline}</strong>}
      <span>{facts.emptyText}</span>
    </div>
  );
}

export const at = (box: Partial<Box> & { bottom?: number }): CSSProperties => ({ position: 'absolute', right: 'auto', left: box.x ?? 0, top: box.bottom === undefined ? box.y ?? 0 : undefined, bottom: box.bottom, width: box.w, height: box.h });
/** The largest box of this shape inside a space, in its middle. */
export const inside = (space: Box, ratio: number): Box => {
  const w = Math.min(space.w, space.h * ratio), h = w / ratio;
  return { x: space.x + (space.w - w) / 2, y: space.y + (space.h - h) / 2, w, h };
};
export const number = (value: number) => new Intl.NumberFormat('en-US', value >= 10000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(value);
