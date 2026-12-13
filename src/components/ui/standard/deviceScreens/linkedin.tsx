/** LinkedIn on a phone and on the web: a company page's post and its promoted post. A story or a Reel runs there as a post. */
import { at, Avatar, BROWSER, Browser, Caption, Dots, LAPTOP, NoPicture, number, PageDots, PHONE, Shape, StatusBar, when, type DrawnScreen, type ScreenFacts } from './parts';
import { Behind, Blank, Count, Mark, Next, planFeed, Sign, Tabs } from './shared';

const WORDS = {
  ar: { search: 'بحث', promoted: 'مُروَّج', more: '…المزيد', follow: 'متابعة', like: 'إعجاب', comment: 'تعليق', repost: 'إعادة نشر', send: 'إرسال', comments: 'تعليق', reposts: 'إعادة نشر', home: 'الرئيسية', network: 'شبكتي', post: 'نشر', bell: 'الإشعارات', jobs: 'الوظائف', messages: 'الرسائل', me: 'أنا', start: 'بدء منشور' },
  en: { search: 'Search', promoted: 'Promoted', more: '…more', follow: 'Follow', like: 'Like', comment: 'Comment', repost: 'Repost', send: 'Send', comments: 'comments', reposts: 'reposts', home: 'Home', network: 'My Network', post: 'Post', bell: 'Notifications', jobs: 'Jobs', messages: 'Messaging', me: 'Me', start: 'Start a post' },
} as const;
const wordsOf = (facts: ScreenFacts) => WORDS[facts.ar ? 'ar' : 'en'];
const hasStrip = (facts: ScreenFacts) => Boolean(facts.cta || (facts.sponsored && facts.headline));
const titled = (facts: ScreenFacts) => Boolean(facts.headline && !facts.empty && !hasStrip(facts));
const hasTold = (facts: ScreenFacts) => Boolean(facts.stats?.likes || facts.stats?.comments || facts.stats?.reposts);

function Above({ facts, lines }: { facts: ScreenFacts; lines: number }) {
  const words = wordsOf(facts);
  return (
    <>
      <div className="li-who"><Avatar facts={facts} size={48} /><span><bdi className="drawn-strong drawn-line">{facts.name}</bdi><small>{facts.sponsored ? words.promoted : <>{when(facts)} · <Sign name="globe" size={12} /></>}</small></span>{!facts.sponsored && <b><Sign name="add" size={16} width={2.600} />{words.follow}</b>}<Dots size={22} /></div>
      {(lines > 0 || titled(facts)) && <div className="li-text">{titled(facts) && <b className="drawn-line" dir="auto">{facts.headline}</b>}{facts.caption && lines > 0 && <Caption text={facts.caption} lines={lines} more={words.more} />}</div>}
    </>
  );
}
function Below({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts), stats = facts.stats;
  const told = [stats?.comments && `${number(stats.comments)} ${words.comments}`, stats?.reposts && `${number(stats.reposts)} ${words.reposts}`].filter(Boolean).join(' · ');
  return (
    <>
      {hasStrip(facts) && <div className="li-strip"><span>{facts.headline && !facts.empty && <b dir="auto">{facts.headline}</b>}<small className="drawn-line"><bdi>{facts.name}</bdi></small></span>{facts.cta && <i>{facts.cta}</i>}</div>}
      {hasTold(facts) && <div className="li-told">{stats?.likes ? <span><i><Sign name="thumb" size={10} filled width={1} /></i><bdi>{number(stats.likes)}</bdi></span> : <span />}<span>{told}</span></div>}
      <div className="li-acts"><span><Sign name="thumb" size={21} width={1.800} />{words.like}</span><span><Sign name="chat" size={21} width={1.800} />{words.comment}</span><span><Shape name="repost" size={21} width={1.800} />{words.repost}</span><span><Shape name="send" size={21} width={1.800} flip={facts.ar} />{words.send}</span></div>
    </>
  );
}
const footOf = (facts: ScreenFacts, acts: number) => (hasStrip(facts) ? 62 : 0) + (hasTold(facts) ? 30 : 0) + acts;

function phone(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), h = 390 / Math.max(facts.ratio, 0.8);
  const plan = planFeed(facts, { from: 54, to: PHONE.height - 72, bars: [50], head: 70, picture: h, foot: footOf(facts, 52), letters: 48, title: titled(facts) });
  const media = { x: 0, y: plan.y, w: 390, h };
  return {
    media, back: '#ffffff', under: facts.ratio < 0.8 ? <Behind facts={facts} box={media} /> : undefined,
    over: <div className="li">
      <StatusBar />
      {plan.shown > 0 && <div className="li-top"><span className="pf-someone" /><span><Shape name="search" size={17} />{words.search}</span><Sign name="chat" size={24} filled width={0} /></div>}
      <div className="li-above" style={at({ w: 390, bottom: PHONE.height - media.y })}><Above facts={facts} lines={plan.lines} /></div>
      <NoPicture facts={facts} box={media} />
      <Count facts={facts} style={{ top: media.y + 12 }} />
      <div style={at({ y: media.y + h, w: 390 })}><Below facts={facts} /><div className="li-band" /><Next /></div>
      <Tabs className="li-tabs" items={[{ icon: <Shape name="home" size={23} filled />, word: words.home, on: true }, { icon: <Sign name="people" size={23} filled width={1} />, word: words.network }, { icon: <Shape name="plus" size={23} />, word: words.post }, { icon: <Sign name="bell" size={23} filled width={1} />, word: words.bell }, { icon: <Sign name="case" size={23} />, word: words.jobs }]} />
    </div>,
  };
}

function web(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), w = 520, x = facts.ar ? LAPTOP.width - 270 - w : 270, top = BROWSER + 52 + 16, to = LAPTOP.height - 12, foot = footOf(facts, 52);
  const asked = w / Math.max(facts.ratio, 0.8), h = Math.min(asked, to - top - 66 - foot - (facts.caption ? 50 : 0) - (titled(facts) ? 24 : 0));
  const plan = planFeed(facts, { from: top, to, bars: [72], head: 66, picture: h, foot, letters: 66, max: 2, title: titled(facts) });
  const media = { x, y: plan.y, w, h }, card = plan.shown ? top + 72 : top;
  const menu = [[<Shape name="home" size={22} filled />, words.home], [<Sign name="people" size={22} filled width={1} />, words.network], [<Sign name="case" size={22} />, words.jobs], [<Sign name="chat" size={22} filled width={0} />, words.messages], [<Sign name="bell" size={22} filled width={1} />, words.bell], [<span className="pf-someone" />, words.me]] as const;
  return {
    media, back: '#f4f2ee', under: <><div className="li-card" style={at({ x, y: card, w, h: plan.y - card + h + foot })} />{h < asked || facts.ratio < 0.8 ? <Behind facts={facts} box={media} /> : null}</>,
    over: <div className="li">
      <Browser title="LinkedIn" address={facts.handle ? `linkedin.com/company/${facts.handle}` : 'linkedin.com/feed/'} />
      <div className="li-bar"><span className="li-logo"><Mark platform="linkedin" size={34} /></span><span className="li-find"><Shape name="search" size={17} />{words.search}</span><span className="li-menu">{menu.map(([icon, word], key) => <i key={word} data-on={key === 0 || undefined}>{icon}<b>{word}</b></i>)}</span></div>
      <div className="li-card li-card--start"><i /><span className="pf-someone" /><Blank rows={3} round={false} /></div>
      <div className="li-card li-card--end"><Blank rows={6} round={false} /></div>
      {plan.shown > 0 && <div className="li-card li-start" style={at({ x, y: top, w, h: 62 })}><span className="pf-someone" /><span>{words.start}</span></div>}
      <div className="li-above li-above--web" style={at({ x, w, bottom: LAPTOP.height - media.y })}><Above facts={facts} lines={plan.lines} /></div>
      <NoPicture facts={facts} box={media} />
      {facts.count > 1 && !facts.video && <span className="fb-dots" style={at({ x, y: media.y + h - 20, w })}><PageDots at={facts.at} count={facts.count} /></span>}
      <div className="li-below" style={at({ x, y: media.y + h, w })}><Below facts={facts} /></div>
    </div>,
  };
}
export const linkedin = (facts: ScreenFacts): DrawnScreen => (facts.view === 'laptop' ? web(facts) : phone(facts));
