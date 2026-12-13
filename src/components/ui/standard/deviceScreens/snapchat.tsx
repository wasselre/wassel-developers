/** Snapchat on a phone and on the web: the story and the ad in its full-screen viewer, and a Reel on Spotlight. */
import type { CSSProperties } from 'react';
import { at, Avatar, BROWSER, Browser, Caption, Dots, HomeBar, LAPTOP, NoPicture, PHONE, Shape, StatusBar, when, type Box, type DrawnScreen, type ScreenFacts } from './parts';
import { above, isTall, Mark, Progress, Shades, Side, Sign, Tabs, tallCard, tallFoot, tallPhone, tallSide, tallWords, type SideItem } from './shared';

const WORDS = {
  ar: { ad: 'إعلان', more: 'المزيد', chat: 'إرسال دردشة', like: 'إعجاب', comment: 'تعليق', share: 'مشاركة', subscribe: 'اشتراك', sound: 'الصوت الأصلي', spotlight: 'منصّة الأضواء', following: 'متابَع', stories: 'القصص', chats: 'دردشة', lenses: 'عدسات Lens', app: 'سناب شات', openApp: 'فتح في سناب شات' },
  en: { ad: 'Ad', more: 'more', chat: 'Send a chat', like: 'Like', comment: 'Comment', share: 'Share', subscribe: 'Subscribe', sound: 'Original sound', spotlight: 'Spotlight', following: 'Following', stories: 'Stories', chats: 'Chat', lenses: 'Lenses', app: 'Snapchat', openApp: 'Open in Snapchat' },
} as const;
const wordsOf = (facts: ScreenFacts) => WORDS[facts.ar ? 'ar' : 'en'];

/** A story's picture: 9:16 fills the viewer, any other shape lies whole in its middle. */
function inViewer(facts: ScreenFacts, viewer: Box): Box {
  if (isTall(facts)) return viewer;
  const h = viewer.w / facts.ratio;
  return { x: viewer.x, y: viewer.y + (viewer.h - h) / 2, w: viewer.w, h };
}
function Top({ facts, style, web = false }: { facts: ScreenFacts; style: CSSProperties; web?: boolean }) {
  const words = wordsOf(facts);
  return (
    <div className="sc-top" style={style}>
      <Progress facts={facts} />
      <div><Avatar facts={facts} size={web ? 32 : 36} /><span><bdi className="drawn-strong drawn-line">{facts.name}</bdi><small className="drawn-line">{facts.sponsored ? <><em>{words.ad}</em>{facts.headline && !facts.empty && <span dir="auto">{facts.headline}</span>}</> : when(facts)}</small></span><Dots size={22} />{!web && <Shape name="close" size={24} />}</div>
    </div>
  );
}
/** Words on a Snap: one dark band across the picture. */
function Band({ facts, style }: { facts: ScreenFacts; style: CSSProperties }) {
  const title = facts.headline && !facts.sponsored && !facts.empty;
  if (!title && !facts.caption) return null;
  return <div className="sc-band" style={style}>{title && <b className="drawn-line" dir="auto">{facts.headline}</b>}{facts.caption && <Caption text={facts.caption} lines={2} more={wordsOf(facts).more} />}</div>;
}
const Foot = ({ facts }: { facts: ScreenFacts }) => (facts.cta
  ? <span className="sc-cta"><Sign name="up" size={20} width={3} /><b>{facts.cta}</b></span>
  : <><i><Shape name="camera" size={21} /></i><span className="sc-chat">{wordsOf(facts).chat}</span><i><Shape name="heart" size={21} /></i><i><Sign name="arrow" size={21} flip={facts.ar} /></i></>);

function phoneStory(facts: ScreenFacts): DrawnScreen {
  const viewer: Box = { x: 0, y: 50, w: 390, h: 390 * 16 / 9, round: 14 }, media = inViewer(facts, viewer), foot = PHONE.height - viewer.y - viewer.h;
  return {
    media, back: '#000000',
    over: <div className="drawn-dark sc">
      <StatusBar />
      <NoPicture facts={facts} box={media} />
      <Top facts={facts} style={at({ y: viewer.y, w: 390 })} />
      <Band facts={facts} style={{ ...at({ w: 390 }), top: undefined, bottom: isTall(facts) ? above(foot + 40, facts) : foot + 30 }} />
      <div className="sc-foot" style={at({ y: viewer.y + viewer.h, w: 390 })}><Foot facts={facts} /></div>
      <HomeBar />
    </div>,
  };
}

function items(facts: ScreenFacts, size: number): SideItem[] {
  const words = wordsOf(facts), stats = facts.stats;
  return [{ icon: <Shape name="heart" size={size} filled width={0} />, word: words.like, value: stats?.likes }, { icon: <Sign name="chat" size={size} filled width={0} />, word: words.comment, value: stats?.comments }, { icon: <Sign name="arrow" size={size} filled width={0} flip={facts.ar} />, word: words.share, value: stats?.shares }];
}
function Told({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts);
  return (
    <>
      <span className="sc-who"><Avatar facts={facts} size={36} /><bdi className="drawn-strong drawn-line">{facts.name}</bdi>{facts.sponsored ? <em>{words.ad}</em> : <i>{words.subscribe}</i>}</span>
      {facts.headline && !facts.empty && <b className="drawn-line" dir="auto">{facts.headline}</b>}
      {facts.caption && <Caption text={facts.caption} lines={2} more={words.more} />}
      {facts.cta && <span className="sc-button">{facts.cta}</span>}
      <span className="sc-sound"><Sign name="note" size={13} filled />{words.sound}</span>
    </>
  );
}
function phoneSpotlight(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), bar = 72, screen = tallPhone(facts, bar), side = tallSide(facts, bar);
  return {
    ...screen, back: '#000000',
    over: <div className="drawn-dark sc pf-tall">
      <NoPicture facts={facts} box={screen.media} />
      <Shades facts={facts} bar={bar} />
      <StatusBar />
      <div className="sc-heads"><i><Shape name="search" size={20} width={2.600} /></i><span><b>{words.following}</b><b data-on>{words.spotlight}</b></span><i><Dots size={20} /></i></div>
      <Side {...side} items={items(facts, 31)} />
      <div className={tallWords(facts)} style={{ bottom: tallFoot(bar + 12, facts) }}><Told facts={facts} /></div>
      <Tabs className="sc-tabs" items={[{ icon: <Sign name="pin" size={27} /> }, { icon: <Sign name="chat" size={27} /> }, { icon: <Shape name="camera" size={27} /> }, { icon: <Sign name="people" size={27} /> }, { icon: <Sign name="play" size={27} filled />, on: true }]} />
    </div>,
  };
}

function web(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), spotlight = facts.layout === 'reel', top = BROWSER + 60;
  const space = { x: 0, y: top + 14, w: LAPTOP.width, h: LAPTOP.height - top - (spotlight ? 28 : facts.cta ? 100 : 78) };
  const story: Box = { x: (LAPTOP.width - space.h * 9 / 16) / 2, y: space.y, w: space.h * 9 / 16, h: space.h, round: 14 };
  const { card, media } = spotlight ? tallCard(facts, space) : { card: story, media: inViewer(facts, story) };
  return {
    media, back: '#121212', under: media === card ? undefined : <div className="pf-card" style={at(card)} />,
    over: <div className="drawn-dark sc">
      <Browser title={words.app} address={`snapchat.com/${facts.handle ? `@${facts.handle}` : ''}`} />
      <div className="sc-bar"><span className="sc-logo"><Mark platform="snapchat" size={30} /></span>{[words.stories, words.spotlight, words.chats, words.lenses].map((word, key) => <b key={word} data-on={key === (spotlight ? 1 : 0) || undefined}>{word}</b>)}<span className="sc-open">{words.openApp}</span></div>
      <NoPicture facts={facts} box={media} />
      {spotlight
        ? <><div className="pf-incard" style={at(card)}><Shades facts={facts} top={false} /><div className="pf-words pf-words--web" style={{ bottom: tallFoot(16, facts) }}><Told facts={facts} /></div></div>
          <Side className="pf-side--web sc-side" style={{ bottom: 34, left: facts.ar ? card.x - 80 : card.x + card.w + 16 }} items={items(facts, 22)} /></>
        : <><Top facts={facts} style={at({ x: card.x, y: card.y, w: card.w })} web /><Band facts={facts} style={{ ...at({ x: card.x, w: card.w }), top: undefined, bottom: isTall(facts) ? above(LAPTOP.height - card.y - card.h + 24, facts) : LAPTOP.height - card.y - card.h + 8 }} />
          <div className="sc-foot" style={at({ x: card.x - 10, y: card.y + card.h, w: card.w + 20 })}><Foot facts={facts} /></div></>}
    </div>,
  };
}
export const snapchat = (facts: ScreenFacts): DrawnScreen => (facts.view === 'laptop' ? web(facts) : facts.layout === 'reel' ? phoneSpotlight(facts) : phoneStory(facts));
