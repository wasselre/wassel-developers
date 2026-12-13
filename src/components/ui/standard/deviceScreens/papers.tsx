/** A document in the phone's own viewer or a browser tab, and a company's web page in a browser. */
import { at, Avatar, BROWSER, Browser, Caption, HomeBar, inside, LAPTOP, NoPicture, PHONE, Shape, StatusBar, WORDS, type Box, type DrawnScreen, type ScreenFacts } from './parts';

export function documentScreen(facts: ScreenFacts): DrawnScreen {
  const words = WORDS[facts.ar ? 'ar' : 'en'];
  if (facts.view === 'laptop') {
    const rail = facts.pages.length > 1 ? 170 : 0;
    const media = { x: (facts.ar ? 0 : rail) + 70, y: BROWSER + 66, w: LAPTOP.width - rail - 140, h: LAPTOP.height - BROWSER - 90 };
    const first = Math.max(0, Math.min(facts.at - 2, facts.pages.length - 5));
    return {
      media, back: '#e8eaed',
      over: <>
        <Browser title={facts.name} address={facts.name} />
        <div className="paper-bar" style={{ top: BROWSER }}><span className="drawn-line" dir="auto">{facts.name}</span>{facts.count > 0 && <b dir="ltr">{facts.at + 1} / {facts.count}</b>}<Shape name="share" size={20} /></div>
        {rail > 0 && <div className="paper-rail" style={{ top: BROWSER + 48, width: rail }}>{facts.pages.slice(first, first + 5).map((url, key) => <span key={url} data-on={first + key === facts.at || undefined}><img src={url} alt="" /></span>)}</div>}
        <NoPicture facts={facts} box={media} />
        {facts.caption && <div className="paper-note"><Caption text={facts.caption} lines={1} more={words.more} /></div>}
      </>,
    };
  }
  const foot = facts.count > 1 ? 112 : 84, note = facts.caption || facts.cta ? 78 : 0;
  const media: Box = { x: 12, y: 116, w: 366, h: PHONE.height - 116 - foot - note };
  return {
    media, back: '#e9e9eb', arrows: { x: 8, y: PHONE.height - foot + 8, w: 374, h: 64 },
    over: <>
      <div className="paper-head"><StatusBar /><div className="paper-title"><span>{words.done}</span><b className="drawn-line" dir="auto">{facts.name}</b><Shape name="share" size={22} /></div></div>
      <NoPicture facts={facts} box={media} />
      {note > 0 && <div className="paper-words" style={{ bottom: foot }}>{facts.caption && <Caption text={facts.caption} lines={1} more={words.more} />}{facts.cta && <b>{facts.cta}</b>}</div>}
      <div className="paper-foot" style={{ height: foot }}><HomeBar /></div>
    </>,
  };
}

export function pageScreen(facts: ScreenFacts): DrawnScreen {
  const words = WORDS[facts.ar ? 'ar' : 'en'], address = facts.handle ?? '';
  const site = <><Avatar facts={facts} size={30} /><b className="drawn-strong drawn-line" dir="auto">{facts.name}</b></>;
  const body = <>{facts.headline && !facts.empty && <h3 dir="auto">{facts.headline}</h3>}{facts.caption && <Caption text={facts.caption} lines={facts.view === 'laptop' ? 6 : 5} more={words.more} />}{facts.cta && <span className="site-cta">{facts.cta}</span>}</>;
  if (facts.view === 'laptop') {
    const media = { x: facts.ar ? 60 : 560, y: BROWSER + 116, w: 560, h: 480 };
    return {
      media: facts.empty ? media : { ...media, ...(facts.ratio > media.w / media.h ? { h: media.w / facts.ratio, y: media.y + (media.h - media.w / facts.ratio) / 2 } : inside(media, facts.ratio)), round: 12 }, back: '#ffffff',
      over: <>
        <Browser title={facts.name} address={address} />
        <div className="site-head" style={{ top: BROWSER }}>{site}<i /><i /><i /></div>
        <NoPicture facts={facts} box={media} />
        <div className="site-words site-words--web" style={{ ...at({ x: facts.ar ? 680 : 60, y: media.y, w: 440, h: media.h }) }}>{body}</div>
      </>,
    };
  }
  const h = Math.min(390 / facts.ratio, 360), media = { x: 0, y: 112, w: 390, h };
  return {
    media, back: '#ffffff',
    over: <>
      <StatusBar />
      <div className="site-head site-head--phone">{site}<span className="site-menu"><i /><i /><i /></span></div>
      <NoPicture facts={facts} box={media} />
      <div className="site-words" style={{ top: 112 + h }}>{body}</div>
      <div className="site-safari"><span dir="ltr"><Shape name="lock" size={13} />{address || facts.name}<Shape name="reload" size={15} /></span><div dir="ltr"><Shape name="back" size={22} /><Shape name="forward" size={22} /><Shape name="share" size={22} /><Shape name="book" size={22} /><Shape name="tabs" size={22} /></div><HomeBar /></div>
    </>,
  };
}
