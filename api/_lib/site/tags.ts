/**
 * The company's own tracking tags, as each platform publishes its snippet. Only ids that
 * match their pattern (cleanTags) are ever printed, and none in a staff preview. Every
 * snippet loads its platform's script itself, so the whole set can wait for a visitor's
 * consent when the company asks for a consent notice. window.__siteLead reports a sent
 * request to every tag; window.__siteView reports a project or unit page.
 */
import { cleanTags, type SiteTags } from '../../../src/lib/site/settings.js';
import { jsonScript } from './html.js';

export interface TagMarkup {
  /** One <script> that defines the tags and starts them now, or once the visitor agrees. */
  head: string;
  /** Tag Manager's no-script frame, only when no consent is asked for. */
  body: string;
  any: boolean;
}

export interface TagOptions {
  view?: { name: string; kind: 'project' | 'unit' };
  consent: boolean;
}

function setup(tags: SiteTags): string[] {
  const code: string[] = [];
  if (tags.gtm) {
    code.push(`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${tags.gtm}');`);
  }
  const gtagIds = [tags.ga4, tags.google_ads].filter((x): x is string => !!x);
  if (gtagIds.length) {
    code.push(`(function(){var s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id=${gtagIds[0]}';document.head.appendChild(s);window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};gtag('js',new Date());${gtagIds.map((id) => `gtag('config','${id}');`).join('')}})();`);
  }
  if (tags.meta_pixel) {
    code.push(`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${tags.meta_pixel}');fbq('track','PageView');`);
  }
  if (tags.snap_pixel) {
    code.push(`(function(e,t,n){if(e.snaptr)return;var a=e.snaptr=function(){a.handleRequest?a.handleRequest.apply(a,arguments):a.queue.push(arguments)};a.queue=[];var s='script';var r=t.createElement(s);r.async=!0;r.src=n;var u=t.getElementsByTagName(s)[0];u.parentNode.insertBefore(r,u);})(window,document,'https://sc-static.net/scevent.min.js');snaptr('init','${tags.snap_pixel}');snaptr('track','PAGE_VIEW');`);
  }
  if (tags.tiktok_pixel) {
    code.push(`!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{};ttq._i[e]=[];ttq._i[e]._u=i;ttq._t=ttq._t||{};ttq._t[e]=+new Date;ttq._o=ttq._o||{};ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript";o.async=!0;o.src=i+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};ttq.load('${tags.tiktok_pixel}');ttq.page();}(window,document,'ttq');`);
  }
  if (tags.x_pixel) {
    code.push(`!function(e,t,n,s,u,a){e.twq||(s=e.twq=function(){s.exe?s.exe.apply(s,arguments):s.queue.push(arguments);},s.version='1.1',s.queue=[],u=t.createElement(n),u.async=!0,u.src='https://static.ads-twitter.com/uwt.js',a=t.getElementsByTagName(n)[0],a.parentNode.insertBefore(u,a))}(window,document,'script');twq('config','${tags.x_pixel}');`);
  }
  if (tags.clarity) {
    code.push(`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","${tags.clarity}");`);
  }
  return code;
}

export function tagMarkup(value: unknown, options: TagOptions): TagMarkup {
  const tags: SiteTags = cleanTags(value);
  const code = setup(tags);
  if (!code.length) return { head: '', body: '', any: false };

  // A sent request: one report to every tag, after the server says "received". A visit
  // booking is a Schedule for Meta and a RESERVE for Snap; every other request is a Lead.
  const lead = [
    'window.dataLayer=window.dataLayer||[];dataLayer.push({event:"generate_lead",lead_kind:k});',
    tags.ga4 ? 'if(window.gtag)gtag("event","generate_lead",{lead_kind:k});' : '',
    tags.google_ads && tags.google_ads_lead_label ? `if(window.gtag)gtag("event","conversion",{send_to:${jsonScript(`${tags.google_ads}/${tags.google_ads_lead_label}`)}});` : '',
    tags.meta_pixel ? 'if(window.fbq)fbq("track",k==="visit"?"Schedule":"Lead",{content_name:n},e?{eventID:e}:undefined);' : '',
    tags.snap_pixel ? 'if(window.snaptr)snaptr("track",k==="visit"?"RESERVE":"SIGN_UP");' : '',
    tags.tiktok_pixel ? 'if(window.ttq)ttq.track("SubmitForm",{content_name:n});' : '',
    tags.x_pixel && tags.x_lead_event ? `if(window.twq)twq("event",${jsonScript(tags.x_lead_event)},{});` : '',
  ].join('');
  const view = options.view
    ? `try{var vn=${jsonScript(options.view.name)};${tags.meta_pixel ? 'if(window.fbq)fbq("track","ViewContent",{content_name:vn,content_type:"product"});' : ''}${tags.tiktok_pixel ? 'if(window.ttq)ttq.track("ViewContent",{content_name:vn});' : ''}${tags.snap_pixel ? 'if(window.snaptr)snaptr("track","VIEW_CONTENT");' : ''}}catch(e){console.error("tracking tag",e)}`
    : '';
  const start = `window.__siteLead=function(k,n,e){try{${lead}}catch(x){console.error("tracking tag",x)}};window.__siteTags=function(){if(window.__siteTagsOn)return;window.__siteTagsOn=1;try{${code.join('')}}catch(x){console.error("tracking tag",x)}${view}};`;
  // With a consent notice the tags start once the visitor agrees (the page's script remembers it).
  const run = options.consent
    ? 'try{if(localStorage.getItem("site_consent")==="yes")window.__siteTags()}catch(x){console.error("consent",x)}'
    : 'window.__siteTags();';
  const body = tags.gtm && !options.consent
    ? `<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${tags.gtm}" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>`
    : '';
  return { head: `<script>${start}${run}</script>`, body, any: true };
}
