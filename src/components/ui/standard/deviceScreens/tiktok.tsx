/** TikTok on a phone and on the web: the full-screen video, also for a photo post, a story and an ad. */
import { at, Avatar, BROWSER, Browser, Caption, LAPTOP, NoPicture, PageDots, Shape, StatusBar, type DrawnScreen, type ScreenFacts } from './parts';
import { Mark, Shades, Side, Sign, tagName, Tabs, tallCard, tallFoot, tallPhone, tallSide, tallWords, type SideItem } from './shared';

const WORDS = {
  ar: { forYou: 'لك', following: 'متابَع', explore: 'استكشاف', friends: 'الأصدقاء', live: 'LIVE', messages: 'الرسائل', activity: 'النشاط', upload: 'تحميل', profile: 'الملف الشخصي', more: 'المزيد', home: 'الرئيسية', inbox: 'الوارد', search: 'بحث', like: 'إعجاب', comment: 'تعليق', save: 'حفظ', share: 'مشاركة', sponsored: 'إعلان مُموَّل', sound: 'الصوت الأصلي' },
  en: { forYou: 'For You', following: 'Following', explore: 'Explore', friends: 'Friends', live: 'LIVE', messages: 'Messages', activity: 'Activity', upload: 'Upload', profile: 'Profile', more: 'more', home: 'Home', inbox: 'Inbox', search: 'Search', like: 'Like', comment: 'Comment', save: 'Save', share: 'Share', sponsored: 'Sponsored', sound: 'original sound' },
} as const;
const wordsOf = (facts: ScreenFacts) => WORDS[facts.ar ? 'ar' : 'en'];

const Bubble = ({ size }: { size: number }) => <span className="tk-bubble"><Sign name="bubble" size={size} filled width={0} /><svg width={size} height={size} viewBox="0 0 24 24" focusable="false"><circle cx="7.500" cy="11.500" r="1.500" /><circle cx="12" cy="11.500" r="1.500" /><circle cx="16.500" cy="11.500" r="1.500" /></svg></span>;
function items(facts: ScreenFacts, size: number): SideItem[] {
  const words = wordsOf(facts), stats = facts.stats;
  return [
    { icon: <Shape name="heart" size={size} filled width={0} />, word: words.like, value: stats?.likes }, { icon: <Bubble size={size} />, word: words.comment, value: stats?.comments },
    { icon: <Shape name="save" size={size} filled width={0} />, word: words.save, value: stats?.saves }, { icon: <Sign name="arrow" size={size} filled width={0} flip={facts.ar} />, word: words.share, value: stats?.shares },
  ];
}
const Face = ({ facts }: { facts: ScreenFacts }) => <span className="tk-face"><Avatar facts={facts} size={46} /><i><Sign name="add" size={12} width={4} /></i></span>;
const Disc = ({ facts }: { facts: ScreenFacts }) => <span className="tk-disc"><Avatar facts={facts} size={26} /></span>;

function Told({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts);
  return (
    <>
      {facts.place && <span className="tk-place"><Sign name="pin" size={13} filled width={1} /><bdi>{facts.place}</bdi></span>}
      <strong className="drawn-line">{tagName(facts)}</strong>
      {facts.headline && !facts.empty && <div className="drawn-strong drawn-line" dir="auto">{facts.headline}</div>}
      {facts.caption && <Caption text={facts.caption} lines={2} more={words.more} />}
      {facts.sponsored && <span className="tk-ad">{words.sponsored}</span>}
      {facts.cta && <span className="tk-cta">{facts.cta}<Shape name="forward" size={15} width={2.500} flip={facts.ar} /></span>}
      <span className="tk-sound"><Sign name="note" size={14} filled width={2} /><span className="drawn-line">{words.sound} - <bdi>{facts.name}</bdi></span></span>
    </>
  );
}

function phone(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), bar = 72, screen = tallPhone(facts, bar), side = tallSide(facts, bar);
  return {
    ...screen, back: '#000000',
    over: <div className="drawn-dark tk pf-tall">
      <NoPicture facts={facts} box={screen.media} />
      <Shades facts={facts} bar={bar} />
      <StatusBar />
      <div className="tk-top"><Sign name="live" size={24} /><span><b>{words.following}</b><b data-on>{words.forYou}</b></span><Shape name="search" size={24} width={2.500} /></div>
      <Side {...side} className={`tk-side ${side.className}`} items={items(facts, 34)} before={<Face facts={facts} />}><Disc facts={facts} /></Side>
      {facts.count > 1 && !facts.video && <div className="tk-dots" style={{ bottom: bar + 6 }}><PageDots at={facts.at} count={facts.count} /></div>}
      <div className={tallWords(facts)} style={{ bottom: tallFoot(bar + (facts.count > 1 ? 22 : 12), facts) }}><Told facts={facts} /></div>
      <Tabs className="tk-tabs" items={[{ icon: <Shape name="home" size={23} filled />, word: words.home, on: true }, { icon: <Sign name="people" size={23} />, word: words.friends }, { icon: <span className="tk-plus"><Sign name="add" size={17} width={3} /></span> }, { icon: <Sign name="chat" size={23} />, word: words.inbox }, { icon: <Sign name="person" size={23} />, word: words.profile }]} />
    </div>,
  };
}

function web(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts);
  const { card, media } = tallCard(facts, { x: facts.ar ? 100 : 210, y: BROWSER + 16, w: LAPTOP.width - 310, h: LAPTOP.height - BROWSER - 32 });
  const menu = [[<Shape name="home" size={22} filled />, words.forYou], [<Sign name="compass" size={22} />, words.explore], [<Sign name="person" size={22} />, words.following], [<Sign name="people" size={22} />, words.friends], [<Sign name="live" size={22} />, words.live], [<Sign name="chat" size={22} />, words.messages], [<Shape name="plus" size={22} />, words.upload], [<Avatar facts={facts} size={22} />, words.profile]] as const;
  return {
    media, back: '#ffffff', under: media === card ? undefined : <div className="pf-card" style={at(card)} />,
    over: <div className="tk tk--web">
      <Browser title="TikTok" address={`tiktok.com/${facts.handle ? `@${facts.handle}` : ''}`} />
      <div className="pf-menu"><div className="tk-logo" dir="ltr"><Mark platform="tiktok" size={26} />TikTok</div><div className="tk-search"><Shape name="search" size={18} />{words.search}</div>{menu.map(([icon, word], key) => <span key={word} data-on={key === 0 || undefined}>{icon}{word}</span>)}</div>
      <NoPicture facts={facts} box={media} />
      <div className="drawn-dark pf-incard" style={at(card)}><Shades facts={facts} top={false} /><div className="pf-words pf-words--web" style={{ bottom: tallFoot(16, facts) }}><Told facts={facts} /></div></div>
      <Side className="pf-side--web tk-side" style={{ bottom: 28, left: facts.ar ? card.x - 78 : card.x + card.w + 14 }} items={items(facts, 22)} before={<Face facts={facts} />}><Disc facts={facts} /></Side>
      <div className="pf-turn"><i><Sign name="up" size={22} /></i><i><Sign name="up" size={22} down /></i></div>
    </div>,
  };
}
export const tiktok = (facts: ScreenFacts): DrawnScreen => (facts.view === 'laptop' ? web(facts) : phone(facts));
