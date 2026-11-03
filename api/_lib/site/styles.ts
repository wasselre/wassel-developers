/**
 * The site's one stylesheet, inlined in every page (no extra request). Colours, corners
 * and fonts are CSS variables set by the design (theme.ts); the body's classes pick the
 * template's look (t-*), the surface (sf-*), header (hd-*), footer (ft-*) and button
 * shape (bt-*). Layout uses logical properties, so Arabic and English share it.
 */
export const SITE_CSS = `*{box-sizing:border-box}[hidden]{display:none!important}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth;scroll-padding-top:84px}
body{margin:0;font-family:var(--font);color:var(--ink);background:var(--bg);line-height:1.65;font-size:16px;-webkit-font-smoothing:antialiased}
img,video{max-width:100%;display:block}a{color:inherit}h1,h2,h3,h4{font-family:var(--font-h);line-height:1.25;margin:0 0 .4em}
h1{font-size:clamp(30px,4.6vw,52px)}h2{font-size:clamp(24px,3vw,36px)}h3{font-size:20px}
.wrap{max-width:1200px;margin:0 auto;padding:0 16px}@media(min-width:768px){.wrap{padding:0 28px}}
.narrow{max-width:640px}.sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.skip{position:absolute;inset-inline-start:-999px;top:8px;background:var(--surface);padding:8px 12px;border-radius:8px;z-index:200}.skip:focus{inset-inline-start:8px}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.banner{background:#fef3c7;color:#92400e;text-align:center;font-weight:700;padding:10px 16px;font-size:14px}
.muted{color:var(--soft)}.lead{color:var(--soft);font-size:18px;margin:0 0 24px;max-width:46em}.center{text-align:center}.center .lead{margin-inline:auto}
.empty{padding:28px;border:1px dashed var(--field);border-radius:var(--r);text-align:center;color:var(--soft);background:var(--surface)}
.note{font-size:13px;color:var(--soft);margin:0}.more{margin-top:24px;text-align:center}
.msg{padding:12px 14px;border-radius:var(--r);font-weight:700;margin:0;display:grid;gap:12px}.msg-ok{background:#ecfdf5;color:#047857}.msg-err{background:#fef2f2;color:#b91c1c}
.toast{position:fixed;bottom:84px;inset-inline:16px;margin:auto;max-width:360px;background:#111827;color:#fff;padding:12px 16px;border-radius:12px;text-align:center;font-weight:700;opacity:0;transform:translateY(10px);transition:.25s;pointer-events:none;z-index:300}.toast.on{opacity:1;transform:none}
.ic{flex:none;vertical-align:middle}
/* buttons */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:12px 22px;border-radius:var(--rb);border:1.5px solid transparent;font:inherit;font-weight:800;text-decoration:none;cursor:pointer;line-height:1.2;min-height:48px;transition:filter .15s,transform .15s,background .15s}
.btn:hover{filter:brightness(1.06)}.btn:active{transform:translateY(1px)}.btn[disabled]{opacity:.6;cursor:progress}.btn-wide{width:100%}
.btn-primary{background:var(--brand);color:var(--brand-ink)}.btn-secondary{background:transparent;color:var(--ink);border-color:var(--line)}
.btn-light{background:#fff;color:#111827}.btn-whatsapp{background:#25d366;color:#053d1f}
.bt-outline .btn-primary{background:transparent;color:var(--brand);border-color:var(--brand)}.bt-outline .btn-primary:hover{background:var(--brand);color:var(--brand-ink)}
.sf-dark.bt-outline .btn-primary,.bg-dark .btn-secondary,.hero .btn-secondary,.phero .btn-secondary,.cta.t-dark .btn-secondary,.cta.t-brand .btn-secondary{color:#fff;border-color:rgba(255,255,255,.55)}
.btns{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
/* header */
.ann{background:var(--accent);color:var(--accent-ink);text-align:center;font-weight:700;font-size:14px;padding:8px 16px}.ann a{text-decoration:none}
.hdr{position:sticky;top:0;z-index:60;background:color-mix(in srgb,var(--surface) 94%,transparent);backdrop-filter:saturate(1.4) blur(10px);border-bottom:1px solid var(--line);transition:background .2s,color .2s}
.hdr .wrap{display:flex;align-items:center;gap:14px;min-height:70px}
.logo{display:flex;align-items:center;gap:10px;text-decoration:none;font-weight:800;font-size:19px;min-width:0}.logo img{height:42px;width:auto;max-width:180px;object-fit:contain}.logo span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nav{display:none;gap:2px;margin-inline-start:auto;align-items:center}.nav a,.dd-t{padding:9px 12px;border-radius:10px;text-decoration:none;color:var(--soft);font-weight:700;background:none;border:0;font:inherit;font-weight:700;cursor:pointer}
.nav a:hover,.nav a[aria-current=page],.dd-t:hover{color:var(--ink);background:var(--surface2)}
.dd{position:relative}.dd-m{display:none;position:absolute;top:100%;inset-inline-start:0;min-width:220px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);padding:6px;z-index:70}
.dd.open .dd-m,.dd:hover .dd-m{display:grid}.dd-m a{padding:10px 12px;border-radius:8px;text-decoration:none;font-weight:700}.dd-m a:hover{background:var(--surface2)}
.hdr-end{display:flex;align-items:center;gap:8px;margin-inline-start:auto}.nav+.hdr-end{margin-inline-start:12px}
.lang{font-weight:700;text-decoration:none;font-size:14px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;white-space:nowrap}.lang .ls{display:none}@media(max-width:767px){.lang .ll{display:none}.lang .ls{display:inline}}
.fav-link{position:relative;display:inline-flex;padding:8px;border-radius:10px;color:var(--ink)}.fav-n{position:absolute;top:0;inset-inline-end:0;background:var(--accent);color:var(--accent-ink);font-size:11px;font-weight:800;min-width:18px;height:18px;border-radius:9px;display:grid;place-items:center;padding:0 4px}
.hdr-cta{display:none}.burger{display:inline-grid;gap:5px;padding:12px 10px;border:1px solid var(--line);border-radius:10px;background:none;cursor:pointer}.burger span{display:block;width:20px;height:2px;background:var(--ink);border-radius:2px;transition:.2s}
.nav-open .burger span:nth-child(1){transform:translateY(7px) rotate(45deg)}.nav-open .burger span:nth-child(2){opacity:0}.nav-open .burger span:nth-child(3){transform:translateY(-7px) rotate(-45deg)}
.mnav{display:grid;gap:2px;padding:8px 16px 18px;border-top:1px solid var(--line);background:var(--surface)}.mnav[hidden]{display:none}.mnav a,.mnav .dd-t{padding:13px 12px;border-radius:10px;text-decoration:none;font-weight:700;text-align:start}.mnav .btn{margin-top:8px}
.mnav .dd-m{position:static;box-shadow:none;border:0;padding:0 12px}
@media(min-width:960px){.nav{display:flex}.hdr-cta{display:inline-flex}.burger,.mnav{display:none!important}}
.hd-centered .hdr .wrap{flex-wrap:wrap}@media(min-width:960px){.hd-centered .hdr .wrap{justify-content:center;padding-top:10px}.hd-centered .logo{flex-basis:100%;justify-content:center}.hd-centered .nav{margin-inline-start:0}.hd-centered .hdr-end{margin-inline-start:0}}
.over .hdr{position:fixed;inset-inline:0;background:transparent;border-color:transparent;backdrop-filter:none;color:#fff}.over .hdr .nav a,.over .hdr .dd-t,.over .hdr .fav-link,.over .hdr .lang{color:#fff;border-color:rgba(255,255,255,.4)}.over .hdr .burger span{background:#fff}.over .hdr .burger{border-color:rgba(255,255,255,.4)}
.over.scrolled .hdr,.over.nav-open .hdr{background:var(--surface);color:var(--ink);border-color:var(--line);backdrop-filter:saturate(1.4) blur(10px)}.over.scrolled .hdr .nav a,.over.scrolled .hdr .dd-t,.over.scrolled .hdr .fav-link,.over.scrolled .hdr .lang,.over.nav-open .hdr .fav-link,.over.nav-open .hdr .lang{color:var(--ink);border-color:var(--line)}.over.scrolled .hdr .burger span,.over.nav-open .hdr .burger span{background:var(--ink)}
.hdr-bare{position:static}
/* footer */
.ftr{margin-top:48px;background:#0f1218;color:#cbd5e1}.ftr a{color:inherit;text-decoration:none}.ftr a:hover{text-decoration:underline}
.ftr-grid{padding-top:44px;padding-bottom:28px;display:grid;gap:28px 20px;grid-template-columns:1fr 1fr;overflow-wrap:anywhere}.ftr-grid>:first-child{grid-column:1/-1}@media(min-width:900px){.ftr-grid{grid-template-columns:1.5fr repeat(3,1fr)}.ftr-grid>:first-child{grid-column:auto}}
.ftr h3{font-size:15px;margin:0 0 12px;color:#fff}.ftr ul{list-style:none;margin:0;padding:0;display:grid;gap:9px}.ftr .logo{color:#fff;margin-bottom:12px}.ftr-about{margin:0;max-width:30em;opacity:.85}
.social{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}.social a{padding:6px 12px;border:1px solid rgba(255,255,255,.2);border-radius:999px;font-size:14px}
.legal{border-top:1px solid rgba(255,255,255,.12);font-size:13px;opacity:.85}.legal .wrap{display:flex;flex-wrap:wrap;gap:8px 18px;padding-top:16px;padding-bottom:16px}
.ft-light .ftr{background:var(--surface2);color:var(--soft)}.ft-light .ftr h3,.ft-light .ftr .logo{color:var(--ink)}.ft-light .social a{border-color:var(--line)}.ft-light .legal{border-color:var(--line)}
.ft-brand .ftr{background:var(--brand);color:var(--brand-ink)}.ft-brand .ftr h3,.ft-brand .ftr .logo{color:var(--brand-ink)}
.ftr-bare{margin-top:0}
/* phone bar, floating WhatsApp, consent */
.pbar{position:fixed;bottom:0;inset-inline:0;z-index:80;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:var(--surface);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom);box-shadow:0 -4px 20px rgba(0,0,0,.06)}
.pbar a{display:grid;justify-items:center;gap:2px;padding:9px 4px;text-decoration:none;font-size:12px;font-weight:800;color:var(--ink)}.pbar a:last-child{background:var(--brand);color:var(--brand-ink)}.pbar .pbar-wa{color:#128c4a}
body:has(.pbar){padding-bottom:64px}@media(min-width:960px){.pbar{display:none}body:has(.pbar){padding-bottom:0}}
.fab{display:none}@media(min-width:960px){.fab{display:grid;place-items:center;position:fixed;bottom:22px;inset-inline-end:22px;width:58px;height:58px;border-radius:50%;background:#25d366;color:#053d1f;box-shadow:0 10px 30px rgba(0,0,0,.2);z-index:80}}
.consent{position:fixed;bottom:76px;inset-inline:12px;max-width:520px;margin-inline:auto;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);padding:16px;z-index:150;display:grid;gap:12px}.consent[hidden]{display:none}.consent p{margin:0}
@media(min-width:960px){.consent{bottom:22px;inset-inline-start:22px;inset-inline-end:auto}}
/* sections */
.blk{padding:44px 0}.blk.sp-sm{padding:24px 0}.blk.sp-lg{padding:72px 0}@media(min-width:768px){.blk{padding:64px 0}.blk.sp-sm{padding:32px 0}.blk.sp-lg{padding:100px 0}}.blk:has(>.hero),.blk:has(>.phero),.blk:has(>.cta){padding:0}
.bg-tint{background:var(--surface2)}.bg-brand{background:var(--brand);color:var(--brand-ink)}.bg-brand .muted,.bg-brand .lead{color:inherit;opacity:.85}.bg-brand .btn-primary{background:var(--brand-ink);color:var(--brand)}
.bg-dark{background:#0d1117;color:#f3f4f6}.bg-dark .muted,.bg-dark .lead{color:#9ca3af}
.bh{margin-bottom:28px}.bh h2{margin:0 0 8px}.bh .lead{margin:0}.bh.center{text-align:center}.bh.center .lead{margin-inline:auto}.row-h{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
/* hero */
.hero{position:relative;color:#fff;background:linear-gradient(135deg,var(--brand),#0f172a);overflow:hidden;display:flex;align-items:flex-end}
.hero.h-sm{min-height:min(44vh,420px)}.hero.h-md{min-height:min(60vh,560px)}.hero.h-lg{min-height:min(78vh,720px)}.hero.h-full{min-height:100svh}
.hero-media{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.hero:not(.no-media)::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,calc(var(--ov) * .5)),rgba(0,0,0,var(--ov)))}
.hero-in{position:relative;z-index:1;padding-top:96px;padding-bottom:64px;width:100%}.hero h1,.hero h2{font-size:clamp(32px,5.4vw,62px);max-width:15em;margin:0 0 14px;text-wrap:balance}
.hero p{font-size:clamp(17px,2vw,21px);max-width:36em;margin:0 0 26px;opacity:.94}.hero.a-center{text-align:center}.hero.a-center h1,.hero.a-center h2,.hero.a-center p{margin-inline:auto}.hero.a-center .btns{justify-content:center}
.kicker{display:inline-block;margin-bottom:14px;padding:6px 12px;border-radius:999px;background:rgba(255,255,255,.16);backdrop-filter:blur(6px);font-weight:800;font-size:14px}
/* text, photo and text */
.prose{max-width:46em}.prose.center{margin-inline:auto;text-align:center}.prose p{margin:0 0 14px}.prose h3{margin:22px 0 8px}.prose ul,.prose ol{padding-inline-start:22px;margin:0 0 14px}.prose a{color:var(--brand);font-weight:700}.bg-brand .prose a,.bg-dark .prose a{color:inherit}
.it{display:grid;gap:28px;align-items:center}@media(min-width:900px){.it{grid-template-columns:1fr 1fr;gap:56px}.it.rev .it-ph{order:2}}.it.solo{grid-template-columns:1fr}
.it-ph img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:var(--r)}
/* cards */
.grid{display:grid;gap:22px;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}
.card,.ucard{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);overflow:hidden;display:flex;flex-direction:column;text-decoration:none;box-shadow:var(--shadow);transition:transform .2s,box-shadow .2s;color:var(--ink)}
.card:hover,.ucard:hover{transform:translateY(-3px)}
.ph{aspect-ratio:4/3;background:linear-gradient(135deg,var(--brand),#1f2937);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:24px;position:relative;text-align:center;padding:16px;overflow:hidden}
.ph.sm{aspect-ratio:16/10}.ph img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .5s}.card:hover .ph img{transform:scale(1.04)}
.ph .badge{position:absolute;top:12px;inset-inline-start:12px;z-index:1;background:rgba(255,255,255,.95);color:#111827}
.bd{padding:16px 18px 18px;display:grid;gap:8px}.bd h3{margin:0;font-size:19px}.bd .row{display:flex;gap:8px;align-items:center;justify-content:space-between}
.facts{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:14px;color:var(--soft)}.facts span{display:inline-flex;align-items:center;gap:5px}.price{font-weight:800;font-size:18px}
.bar{height:6px;border-radius:3px;background:var(--surface2);overflow:hidden}.bar i{display:block;height:100%;background:var(--accent)}.bar.big{height:12px;border-radius:6px}
.rail{display:grid;grid-auto-flow:column;grid-auto-columns:min(86%,360px);gap:18px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:8px;scrollbar-width:thin}.rail>*{scroll-snap-align:start}
.badge{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:13px;font-weight:800;background:var(--surface2);color:var(--ink);white-space:nowrap}
.s-available{background:#ecfdf5;color:#047857}.s-on_hold{background:#fffbeb;color:#b45309}.s-reserved{background:#fff7ed;color:#c2410c}.s-sold,.s-unknown{background:#f3f4f6;color:#4b5563}
/* numbers, features */
.stats{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));text-align:center}.stat b{display:block;font-family:var(--font-h);font-size:clamp(34px,5vw,54px);line-height:1.1;color:var(--brand)}.bg-brand .stat b,.bg-dark .stat b{color:inherit}.stat span{color:var(--soft);font-weight:700}
.feats{display:grid;gap:22px}@media(min-width:700px){.feats.c2{grid-template-columns:repeat(2,1fr)}.feats.c3{grid-template-columns:repeat(3,1fr)}.feats.c4{grid-template-columns:repeat(2,1fr)}}@media(min-width:1000px){.feats.c4{grid-template-columns:repeat(4,1fr)}}
.feat{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:22px;color:var(--ink)}.feat h3{margin:12px 0 6px;font-size:18px}.feat p{margin:0;color:var(--soft)}
.fi{display:inline-grid;place-items:center;width:52px;height:52px;border-radius:14px;background:color-mix(in srgb,var(--brand) 12%,transparent);color:var(--brand)}
/* gallery and lightbox */
.gal{display:grid;gap:10px}.gal-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr))}.gal-carousel{grid-auto-flow:column;grid-auto-columns:min(86%,520px);overflow-x:auto;scroll-snap-type:x mandatory}.gal-carousel .gi{scroll-snap-align:start}
.gal-mosaic{grid-template-columns:repeat(2,1fr)}.gal-mosaic .gi:first-child{grid-column:span 2;aspect-ratio:16/10}.gal-mosaic.n2 .gi:last-child,.gal-mosaic.n4 .gi:last-child{grid-column:span 2}
@media(min-width:800px){.gal-mosaic{grid-template-columns:repeat(4,1fr);grid-auto-rows:200px}.gal-mosaic .gi:first-child{grid-row:span 2;aspect-ratio:auto}.gal-mosaic.n1{grid-template-columns:1fr}.gal-mosaic.n1 .gi:first-child{grid-column:auto}.gal-mosaic.n2 .gi:last-child{grid-row:span 2}.gal-mosaic.n3 .gi:not(:first-child){grid-column:span 2}}
.gi-more{position:absolute;inset:0;display:grid;place-content:center;gap:2px;text-align:center;background:rgba(17,24,39,.55);color:#fff;font-weight:700;font-size:14px}.gi-more b{font-size:clamp(22px,3vw,32px);line-height:1}
.gi{display:block;position:relative;overflow:hidden;border-radius:calc(var(--r) * .7);background:var(--surface2);aspect-ratio:4/3}.gal-mosaic .gi{aspect-ratio:auto;min-height:150px}.gi img{width:100%;height:100%;object-fit:cover;transition:transform .4s}.gi:hover img{transform:scale(1.05)}
.lb{position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.92);display:grid;place-items:center}.lb[hidden]{display:none}.lb img{max-width:94vw;max-height:86vh;object-fit:contain;border-radius:8px}
.lb button{position:absolute;background:rgba(255,255,255,.12);color:#fff;border:0;border-radius:50%;width:48px;height:48px;display:grid;place-items:center;cursor:pointer}.lb-x{top:16px;inset-inline-end:16px}.lb-p{inset-inline-start:12px;top:50%}.lb-n{inset-inline-end:12px;top:50%}
[dir=rtl] .lb-p svg,[dir=rtl] .lb-n svg{transform:scaleX(-1)}.lb-open{overflow:hidden}
/* video, tours, maps */
.media-f{margin:0}.media-f figcaption{margin-top:10px;color:var(--soft);font-size:14px}
.facade,.frame{position:relative;display:block;width:100%;aspect-ratio:16/9;border:0;border-radius:var(--r);overflow:hidden;background:#111827;cursor:pointer;padding:0;color:#fff;font:inherit}.facade.tall,.frame.tall{aspect-ratio:4/3;max-height:78vh}
.facade img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.85}.play{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:8px;background:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.45));font-weight:800}
.play .ic{background:rgba(255,255,255,.18);border-radius:50%;padding:10px;width:72px;height:72px;backdrop-filter:blur(4px)}.vid-file{width:100%;border-radius:var(--r);background:#000}
.map{display:grid;gap:14px}.map-f{aspect-ratio:16/9;background:repeating-linear-gradient(45deg,var(--surface2),var(--surface2) 12px,var(--bg) 12px,var(--bg) 24px)}.map-f .pin{position:absolute;inset:0;display:grid;place-items:center;color:var(--brand)}.map-f .play{color:var(--ink);background:none;align-content:end;padding-bottom:18px}
/* call to action */
.cta{position:relative;overflow:hidden;background:var(--brand);color:var(--brand-ink)}.cta.t-dark{background:#0d1117;color:#fff}.cta.t-light{background:var(--surface2);color:var(--ink)}
.cta-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.cta.has-bg{color:#fff}.cta.has-bg::after{content:"";position:absolute;inset:0;background:rgba(0,0,0,.55)}
.cta-in{position:relative;z-index:1;display:flex;flex-wrap:wrap;gap:20px;align-items:center;justify-content:space-between;padding-top:52px;padding-bottom:52px}.cta h2{margin:0 0 6px}.cta p{margin:0;opacity:.9}
.cta.t-brand .btn-primary{background:var(--brand-ink);color:var(--brand)}
/* forms */
.formwrap{max-width:680px;margin-inline:auto;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:24px;box-shadow:var(--shadow)}
form.leadf,.ownerf{display:grid;gap:12px}.f-h{margin:0;font-size:24px}.leadf .muted{margin:0}
.field{display:grid;gap:6px;font-weight:800;font-size:14px}.field small{font-weight:600;color:var(--soft)}
.field input,.field select,.field textarea{font:inherit;font-weight:500;padding:12px 14px;border:1px solid var(--field);border-radius:calc(var(--rb) * .8);background:var(--surface);min-height:48px;width:100%;color:var(--ink)}
.field textarea{min-height:96px;resize:vertical}.field input:focus,.field select:focus,.field textarea:focus{outline:2px solid var(--accent);outline-offset:1px;border-color:transparent}
.kinds{display:flex;flex-wrap:wrap;gap:8px;border:0;padding:0;margin:0}.kinds label{cursor:pointer;position:relative}
.kinds input{position:absolute;opacity:0;width:1px;height:1px}.kinds span{display:inline-block;padding:8px 14px;border:1px solid var(--line);border-radius:999px;font-weight:800;font-size:14px}
.kinds input:checked+span{background:var(--brand);color:var(--brand-ink);border-color:var(--brand)}.kinds input:focus-visible+span{outline:3px solid var(--accent);outline-offset:2px}
.check{display:flex;gap:10px;align-items:flex-start;font-size:14px}.check input{width:20px;height:20px;margin-top:2px;flex:none;accent-color:var(--brand)}
.hp{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.slots{display:grid;gap:10px;padding:14px;border:1px dashed var(--field);border-radius:var(--r)}.slots[hidden]{display:none}.slots-h{margin:0;font-weight:800}
.days,.times{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}.times{flex-wrap:wrap}
.chip{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:8px 14px;font:inherit;font-weight:800;cursor:pointer;min-height:40px;white-space:nowrap}.chip[aria-pressed=true]{background:var(--ink);color:var(--surface);border-color:var(--ink)}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}@media(max-width:767px){.filters{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin-inline:-16px;padding:2px 16px}.filters::-webkit-scrollbar{display:none}}
/* questions, quotes, logos, team, news */
.faq{max-width:860px;margin-inline:auto;display:grid;gap:10px}.faq details{background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:4px 18px}
.faq summary{cursor:pointer;font-weight:800;padding:14px 0;list-style:none;display:flex;justify-content:space-between;gap:12px}.faq summary::after{content:"+";font-size:22px;line-height:1;color:var(--brand)}.faq details[open] summary::after{content:"–"}.faq summary::-webkit-details-marker{display:none}
.quotes{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),380px));justify-content:center}.quote{margin:0;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:22px;display:grid;gap:14px}
.quote blockquote{margin:0;font-size:17px}.stars{color:#f59e0b;letter-spacing:2px}.quote figcaption{display:flex;gap:12px;align-items:center}.quote figcaption img{width:48px;height:48px;border-radius:50%;object-fit:cover}.quote figcaption span{display:grid}.quote small{color:var(--soft)}
.logos{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(130px,180px));justify-content:center;align-items:center}.lg{display:grid;place-items:center;padding:14px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r);min-height:90px}.lg img{max-height:56px;width:auto;object-fit:contain}
.logos.grey .lg img{filter:grayscale(1);opacity:.75;transition:.2s}.logos.grey .lg:hover img{filter:none;opacity:1}
.team{display:grid;gap:22px;grid-template-columns:repeat(auto-fit,minmax(160px,240px));justify-content:center;text-align:center}.person{display:grid;gap:6px;justify-items:center}.person img,.avatar{width:140px;height:140px;border-radius:50%;object-fit:cover}.avatar{display:grid;place-items:center;background:var(--surface2);font-size:48px;font-weight:800;color:var(--brand)}
.post .ph{aspect-ratio:16/9}.article .a-head{padding-top:28px;padding-bottom:18px;max-width:900px}.post-cover{width:100%;aspect-ratio:16/8;object-fit:cover;border-radius:var(--r);margin-bottom:12px}
/* contact */
.contact{display:grid;gap:22px}@media(min-width:900px){.contact{grid-template-columns:1fr 1.2fr;align-items:start}}
.panel{background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:22px;box-shadow:var(--shadow);margin-bottom:20px}.panel>h2,.panel>h3{margin:0 0 14px;font-size:22px}
.clist{list-style:none;margin:0 0 18px;padding:0;display:grid;gap:14px}.clist li{display:flex;gap:12px;align-items:flex-start}.clist .ic{color:var(--brand);margin-top:3px}.clist span{display:grid}.clist small{color:var(--soft);font-weight:700}.clist a{font-weight:800;text-decoration:none}
/* timeline */
.tl{list-style:none;margin:0;padding:0;position:relative;display:grid;gap:26px}.tl::before{content:"";position:absolute;inset-block:6px;inset-inline-start:9px;width:2px;background:var(--line)}
.tl li{position:relative;padding-inline-start:38px}.tl-dot{position:absolute;inset-inline-start:2px;top:5px;width:16px;height:16px;border-radius:50%;background:var(--brand);box-shadow:0 0 0 4px color-mix(in srgb,var(--brand) 18%,transparent)}
.tl time{font-weight:800;color:var(--brand);font-size:14px}.tl h3{margin:4px 0}.tl p{margin:0 0 10px;color:var(--soft)}.tl img{border-radius:var(--r);margin-top:8px;max-height:320px;object-fit:cover}
/* calculators, countdown, documents */
.calc{display:grid;gap:20px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:22px;box-shadow:var(--shadow)}@media(min-width:800px){.calc{grid-template-columns:1.4fr 1fr;align-items:center}}
.calc-in{display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr))}.calc-out{display:grid;gap:6px;background:color-mix(in srgb,var(--brand) 9%,var(--surface));border-radius:var(--r);padding:20px;text-align:center}
.calc-out b{font-family:var(--font-h);font-size:clamp(28px,4vw,40px);color:var(--brand)}.calc-out small{color:var(--soft)}
.cd{text-align:center}.cd-n{display:flex;justify-content:center;gap:12px;margin:10px 0 22px}.cd-n div{background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:14px 10px;min-width:80px}
.cd-n b{display:block;font-family:var(--font-h);font-size:clamp(28px,5vw,46px);line-height:1.1}.cd-n span{color:var(--soft);font-size:13px;font-weight:700}.cd .btns{justify-content:center}
.docs{list-style:none;margin:0;padding:0;display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))}
.doc,.gate summary{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center;padding:14px 16px;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);text-decoration:none;font-weight:800;cursor:pointer;list-style:none}
.doc .ic,.gate summary .ic{color:var(--brand)}.doc small,.gate summary small{color:var(--soft);font-weight:700}.gate summary::-webkit-details-marker{display:none}.gate[open] summary{border-end-start-radius:0;border-end-end-radius:0}
.gate .leadf{padding:16px;border:1px solid var(--line);border-top:0;border-end-start-radius:var(--r);border-end-end-radius:var(--r);background:var(--surface)}
.spacer.s-sm{height:8px}.spacer.s-md{height:28px}.spacer.s-lg{height:64px}.spacer hr{border:0;border-top:1px solid var(--line);margin:0}.blk:has(.spacer){padding:12px 0}
/* project pages */
.crumbs{font-size:14px;color:var(--soft);display:flex;flex-wrap:wrap;gap:6px;margin:18px 0 10px}.crumbs a{text-decoration:none}
.phero{position:relative;background:#0f172a;color:#fff;overflow:hidden;min-height:min(70vh,640px);display:flex;align-items:flex-end}.phero .hero-media{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.phero::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.1),rgba(0,0,0,.72))}.pcap{position:relative;z-index:1;padding-top:96px;padding-bottom:30px;width:100%}
.phero .crumbs,.phero .crumbs a,.phero .pplace{color:rgba(255,255,255,.88)}.ptitle{font-size:clamp(30px,4.6vw,52px);margin:0 0 6px}.pplace{margin:0 0 6px;display:flex;align-items:center;gap:6px;color:var(--soft)}
.tags{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.pprice{font-weight:800;font-size:20px;margin:6px 0 14px}.tools{display:flex;gap:8px;margin-top:12px}
.tool{display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-weight:800;cursor:pointer}.phero .tool{background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.35)}
.tool[aria-pressed=true]{background:#fee2e2;color:#b91c1c;border-color:#fecaca}.tool[aria-pressed=true] svg{fill:currentColor}
.psplit{display:grid;gap:26px;align-items:center}@media(min-width:900px){.psplit{grid-template-columns:1fr 1.1fr}}.ps-ph img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:var(--r)}.ptop{padding-top:6px}
.keyfacts{display:flex;flex-wrap:wrap;gap:12px}.keyfacts>.kf{flex:1 1 140px}.kf{background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:16px;display:grid;gap:4px}.kf .ic{color:var(--brand)}.kf b{font-size:20px}.kf span{color:var(--soft);font-size:14px}
.about-p{display:grid;gap:26px}@media(min-width:960px){.about-p:has(.lists){grid-template-columns:1.3fr 1fr}}.lists{display:grid;gap:18px}.rows h3{font-size:18px;margin:0 0 6px}
.list{columns:2 200px;padding:0;margin:0;list-style:none}.list li{break-inside:avoid;padding:5px 0;display:flex;gap:10px}.list li::before{content:"";flex:none;width:8px;height:8px;margin-top:10px;border-radius:50%;background:var(--accent)}.group{font-weight:800;margin:14px 0 2px}
.views{display:flex;gap:4px;background:var(--surface2);padding:4px;border-radius:999px;max-width:100%;overflow-x:auto;scrollbar-width:none}.views::-webkit-scrollbar{display:none}.vt{border:0;background:none;padding:7px 12px;white-space:nowrap;border-radius:999px;font:inherit;font-weight:800;cursor:pointer;color:var(--soft)}.vt[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:var(--shadow)}
.units{display:grid;gap:10px}.u{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:14px 16px;text-decoration:none}
.u:hover{border-color:var(--brand)}.u .t{font-weight:800}.u .facts{grid-column:1/-1}.u .p{font-weight:800;text-align:end}
.tscroll{overflow-x:auto;border:1px solid var(--line);border-radius:var(--r)}.utable{width:100%;border-collapse:collapse;background:var(--surface);color:var(--ink);font-size:14px}.utable th,.utable td{padding:11px 12px;border-bottom:1px solid var(--line);text-align:start;white-space:nowrap}.utable th{background:var(--surface2);font-weight:800}.utable tr:last-child td{border-bottom:0}.cmp th{min-width:110px}
.stack{margin-bottom:18px;overflow-x:auto}.stack h3{font-size:17px}.st-row{display:flex;gap:10px;align-items:center;padding:4px 0}.st-f{flex:none;width:76px;font-size:13px;font-weight:800;color:var(--soft)}
.st-u{display:flex;gap:6px}.st-c{display:grid;place-items:center;min-width:46px;height:40px;padding:0 6px;border-radius:8px;font-size:12px;font-weight:800;text-decoration:none;border:1px solid transparent;transition:transform .15s}.st-c:hover{transform:scale(1.08)}.st-c.dim{opacity:.18}
.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:13px;color:var(--soft);margin-top:10px}.legend i{display:inline-block;width:14px;height:14px;border-radius:4px;margin-inline-end:6px;vertical-align:-2px}
.mp{position:relative;border-radius:var(--r);overflow:hidden}.mp img{width:100%}.hs{position:absolute;width:22px;height:22px;transform:translate(-50%,-50%);display:grid;place-items:center;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.35);text-decoration:none}
.hs i{width:12px;height:12px;border-radius:50%;background:#9ca3af}.hs.s-available i{background:#10b981}.hs.s-on_hold i{background:#f59e0b}.hs.s-reserved i{background:#f97316}.hs.s-sold i{background:#6b7280}.hs:hover{transform:translate(-50%,-50%) scale(1.25);z-index:2}
.pay{display:grid;gap:18px}.pay-price{max-width:320px}.plan h3{font-size:18px}.stages{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.stage{background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--r);padding:16px;display:grid;gap:2px}.stage b{font-size:24px;color:var(--brand)}.stage span{font-weight:700}.stage small{color:var(--soft);font-weight:700;font-size:14px}
.prog{display:grid;gap:8px;margin-bottom:26px}.prog-n{display:flex;align-items:baseline;gap:8px}.prog-n b{font-size:32px;font-family:var(--font-h);color:var(--brand)}.prog-n span{color:var(--soft);font-weight:700}
.loc{display:grid;gap:22px}@media(min-width:960px){.loc:has(.rows){grid-template-columns:1.4fr 1fr}}
.dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:0}.dl div{background:var(--surface2);border-radius:calc(var(--r) * .7);padding:10px 14px}.dl dt{font-size:13px;color:var(--soft)}.dl dd{margin:0;font-weight:800}
.cols2{display:grid;gap:22px}@media(min-width:960px){.cols2{grid-template-columns:minmax(0,1.3fr) 1fr;align-items:start}}.aside-c{padding:8px 4px}
/* unit page */
.uhead{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end;justify-content:space-between;margin-bottom:18px}.uprice{display:grid;gap:8px;justify-items:end}.uprice b{font-size:26px}
.cols{display:grid;gap:26px;padding-bottom:20px}@media(min-width:1000px){.cols{grid-template-columns:minmax(0,1fr) 380px;align-items:start}.aside{position:sticky;top:90px}}
.u-cover img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:var(--r);margin-bottom:20px}.plan-img{margin:0 0 14px}.plan-img img{border-radius:calc(var(--r) * .7);background:#fff;border:1px solid var(--line)}.plan-img figcaption{font-size:14px;color:var(--soft);margin-top:6px}
.ugrid{grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr))}
/* owners */
.otabs{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0 24px}.otabs a{padding:9px 14px;border-radius:999px;text-decoration:none;font-weight:800;border:1px solid var(--line);background:var(--surface)}.otabs a[aria-current=page]{background:var(--ink);color:var(--surface);border-color:var(--ink)}.otabs form{margin-inline-start:auto}
.ohomes{grid-template-columns:repeat(auto-fill,minmax(min(100%,380px),1fr))}.ohome img{width:calc(100% + 44px);max-width:none;margin:-22px -22px 16px;aspect-ratio:16/8;object-fit:cover}.ohome .row{display:flex;justify-content:space-between;gap:10px;align-items:center}.ohome h2{font-size:20px;margin:0}
.oreqs{list-style:none;margin:0;padding:0}.oreq .row{display:flex;justify-content:space-between;gap:10px}.reply{background:var(--surface2);border-radius:calc(var(--r) * .7);padding:12px 14px;margin-top:10px}.reply p{margin:4px 0 0}
.page-center{min-height:70vh;display:flex;align-items:center;justify-content:center;text-align:center;padding:40px 16px}.page-center .logo{justify-content:center;margin-bottom:18px}.sec{padding-top:24px;padding-bottom:40px}
/* inside the builder */
.is-editor [data-block]{position:relative;cursor:pointer}.is-editor [data-block]:hover{outline:2px dashed var(--accent);outline-offset:-2px}
.is-editor [data-block].is-selected{outline:3px solid var(--accent);outline-offset:-3px}.is-editor .is-hidden{opacity:.42}.is-editor .pbar,.is-editor .fab,.is-editor .consent{display:none}
.is-editor .hdr{position:relative}.is-editor.over .hdr{position:absolute}
/* templates */
.t-classic .card,.t-classic .ucard,.t-classic .panel,.t-classic .feat,.t-classic .formwrap,.t-classic .calc{box-shadow:none}.t-classic .bh h2,.t-classic .stats{text-align:center}.t-classic .bh .lead{margin-inline:auto;text-align:center}
.t-classic .bh h2::after{content:"";display:block;width:56px;height:3px;background:var(--accent);margin:12px auto 0}
.t-bold h1,.t-bold h2,.t-bold .hero h1,.t-bold .hero h2{font-weight:900;letter-spacing:-.01em}.t-bold .hero h1,.t-bold .hero h2{font-size:clamp(38px,7vw,80px)}.t-bold .kicker{background:var(--accent);color:var(--accent-ink)}.t-bold .fi{background:var(--accent);color:var(--accent-ink)}
.t-elegant h1,.t-elegant h2,.t-elegant h3{font-weight:400;letter-spacing:.01em}.t-elegant .bh h2::after{content:"";display:block;width:64px;height:1px;background:var(--accent);margin-top:14px}.t-elegant .stat b,.t-elegant .stage b,.t-elegant .prog-n b,.t-elegant .calc-out b{color:var(--accent)}
.t-elegant .fi{background:transparent;border:1px solid var(--accent);color:var(--accent)}.t-elegant .kicker{background:transparent;border:1px solid rgba(255,255,255,.5)}.t-elegant .list li::before{background:var(--accent)}
.t-minimal .card,.t-minimal .ucard,.t-minimal .panel,.t-minimal .feat,.t-minimal .formwrap,.t-minimal .calc,.t-minimal .quote{box-shadow:none;border-color:var(--line)}@media(min-width:768px){.t-minimal .blk{padding:84px 0}.t-minimal .blk.sp-sm{padding:40px 0}}
.t-minimal .card:hover,.t-minimal .ucard:hover{transform:none;border-color:var(--ink)}.t-minimal .fi{background:transparent;color:var(--ink);width:auto;height:auto}
/* the dark surface */
.sf-dark .s-available{background:rgba(16,185,129,.16);color:#6ee7b7}.sf-dark .s-on_hold{background:rgba(245,158,11,.16);color:#fcd34d}.sf-dark .s-reserved{background:rgba(249,115,22,.16);color:#fdba74}.sf-dark .s-sold,.sf-dark .s-unknown{background:rgba(156,163,175,.16);color:#d1d5db}
.sf-dark .msg-ok{background:rgba(16,185,129,.16);color:#6ee7b7}.sf-dark .msg-err{background:rgba(239,68,68,.16);color:#fca5a5}.sf-dark .ph .badge{background:rgba(17,24,39,.85);color:#f3f4f6}.sf-dark .plan-img img{background:#fff}
@media(prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important;animation:none!important}}`;
