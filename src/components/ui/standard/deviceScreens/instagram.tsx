/**
 * Instagram on a phone and on the web: the feed post, the sponsored post, the story and the Reel. Approved by Saad, 13 Dec 2026.
 * A platform whose own screens are not drawn yet gets the same post in a neutral app: its name on top, and none of
 * Instagram's title, ring, menu or web address, so no platform is drawn as another one.
 */
import type { CSSProperties } from 'react';
import {
  at, Avatar, BROWSER, Browser, Caption, Dots, HomeBar, inside, knownNone, LAPTOP, NoPicture, number, PageDots, PHONE, Shape, StatusBar, when, WORDS,
  type Box, type DrawnScreen, type ScreenFacts, type ShapeName,
} from './parts';

const isInstagram = (facts: ScreenFacts) => facts.app === 'Instagram';
const handleOf = (facts: ScreenFacts) => facts.handle ?? facts.name;
/** Words over a video stand above its player's controls, which keep their real 76 px however small the phone is. */
const above = (bottom: number, facts: ScreenFacts, controls = 76) => (facts.video ? `calc(${bottom}px + ${controls}px / var(--post-scale, 0.6))` : bottom);
const Wordmark = ({ facts }: { facts: ScreenFacts }) => <span className={isInstagram(facts) ? 'ig-word' : 'ig-word ig-word--plain'} dir="ltr">{facts.app}</span>;

function Who({ facts, ring = true }: { facts: ScreenFacts; ring?: boolean }) {
  const under = facts.sponsored ? WORDS[facts.ar ? 'ar' : 'en'].sponsored : facts.place;
  return (
    <div className="ig-who">
      <Avatar facts={facts} size={30} ring={ring && isInstagram(facts)} />
      <span className="ig-who__names"><bdi className="drawn-strong">{handleOf(facts)}</bdi>{under && <small>{under}</small>}</span>
      <Dots />
    </div>
  );
}
function Likes({ facts }: { facts: ScreenFacts }) {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  if (!facts.stats?.likes && !knownNone(facts, 'likes')) return null;
  return facts.stats?.likes
    ? <div className="drawn-strong">{number(facts.stats.likes)} {words.likes}</div>
    : <div>{words.first} <b className="drawn-strong">{words.likeThis}</b></div>;
}
function Act({ name, value }: { name: ShapeName; value?: number }) {
  return <span className="ig-act"><Shape name={name} />{value ? <b>{number(value)}</b> : null}</span>;
}
function TabBar({ facts, on }: { facts: ScreenFacts; on: 'home' | 'reel' }) {
  if (!isInstagram(facts)) return <div className="ig-tabs"><HomeBar /></div>;
  return (
    <div className="ig-tabs"><Shape name="home" size={25} filled={on === 'home'} /><Shape name="search" size={25} /><Shape name="plus" size={25} /><Shape name="reel" size={25} /><Avatar facts={facts} size={25} /><HomeBar /></div>
  );
}
/** Other accounts' stories, only as grey circles: nobody is made up. */
const Stories = () => <div className="ig-stories">{[0, 1, 2, 3, 4].map((key) => <span key={key}><i /><b /></span>)}</div>;
function Button({ facts }: { facts: ScreenFacts }) {
  if (!facts.cta) return null;
  return <div className="ig-cta">{facts.headline && !facts.empty && <span dir="auto">{facts.headline}</span>}<b>{facts.cta}<Shape name="forward" size={14} flip={facts.ar} /></b></div>;
}

const FACES = ['#7f8c9b', '#a8846c', '#6f9080', '#8c7fa0'];
/** The comments themselves: real ones, or the page's sample. */
function Comments({ facts }: { facts: ScreenFacts }) {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  if (!facts.comments?.length && !knownNone(facts, 'comments')) return <div className="ig-none" />;
  if (!facts.comments?.length) return <div className="ig-none"><b>{words.noComments}</b><span>{words.start}</span></div>;
  return (
    <div className="ig-comments">{facts.comments.map((comment, key) => {
      const name = comment.byAccount ? handleOf(facts) : comment.name;
      return (
        <div key={key} className={comment.byAccount ? 'ig-comment ig-comment--answer' : 'ig-comment'} style={{ '--face': FACES[key % FACES.length] } as CSSProperties}>
          <span className={comment.byAccount ? undefined : 'ig-face'}><Avatar facts={comment.byAccount ? facts : { name, avatarUrl: comment.avatarUrl }} size={comment.byAccount ? 26 : 34} /></span>
          <div><small><bdi className="drawn-strong">{name}</bdi>{comment.byAccount && <> · {words.author}</>} <i>{comment.when}</i></small><p dir="auto">{comment.text}</p><small>{words.reply}</small></div>
          <Shape name="heart" size={15} />
        </div>
      );
    })}</div>
  );
}
/** On a phone the comments rise over the post in the app's own sheet. */
function CommentsSheet({ facts }: { facts: ScreenFacts }) {
  if (!facts.commentsOpen) return null;
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  return (
    <div className="ig-sheet-back"><div className="ig-sheet">
      <i className="ig-sheet__grip" />
      <div className="ig-sheet__title">{words.comments}<Shape name="send" size={21} /></div>
      <Comments facts={facts} />
      <div className="ig-sheet__foot"><div dir="ltr">{['❤️', '🙌', '🔥', '👏', '😢', '😍', '😮', '😂'].map((face) => <span key={face}>{face}</span>)}</div><div><Avatar facts={facts} size={34} /><span>{words.addComment}</span></div></div>
      <HomeBar />
    </div></div>
  );
}

function phoneFeed(facts: ScreenFacts): DrawnScreen {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  // Instagram shows a feed picture between 1.91:1 and 4:5; a taller one is shown whole inside 4:5.
  const h = 390 / Math.max(facts.ratio, 0.8), room = PHONE.height - 62 - 146 - h - (facts.cta ? 44 : 0) - 124;
  const stories = isInstagram(facts) && room >= 94, top = stories ? 240 : 146;
  const media = { x: 0, y: top, w: 390, h };
  return {
    media, back: '#ffffff',
    over: <>
      <StatusBar />
      <div className="ig-top"><span><Wordmark facts={facts} />{isInstagram(facts) && <Shape name="down" size={14} />}</span>{isInstagram(facts) && <span><Shape name="heart" /><Shape name="send" /></span>}</div>
      {stories && <Stories />}
      <Who facts={facts} />
      <div style={{ height: h }} />
      <NoPicture facts={facts} box={media} />
      {facts.count > 1 && <span className="drawn-count" style={{ top: top + 12 }}><bdi dir="ltr">{facts.at + 1}/{facts.count}</bdi></span>}
      <Button facts={facts} />
      <div className="ig-actions"><Act name="heart" value={facts.stats?.likes} /><Act name="comment" value={facts.stats?.comments} /><Act name="repost" value={facts.stats?.reposts} /><Act name="send" value={facts.stats?.shares} /><PageDots at={facts.at} count={facts.count} /><Shape name="save" /></div>
      <div className="ig-words">
        <Likes facts={facts} />
        {facts.headline && !facts.empty && !facts.cta && <div className="drawn-strong drawn-line" dir="auto">{facts.headline}</div>}
        {facts.caption && <Caption by={handleOf(facts)} text={facts.caption} lines={2} more={words.more} />}
        {when(facts) && <small>{when(facts)}</small>}
      </div>
      {room > 60 && <div className="drawn-next"><i /><b /><span /></div>}
      <TabBar facts={facts} on="home" />
      <CommentsSheet facts={facts} />
    </>,
  };
}

function phoneStory(facts: ScreenFacts): DrawnScreen {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  const media: Box = { x: 0, y: 50, w: 390, h: 390 * 16 / 9, round: 10 };
  return {
    media, back: '#000000',
    over: <div className="drawn-dark">
      <StatusBar />
      <NoPicture facts={facts} box={media} />
      <div className="ig-story-top" style={{ top: 50 }}>
        <div className="ig-progress">{Array.from({ length: Math.max(1, Math.min(facts.count, 8)) }, (_, key) => <i key={key}><b style={{ width: key < facts.at ? '100%' : key === facts.at ? '40%' : 0 }} /></i>)}</div>
        <div className="ig-who"><Avatar facts={facts} size={32} /><span className="ig-who__names"><span><bdi className="drawn-strong">{handleOf(facts)}</bdi> {when(facts) && <small>{when(facts)}</small>}</span>{(facts.sponsored || facts.place) && <small>{facts.sponsored ? words.sponsored : facts.place}</small>}</span><Dots /><Shape name="close" size={22} /></div>
      </div>
      <div className="ig-story-foot" style={{ top: 50 + media.h }}>
        {facts.cta ? <span className="ig-story-cta">{facts.headline && !facts.empty && <span dir="auto">{facts.headline}</span>}<b>{facts.cta}</b></span>
          : <><span className="ig-reply">{words.sendMessage}</span><Shape name="heart" size={26} /><Shape name="send" size={26} /></>}
      </div>
      {!facts.empty && (facts.caption || (facts.headline && !facts.cta)) && <div className="ig-story-words" style={{ bottom: above(PHONE.height - 50 - media.h + 16, facts) }}>{facts.headline && !facts.cta && <div className="drawn-strong drawn-line" dir="auto">{facts.headline}</div>}{facts.caption && <Caption text={facts.caption} lines={2} more={words.more} />}</div>}
      <HomeBar />
    </div>,
  };
}

function ReelWords({ facts }: { facts: ScreenFacts }) {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  return (
    <>
      <div className="ig-reel-who"><Avatar facts={facts} size={32} /><bdi className="drawn-strong">{handleOf(facts)}</bdi><span>{words.follow}</span></div>
      {facts.sponsored && <small>{words.sponsored}</small>}
      {facts.headline && !facts.empty && <div className="drawn-strong drawn-line" dir="auto">{facts.headline}</div>}
      {facts.caption && <Caption text={facts.caption} lines={2} more={words.more} />}
      {facts.cta && <div className="ig-reel-cta">{facts.cta}</div>}
      <div className="ig-chips"><span>♪ {words.audio}</span>{facts.place && <span><bdi>{facts.place}</bdi></span>}</div>
    </>
  );
}
function ReelActions({ facts }: { facts: ScreenFacts }) {
  const words = WORDS[facts.ar ? 'ar' : 'en'], stats = facts.stats;
  const items: [ShapeName, string, number | undefined][] = [['heart', words.like, stats?.likes], ['comment', words.comment, stats?.comments], ['repost', words.repost, stats?.reposts], ['send', words.send, stats?.shares]];
  return <>{items.map(([name, word, value]) => <span key={name}><Shape name={name} size={28} />{value ? number(value) : word}</span>)}<Dots />{facts.still && <img src={facts.still} alt="" />}</>;
}
function phoneReel(facts: ScreenFacts): DrawnScreen {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  // The whole 9:16 picture stands on the menu bar; what is left above it carries a soft continuation and the app's title.
  const h = 390 * 16 / 9, media = { x: 0, y: PHONE.height - 62 - h, w: 390, h };
  return {
    media, back: '#000000',
    under: facts.still ? <div className="ig-reel-fill" style={{ height: media.y + 50, backgroundImage: `url("${facts.still}")` }} /> : undefined,
    over: <div className="drawn-dark">
      <NoPicture facts={facts} box={media} />
      <div className="ig-reel-dusk" /><div className="ig-reel-shade" data-video={facts.video || undefined} style={{ bottom: above(62, facts, 64) }} />
      <StatusBar />
      <div className="ig-reel-top"><span>{isInstagram(facts) ? words.reels : facts.app}</span>{isInstagram(facts) && <Shape name="camera" size={26} />}</div>
      <div className="ig-reel-side" style={{ bottom: above(88, facts) }}><ReelActions facts={facts} /></div>
      <div className="ig-reel-words" style={{ bottom: above(78, facts) }}><ReelWords facts={facts} /></div>
      <div className="ig-reel-line"><i /></div>
      <TabBar facts={facts} on="reel" />
      <CommentsSheet facts={facts} />
    </div>,
  };
}

function SideMenu({ facts, on }: { facts: ScreenFacts; on: 'home' | 'reel' }) {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  if (!isInstagram(facts)) return <div className="ig-side"><Wordmark facts={facts} /></div>;
  const items: [ShapeName, string][] = [['home', words.home], ['search', words.search], ['reel', words.reels], ['send', words.messages], ['heart', words.notifications], ['plus', words.create]];
  return (
    <div className="ig-side"><Wordmark facts={facts} />{items.map(([name, word]) => <span key={name} data-on={name === on || undefined}><Shape name={name} size={22} filled={name === on && on === 'home'} />{word}</span>)}<span><Avatar facts={facts} size={22} />{words.profile}</span></div>
  );
}
const siteOf = (facts: ScreenFacts) => (isInstagram(facts) ? `instagram.com/${facts.handle ?? ''}` : facts.app || facts.name);

function laptopFeed(facts: ScreenFacts): DrawnScreen {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  const h = Math.min(600, Math.max(470, 540 / facts.ratio)), w = Math.round(Math.min(540, Math.max(300, h * facts.ratio)));
  const total = w + 400, left = (LAPTOP.width - 200 - total) / 2, y = BROWSER + (LAPTOP.height - BROWSER - h) / 2;
  // The site's menu is on the reading side, so in Arabic the card and its picture start from the right.
  const x = facts.ar ? LAPTOP.width - 200 - left - w : 200 + left;
  const media = { x, y, w, h };
  return {
    media, back: '#fafafa',
    over: <>
      <Browser title={facts.app || facts.name} address={siteOf(facts)} />
      <SideMenu facts={facts} on="home" />
      <div className="ig-card" style={{ ...at({ x: facts.ar ? x - 400 : x, y, w: total, h }) }} />
      <NoPicture facts={facts} box={media} />
      {facts.count > 1 && <span className="ig-card-dots" style={at({ x, y: y + h - 22, w })}><PageDots at={facts.at} count={facts.count} /></span>}
      <div className="ig-talk" style={at({ x: facts.ar ? x - 400 : x + w, y, w: 400, h })}>
        <Who facts={facts} />
        <div className="ig-talk__words"><Avatar facts={facts} size={30} /><div>{facts.headline && !facts.empty && <div className="drawn-strong" dir="auto">{facts.headline}</div>}{facts.caption && <Caption by={handleOf(facts)} text={facts.caption} lines={h < 520 ? 4 : 7} more={words.more} />}{when(facts) && <small>{when(facts)}</small>}</div></div>
        <div className="ig-talk__none">{facts.comments?.length || knownNone(facts, 'comments') ? <Comments facts={facts} /> : null}</div>
        {facts.cta && <div className="ig-cta"><b>{facts.cta}<Shape name="forward" size={14} flip={facts.ar} /></b></div>}
        <div className="ig-talk__acts"><div className="ig-actions"><Act name="heart" value={facts.stats?.likes} /><Act name="comment" value={facts.stats?.comments} /><Act name="send" value={facts.stats?.shares} /><Shape name="save" /></div><Likes facts={facts} /></div>
        <div className="ig-talk__add"><span>{words.addComment}</span><b>{words.post}</b></div>
      </div>
    </>,
  };
}

function laptopStory(facts: ScreenFacts): DrawnScreen {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  const media: Box = { ...inside({ x: 0, y: BROWSER + 14, w: LAPTOP.width, h: 590 }, 9 / 16), round: 10 };
  return {
    media, back: '#1a1a1a',
    over: <div className="drawn-dark">
      <Browser title={facts.app || facts.name} address={siteOf(facts)} />
      <div className="ig-story-logo"><Wordmark facts={facts} /><Shape name="close" size={26} /></div>
      <NoPicture facts={facts} box={media} />
      <div className="ig-story-top ig-story-top--web" style={{ top: media.y, left: media.x, width: media.w }}>
        <div className="ig-progress">{Array.from({ length: Math.max(1, Math.min(facts.count, 8)) }, (_, key) => <i key={key}><b style={{ width: key < facts.at ? '100%' : key === facts.at ? '40%' : 0 }} /></i>)}</div>
        <div className="ig-who"><Avatar facts={facts} size={30} /><span className="ig-who__names"><span><bdi className="drawn-strong">{handleOf(facts)}</bdi> {when(facts) && <small>{when(facts)}</small>}</span>{facts.sponsored && <small>{words.sponsored}</small>}</span><Dots /></div>
      </div>
      <div className="ig-story-foot" style={{ ...at({ x: media.x, y: media.y + media.h, w: media.w }), paddingInline: 0 }}>
        {facts.cta ? <span className="ig-story-cta"><b>{facts.cta}</b></span> : <><span className="ig-reply">{words.sendMessage}</span><Shape name="heart" size={24} /><Shape name="send" size={24} /></>}
      </div>
      {!facts.empty && (facts.headline || facts.caption) && <div className="ig-beside" style={{ top: 330, insetInlineStart: 60 }}>{facts.headline && <div className="drawn-strong" dir="auto">{facts.headline}</div>}{facts.caption && <Caption text={facts.caption} lines={5} more={words.more} />}</div>}
    </div>,
  };
}

function laptopReel(facts: ScreenFacts): DrawnScreen {
  const space = { x: facts.ar ? 0 : 200, y: BROWSER + 20, w: LAPTOP.width - 200, h: LAPTOP.height - BROWSER - 40 };
  const media: Box = { ...inside(space, 9 / 16), round: 8 };
  return {
    media, back: '#ffffff',
    over: <>
      <Browser title={facts.app || facts.name} address={siteOf(facts)} />
      <SideMenu facts={facts} on="reel" />
      <NoPicture facts={facts} box={media} />
      <div className="drawn-dark ig-reel-card" style={at(media)}><div className="ig-reel-shade" style={{ bottom: above(0, facts, 64) }} /><div className="ig-reel-words ig-reel-words--web" style={{ bottom: above(14, facts) }}><ReelWords facts={facts} /></div></div>
      <div className="ig-reel-side ig-reel-side--web" style={{ bottom: 30, left: facts.ar ? media.x - 92 : media.x + media.w + 12 }}><ReelActions facts={facts} /></div>
    </>,
  };
}

export function instagram(facts: ScreenFacts): DrawnScreen {
  if (facts.view === 'laptop') return facts.layout === 'story' ? laptopStory(facts) : facts.layout === 'reel' ? laptopReel(facts) : laptopFeed(facts);
  return facts.layout === 'story' ? phoneStory(facts) : facts.layout === 'reel' ? phoneReel(facts) : phoneFeed(facts);
}
