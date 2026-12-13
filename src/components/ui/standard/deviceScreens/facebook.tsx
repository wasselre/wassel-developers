/** Facebook on a phone and on the web: the feed post, the sponsored post, the story and the Reel. `meta` is drawn as Facebook. */
import type { CSSProperties } from 'react';
import { at, Avatar, BROWSER, Browser, Caption, Dots, HomeBar, LAPTOP, NoPicture, number, PageDots, PHONE, Shape, StatusBar, when, type Box, type DrawnScreen, type ScreenFacts } from './parts';
import { above, Behind, Blank, Count, Mark, Next, planFeed, Progress, Shades, Side, Sign, Tabs, tallCard, tallFoot, tallPhone, tallSide, tallWords, type SideItem } from './shared';

const WORDS = {
  ar: { home: 'الرئيسية', reels: 'ريلز', friends: 'الأصدقاء', shop: 'Marketplace', bell: 'الإشعارات', menu: 'القائمة', mind: 'بمَ تفكر؟', sponsored: 'مُموَّل', inPlace: 'في', more: 'عرض المزيد', like: 'أعجبني', comment: 'تعليق', share: 'مشاركة', follow: 'متابعة', comments: 'تعليق', shares: 'مشاركة', search: 'البحث في فيسبوك', stories: 'القصص', message: 'إرسال رسالة…', sound: 'الصوت الأصلي', groups: 'المجموعات', feeds: 'الموجز' },
  en: { home: 'Home', reels: 'Reels', friends: 'Friends', shop: 'Marketplace', bell: 'Notifications', menu: 'Menu', mind: 'What’s on your mind?', sponsored: 'Sponsored', inPlace: 'is in', more: 'See more', like: 'Like', comment: 'Comment', share: 'Share', follow: 'Follow', comments: 'comments', shares: 'shares', search: 'Search Facebook', stories: 'Stories', message: 'Send message…', sound: 'Original audio', groups: 'Groups', feeds: 'Feeds' },
} as const;
const wordsOf = (facts: ScreenFacts) => WORDS[facts.ar ? 'ar' : 'en'];

function Who({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts);
  return (
    <div className="fb-who">
      <Avatar facts={facts} size={40} />
      <span><span className="drawn-line"><bdi className="drawn-strong">{facts.name}</bdi>{facts.place && !facts.sponsored && <> {words.inPlace} <bdi className="drawn-strong">{facts.place}</bdi></>}</span>
        <small>{facts.sponsored ? words.sponsored : when(facts)} · <Sign name="globe" size={12} /></small></span>
      <Dots size={22} /><Shape name="close" size={20} />
    </div>
  );
}
/** The grey strip under an ad's picture: the page's name, the headline and the button. */
const hasStrip = (facts: ScreenFacts) => Boolean(facts.cta || (facts.sponsored && facts.headline));
function Strip({ facts }: { facts: ScreenFacts }) {
  if (!hasStrip(facts)) return null;
  return <div className="fb-strip"><span><small className="drawn-line"><bdi>{facts.name}</bdi></small>{facts.headline && !facts.empty && <b dir="auto">{facts.headline}</b>}</span>{facts.cta && <i>{facts.cta}</i>}</div>;
}
const hasTold = (facts: ScreenFacts) => Boolean(facts.stats?.likes || facts.stats?.comments || facts.stats?.shares);
function Told({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts), stats = facts.stats;
  if (!hasTold(facts)) return null;
  return (
    <div className="fb-told">
      {stats?.likes ? <span className="fb-likes"><i><Sign name="thumb" size={11} filled width={1} /></i><bdi>{number(stats.likes)}</bdi></span> : <span />}
      <span>{[stats?.comments && `${number(stats.comments)} ${words.comments}`, stats?.shares && `${number(stats.shares)} ${words.shares}`].filter(Boolean).join(' · ')}</span>
    </div>
  );
}
function Acts({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts);
  return <div className="fb-acts"><span><Sign name="thumb" size={20} width={1.800} />{words.like}</span><span><Sign name="bubble" size={20} width={1.800} />{words.comment}</span><span><Sign name="arrow" size={20} width={1.800} flip={facts.ar} />{words.share}</span></div>;
}
/** The account's line and its words, standing on the picture's top edge. */
function Above({ facts, lines }: { facts: ScreenFacts; lines: number }) {
  return (
    <>
      <Who facts={facts} />
      {(lines > 0 || titled(facts)) && <div className="fb-text">{titled(facts) && <b className="drawn-line" dir="auto">{facts.headline}</b>}{facts.caption && lines > 0 && <Caption text={facts.caption} lines={lines} more={wordsOf(facts).more} />}</div>}
    </>
  );
}
const titled = (facts: ScreenFacts) => Boolean(facts.headline && !facts.empty && !hasStrip(facts));

function phoneFeed(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), h = 390 / Math.max(facts.ratio, 0.8), foot = (hasStrip(facts) ? 64 : 0) + (hasTold(facts) ? 30 : 0) + 44;
  const plan = planFeed(facts, { from: 54, to: PHONE.height - 72, bars: [44, 56], head: 64, picture: h, foot, letters: 46, title: titled(facts) });
  const media = { x: 0, y: plan.y, w: 390, h };
  return {
    media, back: '#ffffff', under: facts.ratio < 0.8 ? <Behind facts={facts} box={media} /> : undefined,
    over: <div className="fb">
      <StatusBar />
      {plan.shown > 0 && <div className="fb-top"><b dir="ltr">facebook</b><span><Sign name="add" size={24} width={2.400} /><Shape name="search" size={23} width={2.400} /><Sign name="messenger" size={24} /></span></div>}
      {plan.shown > 1 && <div className="fb-mind"><span className="pf-someone" /><span>{words.mind}</span><Shape name="picture" size={22} /></div>}
      <div className="fb-above" style={{ ...at({ w: 390, bottom: PHONE.height - media.y }) }}><Above facts={facts} lines={plan.lines} /></div>
      <NoPicture facts={facts} box={media} />
      <Count facts={facts} style={{ top: media.y + 12 }} />
      <div style={at({ y: media.y + h, w: 390 })}><Strip facts={facts} /><Told facts={facts} /><Acts facts={facts} /><div className="fb-band" /><Next /></div>
      <Tabs className="fb-tabs" items={[{ icon: <Shape name="home" size={24} filled />, word: words.home, on: true }, { icon: <Sign name="play" size={24} />, word: words.reels }, { icon: <Sign name="people" size={24} />, word: words.friends }, { icon: <Sign name="shop" size={24} />, word: words.shop }, { icon: <Sign name="bell" size={24} />, word: words.bell }]} />
    </div>,
  };
}

function StoryTop({ facts, style }: { facts: ScreenFacts; style: CSSProperties }) {
  const words = wordsOf(facts);
  return <div className="fb-story-top" style={style}><Progress facts={facts} /><div className="fb-who"><Avatar facts={facts} size={38} /><span><bdi className="drawn-strong drawn-line">{facts.name}</bdi><small>{facts.sponsored ? words.sponsored : when(facts)} · <Sign name="globe" size={11} /></small></span><Dots size={22} /><Shape name="close" size={24} /></div></div>;
}
/** The quick reactions beside the reply: a like, a heart, a laugh and a wow, drawn here. */
const Faces = () => (
  <svg className="fb-faces" width="124" height="28" viewBox="0 0 124 28" strokeLinecap="round" strokeLinejoin="round" focusable="false">
    <circle cx="14" cy="14" r="13" fill="#0866ff" /><path d="M9.500 13v7H7v-7zM9.500 13l3-5.500c1.300 0 2 1 1.700 2.200l-.7 2.500h4.200c1 0 1.700 1 1.400 2l-1.200 4.200a2 2 0 0 1-1.900 1.600H9.500" fill="#ffffff" />
    <circle cx="46" cy="14" r="13" fill="#f33e58" /><path d="M46 20.500c-4-3-6.500-5.200-6.500-8a3.400 3.400 0 0 1 6.500-1.400 3.400 3.400 0 0 1 6.500 1.400c0 2.800-2.500 5-6.500 8z" fill="#ffffff" />
    <circle cx="78" cy="14" r="13" fill="#f7b125" /><path d="M71.500 9l3.500 2-3.500 2M84.500 9L81 11l3.500 2" fill="none" stroke="#4b2d0b" strokeWidth="1.700" /><path d="M71.500 15.500h13a6.500 6.500 0 0 1-13 0z" fill="#4b2d0b" />
    <circle cx="110" cy="14" r="13" fill="#f7b125" /><circle cx="105.500" cy="11" r="1.800" fill="#4b2d0b" /><circle cx="114.500" cy="11" r="1.800" fill="#4b2d0b" /><ellipse cx="110" cy="19" rx="3" ry="4" fill="#4b2d0b" />
  </svg>
);
const StoryFoot = ({ facts }: { facts: ScreenFacts }) => (facts.cta
  ? <span className="fb-story-cta"><Sign name="up" size={18} width={2.600} /><b>{facts.cta}</b></span>
  : <><span className="fb-reply">{wordsOf(facts).message}</span><Faces /></>);
const StoryWords = ({ facts }: { facts: ScreenFacts }) => <>{facts.headline && <b className="drawn-line" dir="auto">{facts.headline}</b>}{facts.caption && <Caption text={facts.caption} lines={2} more={wordsOf(facts).more} />}</>;

function phoneStory(facts: ScreenFacts): DrawnScreen {
  const media: Box = { x: 0, y: 50, w: 390, h: 390 * 16 / 9, round: 12 };
  return {
    media, back: '#000000',
    over: <div className="drawn-dark fb">
      <StatusBar />
      <NoPicture facts={facts} box={media} />
      <StoryTop facts={facts} style={at({ y: 50, w: 390 })} />
      {!facts.empty && (facts.headline || facts.caption) && <div className="fb-story-words" style={{ bottom: above(PHONE.height - 50 - media.h + 14, facts) }}><StoryWords facts={facts} /></div>}
      <div className="fb-story-foot" style={at({ y: 50 + media.h, w: 390 })}><StoryFoot facts={facts} /></div>
      <HomeBar />
    </div>,
  };
}

function reelItems(facts: ScreenFacts, size: number): SideItem[] {
  const words = wordsOf(facts), stats = facts.stats;
  return [{ icon: <Sign name="thumb" size={size} />, word: words.like, value: stats?.likes }, { icon: <Sign name="bubble" size={size} />, word: words.comment, value: stats?.comments }, { icon: <Sign name="arrow" size={size} flip={facts.ar} />, word: words.share, value: stats?.shares }];
}
function ReelWords({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts);
  return (
    <>
      <span className="fb-reel-who"><Avatar facts={facts} size={36} /><span><bdi className="drawn-strong drawn-line">{facts.name}</bdi><small>{facts.sponsored ? words.sponsored : when(facts)} · <Sign name="globe" size={11} /></small></span><i>{words.follow}</i></span>
      {facts.headline && !facts.empty && <b className="drawn-line" dir="auto">{facts.headline}</b>}
      {facts.caption && <Caption text={facts.caption} lines={2} more={words.more} />}
      {facts.cta && <span className="fb-reel-cta">{facts.cta}</span>}
      <span className="fb-chips"><span><Sign name="note" size={12} filled />{words.sound}</span>{facts.place && <span><Sign name="pin" size={12} /><bdi>{facts.place}</bdi></span>}</span>
    </>
  );
}
function phoneReel(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), bar = 72, screen = tallPhone(facts, bar), side = tallSide(facts, bar);
  return {
    ...screen, back: '#000000',
    over: <div className="drawn-dark fb pf-tall">
      <NoPicture facts={facts} box={screen.media} />
      <Shades facts={facts} bar={bar} />
      <StatusBar />
      <div className="fb-reel-top"><b>{words.reels}</b><span><Shape name="search" size={24} width={2.400} /><Shape name="camera" size={25} /><Sign name="person" size={24} /></span></div>
      <Side {...side} items={reelItems(facts, 28)}><Dots size={24} /></Side>
      <div className={tallWords(facts)} style={{ bottom: tallFoot(bar + 12, facts) }}><ReelWords facts={facts} /></div>
      <Tabs className="fb-tabs fb-tabs--dark" items={[{ icon: <Shape name="home" size={24} />, word: words.home }, { icon: <Sign name="play" size={24} filled />, word: words.reels, on: true }, { icon: <Sign name="people" size={24} />, word: words.friends }, { icon: <Sign name="shop" size={24} />, word: words.shop }, { icon: <Sign name="bell" size={24} />, word: words.bell }]} />
    </div>,
  };
}

const Site = ({ facts }: { facts: ScreenFacts }) => <Browser title="Facebook" address={`facebook.com/${facts.handle ?? ''}`} />;
function SiteBar({ facts, on }: { facts: ScreenFacts; on: number }) {
  return (
    <div className="fb-bar">
      <span className="fb-bar__start"><span className="fb-logo"><Mark platform="facebook" size={38} /></span><span className="fb-find"><Shape name="search" size={17} />{wordsOf(facts).search}</span></span>
      <span className="fb-bar__mid">{[<Shape key="h" name="home" size={25} filled={on === 0} />, <Sign key="p" name="play" size={25} />, <Sign key="s" name="shop" size={25} />, <Sign key="g" name="people" size={25} />].map((icon, key) => <i key={key} data-on={key === on || undefined}>{icon}</i>)}</span>
      <span className="fb-bar__end"><i><Sign name="grid" size={18} filled width={1} /></i><i><Sign name="messenger" size={20} /></i><i><Sign name="bell" size={20} filled width={1} /></i><span className="pf-someone" /></span>
    </div>
  );
}
function webFeed(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), w = 500, x = (LAPTOP.width - w) / 2, top = BROWSER + 56 + 14, to = LAPTOP.height - 12;
  const foot = (hasStrip(facts) ? 64 : 0) + (hasTold(facts) ? 30 : 0) + 46;
  const asked = w / Math.max(facts.ratio, 0.8), most = to - top - 60 - foot - (facts.caption ? 50 : 0) - (titled(facts) ? 24 : 0), h = Math.min(asked, most);
  const plan = planFeed(facts, { from: top, to, bars: [70], head: 60, picture: h, foot, letters: 62, max: 2, title: titled(facts) });
  const media = { x, y: plan.y, w, h }, card = plan.shown ? top + 70 : top;
  const menu = [[<Sign name="people" size={22} />, words.friends], [<Sign name="lines" size={22} />, words.feeds], [<Sign name="person" size={22} />, words.groups], [<Sign name="shop" size={22} />, words.shop], [<Sign name="play" size={22} />, words.reels]] as const;
  return {
    media, back: '#f2f4f7',
    under: <><div className="fb-card" style={at({ x, y: card, w, h: plan.y - card + h + foot })} />{h < asked || facts.ratio < 0.8 ? <Behind facts={facts} box={media} /> : null}</>,
    over: <div className="fb">
      <Site facts={facts} /><SiteBar facts={facts} on={0} />
      <div className="fb-menu">{menu.map(([icon, word]) => <span key={word}>{icon}{word}</span>)}</div>
      <div className="fb-side"><Blank rows={7} /></div>
      {plan.shown > 0 && <div className="fb-mind fb-mind--web" style={at({ x, y: top, w, h: 58 })}><span className="pf-someone" /><span>{words.mind}</span><Shape name="picture" size={22} /></div>}
      <div className="fb-above fb-above--web" style={at({ x, w, bottom: LAPTOP.height - media.y })}><Above facts={facts} lines={plan.lines} /></div>
      <NoPicture facts={facts} box={media} />
      {facts.count > 1 && !facts.video && <span className="fb-dots" style={at({ x, y: media.y + h - 20, w })}><PageDots at={facts.at} count={facts.count} /></span>}
      <div className="fb-below" style={at({ x, y: media.y + h, w })}><Strip facts={facts} /><Told facts={facts} /><Acts facts={facts} /></div>
    </div>,
  };
}
function webStory(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), side = 290, h = 576, w = h * 9 / 16;
  const media: Box = { x: (facts.ar ? 0 : side) + (LAPTOP.width - side - w) / 2, y: BROWSER + 18, w, h, round: 12 };
  return {
    media, back: '#18191a',
    over: <div className="drawn-dark fb">
      <Site facts={facts} />
      <div className="fb-stories"><span className="fb-stories__top"><i><Shape name="close" size={20} /></i><span className="fb-logo"><Mark platform="facebook" size={38} /></span></span><h4>{words.stories}</h4><div className="fb-who" data-on><span className="fb-ring"><Avatar facts={facts} size={44} /></span><span><bdi className="drawn-strong drawn-line">{facts.name}</bdi><small>{facts.sponsored ? words.sponsored : when(facts)}</small></span></div><Blank rows={5} /></div>
      <NoPicture facts={facts} box={media} />
      <StoryTop facts={facts} style={at({ x: media.x, y: media.y, w })} />
      {!facts.empty && (facts.headline || facts.caption) && <div className="fb-story-words" style={{ left: media.x + 12, right: 'auto', width: w - 24, bottom: above(LAPTOP.height - media.y - h + 12, facts) }}><StoryWords facts={facts} /></div>}
      <div className="fb-story-foot" style={at({ x: media.x - 10, y: media.y + h, w: w + 20 })}><StoryFoot facts={facts} /></div>
    </div>,
  };
}
function webReel(facts: ScreenFacts): DrawnScreen {
  const { card, media } = tallCard(facts, { x: 200, y: BROWSER + 16, w: LAPTOP.width - 400, h: LAPTOP.height - BROWSER - 32 });
  return {
    media, back: '#18191a', under: media === card ? undefined : <div className="pf-card" style={at(card)} />,
    over: <div className="drawn-dark fb">
      <Site facts={facts} />
      <div className="fb-corner"><i><Shape name="close" size={20} /></i><span className="fb-logo"><Mark platform="facebook" size={38} /></span></div>
      <NoPicture facts={facts} box={media} />
      <div className="pf-incard" style={at(card)}><Shades facts={facts} top={false} /><div className="pf-words pf-words--web" style={{ bottom: tallFoot(16, facts) }}><ReelWords facts={facts} /></div></div>
      <Side className="pf-side--web fb-side-acts" style={{ bottom: 30, left: facts.ar ? card.x - 80 : card.x + card.w + 16 }} items={reelItems(facts, 22)}><Dots size={24} /></Side>
      <div className="pf-turn pf-turn--dark"><i><Sign name="up" size={22} /></i><i><Sign name="up" size={22} down /></i></div>
    </div>,
  };
}
export function facebook(facts: ScreenFacts): DrawnScreen {
  if (facts.view === 'laptop') return facts.layout === 'story' ? webStory(facts) : facts.layout === 'reel' ? webReel(facts) : webFeed(facts);
  return facts.layout === 'story' ? phoneStory(facts) : facts.layout === 'reel' ? phoneReel(facts) : phoneFeed(facts);
}
