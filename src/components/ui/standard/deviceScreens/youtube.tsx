/** YouTube on a phone and on the web: Shorts, also for a story, an ad and a picture. */
import { at, Avatar, BROWSER, Browser, Caption, Dots, LAPTOP, NoPicture, Shape, StatusBar, type DrawnScreen, type ScreenFacts } from './parts';
import { Mark, Shades, Side, Sign, tagName, Tabs, tallCard, tallFoot, tallPhone, tallSide, tallWords, type SideItem } from './shared';

const WORDS = {
  ar: { home: 'الصفحة الرئيسية', subs: 'الاشتراكات', you: 'أنت', like: 'أعجبني', dislike: 'لم يعجبني', comments: 'التعليقات', share: 'مشاركة', remix: 'ريمكس', subscribe: 'الاشتراك', sponsored: 'إعلان مموّل', more: '…المزيد', search: 'بحث', create: 'إنشاء', sound: 'الصوت الأصلي' },
  en: { home: 'Home', subs: 'Subscriptions', you: 'You', like: 'Like', dislike: 'Dislike', comments: 'Comments', share: 'Share', remix: 'Remix', subscribe: 'Subscribe', sponsored: 'Sponsored', more: '…more', search: 'Search', create: 'Create', sound: 'Original sound' },
} as const;
const wordsOf = (facts: ScreenFacts) => WORDS[facts.ar ? 'ar' : 'en'];

function items(facts: ScreenFacts, size: number): SideItem[] {
  const words = wordsOf(facts), stats = facts.stats;
  return [
    { icon: <Sign name="thumb" size={size} filled width={1} />, word: words.like, value: stats?.likes }, { icon: <Sign name="thumb" size={size} filled width={1} down />, word: words.dislike },
    { icon: <Sign name="chat" size={size} filled width={0} />, word: words.comments, value: stats?.comments }, { icon: <Sign name="arrow" size={size} filled width={0} flip={facts.ar} />, word: words.share }, { icon: <Shape name="repost" size={size} />, word: words.remix },
  ];
}
const Sound = ({ facts }: { facts: ScreenFacts }) => <span className="yt-sound">{facts.still ? <img src={facts.still} alt="" /> : <Sign name="note" size={17} filled />}</span>;
function Told({ facts }: { facts: ScreenFacts }) {
  const words = wordsOf(facts);
  return (
    <>
      <span className="yt-who"><Avatar facts={facts} size={34} /><b className="drawn-line">{tagName(facts)}</b>{!facts.sponsored && <i>{words.subscribe}</i>}</span>
      {facts.headline && !facts.empty && <b className="drawn-line" dir="auto">{facts.headline}</b>}
      {facts.caption && <Caption text={facts.caption} lines={2} more={words.more} />}
      {facts.sponsored && <span className="yt-ad">{words.sponsored}</span>}
      {facts.cta && <span className="yt-cta">{facts.cta}</span>}
      {!facts.sponsored && <span className="yt-music"><Sign name="note" size={13} filled /><span className="drawn-line">{words.sound} · <bdi>{facts.name}</bdi></span></span>}
    </>
  );
}
function phone(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), bar = 72, screen = tallPhone(facts, bar), side = tallSide(facts, bar);
  return {
    ...screen, back: '#000000',
    over: <div className="drawn-dark yt pf-tall">
      <NoPicture facts={facts} box={screen.media} />
      <Shades facts={facts} bar={bar} />
      <StatusBar />
      <div className="yt-top"><Shape name="search" size={25} width={2.200} /><Shape name="camera" size={25} /><Dots size={24} /></div>
      <Side {...side} items={items(facts, 28)}><Sound facts={facts} /></Side>
      <div className={tallWords(facts)} style={{ bottom: tallFoot(bar + 14, facts) }}><Told facts={facts} /></div>
      <Tabs className="yt-tabs" items={[{ icon: <Shape name="home" size={24} />, word: words.home }, { icon: <Sign name="shorts" size={24} filled width={0} />, word: 'Shorts', on: true }, { icon: <span className="yt-plus"><Sign name="add" size={22} /></span> }, { icon: <Sign name="shelf" size={24} />, word: words.subs }, { icon: <Sign name="person" size={24} />, word: words.you }]} />
    </div>,
  };
}
function web(facts: ScreenFacts): DrawnScreen {
  const words = wordsOf(facts), top = BROWSER + 56;
  const { card, media } = tallCard(facts, { x: 200, y: top + 8, w: LAPTOP.width - 400, h: LAPTOP.height - top - 24 });
  return {
    media, back: '#ffffff', under: media === card ? undefined : <div className="pf-card" style={at(card)} />,
    over: <div className="yt yt--web">
      <Browser title="YouTube" address="youtube.com/shorts" />
      <div className="yt-bar"><span><Sign name="lines" size={23} /><span className="yt-logo" dir="ltr"><Mark platform="youtube" size={30} />YouTube</span></span><span className="yt-find"><span>{words.search}</span><i><Shape name="search" size={20} /></i></span><span><b><Sign name="add" size={20} />{words.create}</b><Sign name="bell" size={23} /><span className="pf-someone" /></span></div>
      <div className="yt-menu">{([[<Shape name="home" size={23} />, words.home], [<Sign name="shorts" size={23} filled width={0} />, 'Shorts'], [<Sign name="shelf" size={23} />, words.subs], [<Sign name="person" size={23} />, words.you]] as const).map(([icon, word], key) => <span key={word} data-on={key === 1 || undefined}>{icon}{word}</span>)}</div>
      <NoPicture facts={facts} box={media} />
      <div className="drawn-dark pf-incard" style={at(card)}><Shades facts={facts} top={false} /><div className="pf-words pf-words--web" style={{ bottom: tallFoot(16, facts) }}><Told facts={facts} /></div></div>
      <Side className="pf-side--web yt-side" style={{ bottom: 24, left: facts.ar ? card.x - 84 : card.x + card.w + 20 }} items={items(facts, 22)}><Sound facts={facts} /></Side>
      <div className="pf-turn"><i><Sign name="up" size={22} /></i><i><Sign name="up" size={22} down /></i></div>
    </div>,
  };
}
export const youtube = (facts: ScreenFacts): DrawnScreen => (facts.view === 'laptop' ? web(facts) : phone(facts));
