/** X on a phone and on the web: a post and an ad in the timeline. A story or a Reel runs there as a post. */
import { at, Avatar, BROWSER, Browser, Caption, Dots, LAPTOP, NoPicture, number, PHONE, Shape, StatusBar, when, type Box, type DrawnScreen, type ScreenFacts } from './parts';
import { Blank, Count, Mark, planFeed, Sign, Tabs, type SignName } from './shared';

const WORDS = {
  ar: { forYou: 'لك', following: 'أتابعهم', ad: 'إعلان', more: 'عرض المزيد', home: 'الرئيسية', explore: 'استكشف', bell: 'التنبيهات', messages: 'الرسائل', saved: 'العلامات المرجعية', profile: 'الملف الشخصي', post: 'نشر', search: 'بحث', from: 'من' },
  en: { forYou: 'For you', following: 'Following', ad: 'Ad', more: 'Show more', home: 'Home', explore: 'Explore', bell: 'Notifications', messages: 'Messages', saved: 'Bookmarks', profile: 'Profile', post: 'Post', search: 'Search', from: 'From' },
} as const;
const wordsOf = (facts: ScreenFacts) => WORDS[facts.ar ? 'ar' : 'en'];
const hasStrip = (facts: ScreenFacts) => Boolean(facts.cta || (facts.sponsored && facts.headline));
const titled = (facts: ScreenFacts) => Boolean(facts.headline && !facts.empty && !hasStrip(facts));

/** Name, @handle and time on one line; the name gives way last. */
function Head({ facts, lines }: { facts: ScreenFacts; lines: number }) {
  const words = wordsOf(facts);
  return (
    <div className="xx-head">
      <Avatar facts={facts} size={40} />
      <div>
        <div className="xx-name"><bdi className="drawn-line">{facts.name}</bdi><small>{facts.handle && <bdi dir="ltr">@{facts.handle}</bdi>}{when(facts) && <span>· {when(facts)}</span>}</small>{facts.sponsored && <em>{words.ad}</em>}<Sign name="orbit" size={17} /><Dots size={18} /></div>
        {(lines > 0 || titled(facts)) && <div className="xx-text">{titled(facts) && <b className="drawn-line" dir="auto">{facts.headline}</b>}{facts.caption && lines > 0 && <Caption text={facts.caption} lines={lines} more={words.more} />}</div>}
      </div>
    </div>
  );
}
function Below({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts), stats = facts.stats;
  const act = (icon: JSX.Element, value?: number) => <span>{icon}{value ? <bdi>{number(value)}</bdi> : null}</span>;
  return (
    <>
      {hasStrip(facts) && <div className="xx-strip"><span>{facts.headline && !facts.empty && <b dir="auto" className="drawn-line">{facts.headline}</b>}<small className="drawn-line">{words.from} <bdi>{facts.name}</bdi></small></span>{facts.cta && <i>{facts.cta}</i>}</div>}
      <div className="xx-acts">{act(<Sign name="reply" size={18} width={1.800} />, stats?.comments)}{act(<Shape name="repost" size={18} width={1.800} />, stats?.reposts)}{act(<Shape name="heart" size={18} width={1.800} />, stats?.likes)}{act(<Sign name="bars" size={18} width={1.800} />, stats?.views)}<span><Shape name="save" size={18} width={1.800} /><Shape name="share" size={18} width={1.800} /></span></div>
    </>
  );
}
/** The picture in its own shape, rounded, no taller than the timeline lets it be. */
const shape = (facts: ScreenFacts, w: number, tallest: number) => { const h = Math.min(w / facts.ratio, tallest); return { w: Math.min(w, h * facts.ratio), h }; };
const footOf = (facts: ScreenFacts) => (hasStrip(facts) ? 64 : 0) + 42;

function phone(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), room = 306, { w, h } = shape(facts, room, room / 0.75 - (hasStrip(facts) ? 12 : 0));
  const plan = planFeed(facts, { from: 54, to: PHONE.height - 72, bars: [44, 44], head: 36, picture: h, foot: footOf(facts), letters: 40, max: 4, title: titled(facts) });
  const media: Box = { x: facts.ar ? PHONE.width - 68 - w : 68, y: plan.y, w, h, round: 16 };
  return {
    media, back: '#ffffff',
    over: <div className="xx">
      <StatusBar />
      <div className="xx-top"><span className="pf-someone" /><Mark platform="x" size={24} /><span /></div>
      <div className="xx-heads"><span data-on>{words.forYou}</span><span>{words.following}</span></div>
      <div className="xx-above" style={at({ w: 390, bottom: PHONE.height - media.y })}><Head facts={facts} lines={plan.lines} /></div>
      <NoPicture facts={facts} box={media} />
      <i className="xx-edge" style={at(media)} />
      {!facts.video && <Count facts={facts} style={{ top: media.y + h - 36, ...(facts.ar ? { left: media.x + 10 } : { left: media.x + w - 50 }), right: 'auto' }} />}
      <div className="xx-below" style={at({ x: facts.ar ? 16 : 68, y: media.y + h, w: room })}><Below facts={facts} /></div>
      <div className="xx-after" style={at({ y: media.y + h + footOf(facts), w: 390 })}><Blank rows={1} /></div>
      {/* The app puts this button away while the timeline moves; here, whenever the post reaches down to it. */}
      {media.y + h + footOf(facts) < 705 && <i className="xx-write"><Sign name="add" size={25} width={2.400} /></i>}
      <Tabs className="xx-tabs" items={[{ icon: <Shape name="home" size={26} filled />, on: true }, { icon: <Shape name="search" size={26} /> }, { icon: <Sign name="orbit" size={26} /> }, { icon: <Sign name="bell" size={26} /> }, { icon: <Sign name="mail" size={26} /> }]} />
    </div>,
  };
}

function web(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), column = 560, x = facts.ar ? LAPTOP.width - 250 - column : 250, room = column - 84, top = BROWSER + 50, to = LAPTOP.height - 8;
  const lines = facts.caption ? 50 : 0, still = shape(facts, room, to - top - 40 - lines - (titled(facts) ? 24 : 0) - footOf(facts)), h = still.h;
  // A tall video keeps dark sides, so its player is wide enough to show the play button.
  const w = facts.video ? Math.max(still.w, Math.min(room, h * 0.8)) : still.w;
  const plan = planFeed(facts, { from: top, to, bars: [], head: 38, picture: h, foot: footOf(facts), letters: 58, max: 2, title: titled(facts) });
  const media: Box = { x: facts.ar ? x + column - 68 - w : x + 68, y: plan.y, w, h, round: 16 };
  const menu: [SignName | 'home' | 'search' | 'save', string][] = [['home', words.home], ['search', words.explore], ['bell', words.bell], ['mail', words.messages], ['save', words.saved], ['person', words.profile]];
  return {
    media, back: '#ffffff',
    over: <div className="xx">
      <Browser title="X" address={`x.com/${facts.handle ?? ''}`} />
      <div className="xx-menu"><Mark platform="x" size={28} />{menu.map(([name, word]) => <span key={word} data-on={name === 'home' || undefined}>{name === 'home' || name === 'search' || name === 'save' ? <Shape name={name} size={25} filled={name === 'home'} /> : <Sign name={name} size={25} />}{word}</span>)}<b>{words.post}</b></div>
      <div className="xx-column" style={at({ x, y: BROWSER, w: column, h: LAPTOP.height - BROWSER })} />
      <div className="xx-heads xx-heads--web" style={at({ x, y: BROWSER, w: column, h: 50 })}><span data-on>{words.forYou}</span><span>{words.following}</span></div>
      <div className="xx-above" style={at({ x, w: column, bottom: LAPTOP.height - media.y })}><Head facts={facts} lines={plan.lines} /></div>
      <NoPicture facts={facts} box={media} />
      <i className="xx-edge" style={at(media)} />
      {!facts.video && <Count facts={facts} style={{ top: media.y + h - 36, left: facts.ar ? media.x + 10 : media.x + w - 50, right: 'auto' }} />}
      <div className="xx-below" style={at({ x: facts.ar ? x + 16 : x + 68, y: media.y + h, w: room })}><Below facts={facts} /></div>
      <div className="xx-aside"><span><Shape name="search" size={18} />{words.search}</span><div><Blank rows={5} /></div></div>
    </div>,
  };
}
export const xApp = (facts: ScreenFacts): DrawnScreen => (facts.view === 'laptop' ? web(facts) : phone(facts));
