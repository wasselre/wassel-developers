/**
 * What the platforms' own screens share beyond parts.tsx: the signs the apps use, the full-screen video layout with its
 * column of actions, and the room a feed post leaves for its words. Everything is drawn here; nothing is downloaded.
 */
import type { CSSProperties, ReactNode } from 'react';
import { PlatformMark, type PlatformKey } from '../PlatformMark';
import { at, Avatar, HomeBar, inside, number, PHONE, Shape, type Box, type ScreenFacts } from './parts';
import './platforms.css';

const SIGNS = {
  bubble: <path d="M12 3C6.300 3 2 6.700 2 11.400c0 2.700 1.400 5 3.700 6.500V22l4.300-2.500c.7.100 1.300.2 2 .2 5.700 0 10-3.700 10-8.300S17.700 3 12 3z" />,
  arrow: <path d="M13.500 4L22 11.500 13.500 19v-4.600C8 14.300 4.600 16 2 20c.6-6.200 4.500-11.200 11.500-11.600z" />,
  thumb: <path d="M7.500 10.500V20.500H3.500V10.500zM7.500 10.500L11.700 3c1.700 0 2.700 1.300 2.400 2.900L13.400 9.500h5.200c1.500 0 2.500 1.400 2.100 2.800l-1.800 6.300a2.600 2.600 0 0 1-2.500 1.900H7.500" />,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 2.700 4 5.700 4 9s-1 6.300-4 9c-3-2.700-4-5.700-4-9s1-6.300 4-9z" /></>,
  people: <><circle cx="8.500" cy="8" r="3.500" /><path d="M2 20c0-4 2.600-6 6.500-6s6.500 2 6.500 6z" /><circle cx="17" cy="9" r="2.600" /><path d="M17 14c3 0 5 1.600 5 5h-4" /></>,
  bell: <path d="M6 16.500V10.500a6 6 0 0 1 12 0v6l2 2H4zM10 21.500h4" />,
  person: <><circle cx="12" cy="8" r="4.300" /><path d="M4 21c0-4.400 3.400-6.500 8-6.500s8 2.100 8 6.500z" /></>,
  shop: <path d="M4.500 11.500V20.500h15v-9M3 7l1.800-3.500h14.400L21 7v1.500a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM9.500 20.500V15h5v5.500" />,
  play: <><rect x="2.500" y="4.500" width="19" height="15" rx="3.500" /><path className="pf-hole" d="M10 8.500l5.500 3.500-5.500 3.500z" /></>,
  messenger: <><path d="M12 3c-5.200 0-9 3.700-9 8.500 0 2.600 1.200 4.800 3 6.300V21l3-1.600c1 .3 2 .4 3 .4 5.200 0 9-3.700 9-8.400S17.200 3 12 3z" /><path d="M7.300 13.500l3.200-3.600 3 2.500 3.300-2.500" /></>,
  bars: <path d="M4 20v-6M9.300 20V9M14.600 20v-8M20 20V4" />,
  reply: <path d="M9.800 3.500h4.400a7.600 7.600 0 0 1 0 15.200H12V22C6.500 19.500 2 17 2 11.200a7.700 7.700 0 0 1 7.800-7.700z" />,
  case: <><rect x="2.500" y="7.500" width="19" height="12.500" rx="2" /><path d="M8.500 7.500V5A1.500 1.500 0 0 1 10 3.500h4A1.500 1.500 0 0 1 15.500 5v2.500M2.500 13h19" /></>,
  mail: <><rect x="2.500" y="4.500" width="19" height="15" rx="2.500" /><path d="M3 7l9 6.500L21 7" /></>,
  compass: <><circle cx="12" cy="12" r="9" /><path d="M15.800 8.200l-2.300 5.300-5.300 2.300 2.300-5.300z" /></>,
  note: <><path d="M9 18V5.500L20 3v12.500" /><circle cx="6.300" cy="18" r="2.700" /><circle cx="17.300" cy="15.500" r="2.700" /></>,
  pin: <><path d="M12 21.500C7.500 16.500 5 13 5 9.800a7 7 0 0 1 14 0c0 3.200-2.500 6.700-7 11.700z" /><circle className="pf-hole" cx="12" cy="9.800" r="2.500" /></>,
  shorts: <><path d="M14.200 2.800L6 7.200a4.300 4.300 0 0 0 .5 7.800l-.8.500a4.200 4.200 0 0 0 4 7.400l8.300-4.400a4.300 4.300 0 0 0-.5-7.800l.8-.5a4.200 4.200 0 0 0-4.100-7.400z" /><path className="pf-hole" d="M10.300 9.300v5.400l4.700-2.700z" /></>,
  shelf: <><rect x="3" y="9.500" width="18" height="11.500" rx="2.500" /><path d="M5.500 6h13M8 2.800h8M10.500 12.500v5.500l4.500-2.800z" /></>,
  lines: <path d="M3.500 6h17M3.500 12h17M3.500 18h17" />,
  up: <path d="M5 15.500l7-7 7 7" />,
  orbit: <><circle cx="12" cy="12" r="8" /><path d="M4 20.500L20 3.500" /></>,
  mic: <><rect x="9" y="2.500" width="6" height="11.500" rx="3" /><path d="M5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21.500" /></>,
  chat: <path d="M4 3.500h16A1.500 1.500 0 0 1 21.500 5v11a1.500 1.500 0 0 1-1.500 1.500H9.500L5 21.500v-4H4A1.500 1.500 0 0 1 2.500 16V5A1.500 1.500 0 0 1 4 3.500z" />,
  add: <path d="M12 4.500v15M4.500 12h15" />,
  grid: <path d="M4 4h5v5H4zM15 4h5v5h-5zM4 15h5v5H4zM15 15h5v5h-5z" />,
  live: <><rect x="2.500" y="7" width="19" height="13" rx="3" /><path d="M8 3l4 4 4-4" /></>,
} as const;
export type SignName = keyof typeof SIGNS;

export function Sign({ name, size = 24, filled = false, width = 2, flip = false, down = false }: { name: SignName; size?: number; filled?: boolean; width?: number; flip?: boolean; down?: boolean }) {
  return (
    <svg className="drawn-shape" style={flip || down ? { transform: `${flip ? 'scaleX(-1)' : ''}${down ? ' rotate(180deg)' : ''}`.trim() } : undefined} viewBox="0 0 24 24" width={size} height={size} fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" focusable="false">{SIGNS[name]}</svg>
  );
}

/** The platform's own mark, from PlatformMark, without its tile. */
export function Mark({ platform, size }: { platform: PlatformKey; size: number }) {
  return <span className="pf-mark" style={{ width: size, height: size }}><PlatformMark platform={platform} size={24} /></span>;
}

/** Words over a video stand above its player's controls, which keep their real 76 px however small the phone is. */
export const above = (bottom: number, facts: ScreenFacts, controls = 76) => (facts.video ? `calc(${bottom}px + ${controls}px / var(--post-scale, 0.6))` : bottom);
/** «@waha.homes», or the account's name when the page gave no handle. */
export const tagName = (facts: ScreenFacts) => (facts.handle ? <bdi dir="ltr">@{facts.handle}</bdi> : <bdi>{facts.name}</bdi>);
/** Upright enough to fill a phone: 9:16, and for a video 3:4 too, whose words would find no room under it. */
export const isTall = (facts: ScreenFacts) => facts.ratio <= (facts.video ? 0.78 : 0.7);
/** A word, or the real number in its place once there is one. */
export const orNumber = (value: number | undefined, word: string) => (value ? <bdi>{number(value)}</bdi> : word);

/** A soft fill in the picture's own colours behind a picture that does not fill its frame. */
export function Behind({ facts, box }: { facts: ScreenFacts; box: Box }) {
  if (facts.empty) return null;
  return <div className="pf-behind" style={at(box)}>{facts.still && <i style={{ backgroundImage: `url("${facts.still}")` }} />}</div>;
}

/** The room the words take under a picture that is not upright: more with an ad's headline and button. */
const wordsRoom = (facts: ScreenFacts) => (facts.cta ? 245 : 170);
/** Under the app's own top line on the phone. */
const TOP = 96;
/**
 * Where a picture that is not upright starts: in the middle of the room above the words, as in the apps. A video goes
 * down only as far as leaves the column of actions its room under the player's controls (270 px in its small size).
 */
const startOf = (facts: ScreenFacts, foot: number, h: number) => TOP + Math.max(0, Math.min((foot - TOP - wordsRoom(facts) - h) / 2, facts.video ? foot - TOP - h - 280 : Infinity));
/**
 * A full-screen video or picture on the phone. A 9:16 one is as wide as the screen and stands on the menu bar, with a
 * soft continuation above it; any other shape lies whole on black, above the words.
 */
export function tallPhone(facts: ScreenFacts, bar: number): { media: Box; under: ReactNode; arrows: Box } {
  const foot = PHONE.height - bar, h = Math.min(390 / facts.ratio, foot), w = h * facts.ratio;
  const media = { x: (390 - w) / 2, y: isTall(facts) ? foot - h : startOf(facts, foot, h), w, h };
  return {
    media, under: isTall(facts) && facts.still ? <div className="pf-fill" style={{ height: media.y + 80, backgroundImage: `url("${facts.still}")` }} /> : undefined,
    // Under a picture's headline and above the column of actions, so our own arrows never lie on either.
    arrows: { x: 0, y: Math.min(305, media.y + h / 2 - 45), w: 390, h: 90 },
  };
}
/** The soft dark over the picture that keeps the app's white words readable: at the top and, above all, at the bottom. */
export function Shades({ facts, bar = 0, top = true }: { facts: ScreenFacts; bar?: number; top?: boolean }) {
  if (!isTall(facts) && facts.video) return null;
  return <>{top && isTall(facts) && <div className="pf-dusk" />}<div className="pf-shade" data-video={facts.video || undefined} style={{ bottom: tallFoot(bar, facts) }} /></>;
}
/** Where the words start from the bottom: above a full-screen video's controls, or on the black under any other shape. */
export const tallFoot = (bottom: number, facts: ScreenFacts) => (isTall(facts) ? above(bottom, facts) : bottom);
/**
 * A video that is not upright lies whole on the phone, with the words under it. Its actions stand there too,
 * smaller when there is little room; beside a 4:5 one there is none, so they stand on the video, above its controls.
 */
export function tallSide(facts: ScreenFacts, bar: number): { style: CSSProperties; className: string } {
  const h = 390 / facts.ratio, foot = PHONE.height - bar, end = startOf(facts, foot, h) + h, room = foot - end;
  if (isTall(facts) || !facts.video || room > 390) return { style: { bottom: tallFoot(bar + 12, facts) }, className: '' };
  return { style: { bottom: room > 270 ? bar + 8 : above(PHONE.height - end, facts) }, className: 'pf-side--small' };
}
/** Under a 4:5 video the words keep to what matters: no place and no sound. */
export const tallWords = (facts: ScreenFacts) => `pf-words${!isTall(facts) && facts.video && facts.ratio < 0.95 ? ' pf-words--small' : ''}`;

/** The same on the web: one upright card in the middle, with the picture whole inside it. */
export function tallCard(facts: ScreenFacts, space: Box): { card: Box; media: Box } {
  if (isTall(facts)) { const card = { ...inside(space, facts.ratio), round: 14 }; return { card, media: card }; }
  const room = space.h - wordsRoom(facts), wide = Math.min(space.w, Math.max(space.h * 9 / 16, Math.min(500, room * facts.ratio)));
  const w = Math.min(wide, room * facts.ratio), h = w / facts.ratio, y = (room - h) / 2;
  const card = { x: space.x + (space.w - wide) / 2, y: space.y, w: wide, h: space.h, round: 14 };
  return { card, media: { x: space.x + (space.w - w) / 2, y: space.y + y, w, h, round: y < 14 && w === wide ? 14 : 0 } };
}

export interface SideItem { icon: ReactNode; word: string; value?: number }
/** The column of actions beside a full-screen video. */
export function Side({ items, children, before, className = '', style }: { items: SideItem[]; children?: ReactNode; before?: ReactNode; className?: string; style?: CSSProperties }) {
  return <div className={`pf-side ${className}`.trim()} style={style}>{before}{items.map((item) => <span key={item.word}><i>{item.icon}</i><b>{orNumber(item.value, item.word)}</b></span>)}{children}</div>;
}

export interface Tab { icon: ReactNode; word?: string; on?: boolean }
/** The app's menu along the bottom of the phone. */
export function Tabs({ items, className = '' }: { items: Tab[]; className?: string }) {
  return <div className={`pf-tabs ${className}`.trim()}>{items.map((item, key) => <span key={key} data-on={item.on || undefined}>{item.icon}{item.word && <b>{item.word}</b>}</span>)}<HomeBar /></div>;
}

/** The thin lines over a story, one for each picture. */
export function Progress({ facts }: { facts: ScreenFacts }) {
  return <div className="pf-progress">{Array.from({ length: Math.max(1, Math.min(facts.count, 8)) }, (_, key) => <i key={key}><b style={{ width: key < facts.at ? '100%' : key === facts.at ? '40%' : 0 }} /></i>)}</div>;
}
export function Count({ facts, style }: { facts: ScreenFacts; style: CSSProperties }) {
  return facts.count > 1 ? <span className="drawn-count" style={style}><bdi dir="ltr">{facts.at + 1}/{facts.count}</bdi></span> : null;
}
/** The next post, only as grey shapes. */
export const Next = () => <div className="drawn-next"><i /><b /><span /></div>;
/** A menu or a list beside the post on the web, only as grey shapes: no name is made up. */
export const Blank = ({ rows, round = true }: { rows: number; round?: boolean }) => <div className="pf-blank" data-round={round || undefined}>{Array.from({ length: rows }, (_, key) => <span key={key}><i /><b style={{ width: `${62 - (key * 17) % 30}%` }} /></span>)}</div>;

/** How many lines these words take at about this many letters a line. Kept a little generous, so nothing is cut early. */
const linesOf = (text: string, letters: number) => text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / letters)), 0);
export interface FeedPlan { lines: number; y: number; shown: number }
/**
 * A feed post whose words stand above its picture. It must fit between `from` and `to`: first its words are counted, then
 * as many of the app's own bars (`bars`, in order) as still fit are kept, as if the feed had been scrolled a little.
 */
export function planFeed(facts: ScreenFacts, plan: { from: number; to: number; bars: number[]; head: number; picture: number; foot: number; letters: number; max?: number; title?: boolean; line?: number }): FeedPlan {
  const line = plan.line ?? 20, title = plan.title ? line + 2 : 0;
  const free = plan.to - plan.from - plan.head - plan.picture - plan.foot - title;
  const lines = facts.caption ? Math.max(1, Math.min(plan.max ?? 3, linesOf(facts.caption, plan.letters), Math.floor((free - 10) / line))) : 0;
  const words = title + (lines ? lines * line + 10 : title ? 10 : 0);
  let left = free + title - words, shown = 0, top = plan.from;
  for (const bar of plan.bars) { if (left < bar) break; left -= bar; top += bar; shown += 1; }
  return { lines, y: top + plan.head + words, shown };
}

export { Avatar, Shape };
