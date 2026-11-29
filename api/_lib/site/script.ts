/**
 * The site's only script, inlined at the end of every page (no extra request). It keeps
 * the ad tags and landing page the visitor arrived with (this tab only), sends the
 * forms without leaving the page (with open visit times when asked), filters and
 * switches a project's units, opens photos full screen, loads videos, tours and maps
 * only when asked, runs the calculators and the countdown, keeps saved homes on the
 * device, shares, asks for consent before the tags, counts visits without cookies,
 * signs owners in, and inside the builder lets a click choose a block.
 *
 * Pages work without it: forms post normally and the server answers with the page.
 * Written without template strings, so it can live inside one.
 */
export const SITE_SCRIPT = `(function(){
var S=window.__site||{},T=S.t||{};
function $(s,r){return (r||document).querySelector(s)}
function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))}
function on(el,ev,fn){if(el)el.addEventListener(ev,fn)}
var money=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
function price(n){return money.format(Math.round(n))+' '+(T.currency||'')}
function toast(msg){var t=$('.toast');if(!t){t=document.createElement('div');t.className='toast';t.setAttribute('role','status');document.body.appendChild(t)}t.textContent=msg;t.classList.add('on');clearTimeout(t._h);t._h=setTimeout(function(){t.classList.remove('on')},2600)}
function store(k,v){try{if(v===undefined)return JSON.parse(localStorage.getItem(k)||'null');localStorage.setItem(k,JSON.stringify(v))}catch(e){return null}}

// ---- where the visitor came from (this tab only)
var K=['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id','campaign_id','adset_id','ad_id','fbclid','gclid','gbraid','wbraid','ttclid','sccid','twclid','msclkid'];
var A=null;try{A=JSON.parse(sessionStorage.getItem('site_attr')||'null')}catch(e){A=null}
var q=new URLSearchParams(location.search),got={},n=0,entry=false;
K.forEach(function(k){var v=q.get(k);if(v){got[k]=v.slice(0,200);n++}});
// Google's own campaign id (gad_campaignid) is the campaign's id, which utm_id holds: kept when the address has no utm_id.
var gc=q.get('gad_campaignid');if(gc&&/^[0-9]{1,20}$/.test(gc)&&!got.utm_id){got.utm_id=gc;n++}
if(!A||n){entry=!A;A={a:n?got:(A&&A.a)||{},l:location.pathname,r:(document.referrer||'').slice(0,500)}}
try{sessionStorage.setItem('site_attr',JSON.stringify(A))}catch(e){}
function source(){var a=A.a||{},r=A.r||'';if(a.utm_source)return a.utm_source.toLowerCase();if(a.gclid||a.gbraid||a.wbraid)return 'google_ads';if(a.fbclid||a.campaign_id)return 'meta';if(a.ttclid)return 'tiktok';if(a.sccid)return 'snapchat';if(a.twclid)return 'x';
var h='';try{h=r?new URL(r).hostname:''}catch(e){h=''}if(!h||h===location.hostname)return 'direct';
if(/google\\./.test(h))return 'google';if(/facebook|instagram|fb\\.com/.test(h))return 'meta';if(/snapchat/.test(h))return 'snapchat';if(/tiktok/.test(h))return 'tiktok';if(/(^|\\.)(t\\.co|x\\.com|twitter\\.com)$/.test(h))return 'x';if(/bing\\./.test(h))return 'bing';if(/wa\\.me|whatsapp/.test(h))return 'whatsapp';return h.replace(/^www\\./,'')}

// ---- visit counts: no cookies, nothing about the visitor kept on the device
function send(kind,extra){if(!S.analytics)return;var a=A.a||{},p={action:'event',kind:kind,entry:kind==='view'&&entry,path:location.pathname,page:S.page,project_id:S.project_id||'',unit_id:S.unit_id||'',source:source(),medium:a.utm_medium||'',campaign:a.utm_campaign||'',lang:S.lang};
if(extra)for(var x in extra)p[x]=extra[x];
var body=JSON.stringify(p);try{if(navigator.sendBeacon&&navigator.sendBeacon('/api/site',new Blob([body],{type:'application/json'})))return}catch(e){}
fetch('/api/site',{method:'POST',headers:{'Content-Type':'application/json'},body:body,keepalive:true,credentials:'same-origin'}).catch(function(e){console.error('visit count',e)})}
send('view');
document.addEventListener('click',function(ev){var el=ev.target.closest&&ev.target.closest('[data-track]');if(el)send(el.getAttribute('data-track'))},true);

// ---- consent before the tags
var C=$('[data-consent]');
if(C){var choice=null;try{choice=localStorage.getItem('site_consent')}catch(e){choice=null}
if(!choice)C.hidden=false;
on($('[data-consent-yes]',C),'click',function(){try{localStorage.setItem('site_consent','yes')}catch(e){}C.hidden=true;if(window.__siteTags)window.__siteTags()});
on($('[data-consent-no]',C),'click',function(){try{localStorage.setItem('site_consent','no')}catch(e){}C.hidden=true})}

// ---- menus
var burger=$('.burger'),mnav=$('#mnav');
on(burger,'click',function(){var open=burger.getAttribute('aria-expanded')!=='true';burger.setAttribute('aria-expanded',String(open));mnav.hidden=!open;document.body.classList.toggle('nav-open',open)});
$$('.dd-t').forEach(function(b){on(b,'click',function(){var o=b.getAttribute('aria-expanded')!=='true';$$('.dd-t').forEach(function(x){x.setAttribute('aria-expanded','false');x.parentNode.classList.remove('open')});b.setAttribute('aria-expanded',String(o));b.parentNode.classList.toggle('open',o)})});
var hdr=$('[data-hdr]'),firstBlk=$('main > .blk');
if(hdr&&document.body.classList.contains('hd-overlay')&&firstBlk&&(firstBlk.classList.contains('b-hero')||($('.phero',firstBlk)))){
document.body.classList.add('over');var tick=function(){document.body.classList.toggle('scrolled',window.scrollY>40)};tick();window.addEventListener('scroll',tick,{passive:true})}

// ---- forms
function formData(f){var fd=new FormData(f),p={fields:{}};fd.forEach(function(v,k){if(k.indexOf('f_')===0){if(v)p.fields[k.slice(2)]=v}else p[k]=v});
p.consent_contact=!!$('[name=consent_contact]:checked',f);p.consent_marketing=!!$('[name=consent_marketing]:checked',f);
p.attribution=A.a||{};p.landing_path=A.l||'';p.referrer=A.r||'';p.page_path=location.pathname;return p}
function ics(at,subject){var d=new Date(at),e=new Date(d.getTime()+3600000);function f(x){return x.toISOString().replace(/[-:]/g,'').replace(/\\.\\d{3}/,'')}
var body=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//site//visit//EN','BEGIN:VEVENT','UID:'+f(d)+'@'+location.hostname,'DTSTAMP:'+f(new Date()),'DTSTART:'+f(d),'DTEND:'+f(e),'SUMMARY:'+subject.replace(/[,;\\n]/g,' '),'URL:'+location.href,'END:VEVENT','END:VCALENDAR'].join('\\r\\n');
return URL.createObjectURL(new Blob([body],{type:'text/calendar'}))}
function slotsFor(f){var box=$('[data-slots]',f);if(!box||box._loaded)return;box._loaded=true;var days=$('[data-days]',box),times=$('[data-times]',box),input=$('[name=visit_at]',box);
if(S.editor){days.textContent=T.slotsPreview||'';return}
days.textContent=T.slotsLoading||'';
fetch('/api/site?action=slots',{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(r){days.textContent='';var list=(r&&r.days)||[];
if(!list.length){days.textContent=T.noSlots||'';return}
var fmt=new Intl.DateTimeFormat(S.lang==='ar'?'ar-SA-u-ca-gregory-nu-latn':'en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'Asia/Riyadh'});
list.forEach(function(d,i){var b=document.createElement('button');b.type='button';b.className='chip';b.setAttribute('aria-pressed','false');b.textContent=fmt.format(new Date(d.date+'T12:00:00Z'));
b.onclick=function(){$$('.chip',days).forEach(function(x){x.setAttribute('aria-pressed','false')});b.setAttribute('aria-pressed','true');times.textContent='';input.value='';
d.slots.forEach(function(s){var t=document.createElement('button');t.type='button';t.className='chip time';t.setAttribute('aria-pressed','false');t.textContent=s.time;t.dir='ltr';
t.onclick=function(){$$('.time',times).forEach(function(x){x.setAttribute('aria-pressed','false')});t.setAttribute('aria-pressed','true');input.value=s.at};times.appendChild(t)})};
days.appendChild(b);if(i===0)b.click()})}).catch(function(e){console.error('visit times',e);days.textContent=T.noSlots||''})}
$$('form.leadf').forEach(function(f){
var box=$('[data-slots]',f);
function kindNow(){var k=$('[name=kind]:checked',f)||$('[name=kind]',f);return k?k.value:'interest'}
function sync(){if(!box)return;var v=kindNow()==='visit';box.hidden=!v;if(v)slotsFor(f)}
$$('[name=kind]',f).forEach(function(r){on(r,'change',sync)});sync();
on(f,'submit',function(ev){ev.preventDefault();if(f.getAttribute('data-preview')||S.editor)return;
var b=$('button[type=submit]',f),out=$('.msg-err',f),p=formData(f),label=b.textContent,subject=f.getAttribute('data-subject')||document.title;
b.disabled=true;b.textContent=T.sending||label;
fetch(f.action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p),credentials:'same-origin'})
.then(function(r){return r.json().catch(function(){return{ok:false}})}).then(function(r){
if(r&&r.ok){var m=document.createElement('div');m.className='msg msg-ok';m.setAttribute('role','status');
var t=document.createElement('p');t.textContent=(p.kind==='visit'&&p.visit_at?T.visitBooked:f.getAttribute('data-sent'))||'';m.appendChild(t);
if(r.document&&/^site\\/doc\\/[0-9a-f-]{36}\\.pdf$/.test(r.document)){var d=document.createElement('a');d.className='btn btn-primary';d.href=(S.media||'')+r.document;d.textContent=T.downloadReady||'';d.setAttribute('download','');d.target='_blank';d.rel='noopener';m.appendChild(d);send('download')}
if(p.kind==='visit'&&p.visit_at){var c=document.createElement('a');c.className='btn btn-secondary';c.href=ics(p.visit_at,subject);c.download='visit.ics';c.textContent=T.addToCalendar||'';m.appendChild(c)}
f.replaceWith(m);try{if(window.__siteLead)window.__siteLead(p.kind||'interest',subject,r.id)}catch(e){console.error(e)}}
else{out.hidden=false;out.textContent=(r&&r.message)||S.failed||'';b.disabled=false;b.textContent=label}})
.catch(function(e){console.error('request form',e);out.hidden=false;out.textContent=S.failed||'';b.disabled=false;b.textContent=label})})});

// ---- units: filters and views
$$('[data-units]').forEach(function(list){var sec=list.closest('section')||document,chips=$$('[data-filter]',sec),empty=$('[data-units-empty]',sec);
function apply(key,val){var shown=0;$$('[data-state]',list).forEach(function(u){var ok=key==='all'||u.getAttribute('data-'+key)===val;if(u.classList.contains('st-c')){u.classList.toggle('dim',!ok)}else{u.hidden=!ok;if(ok&&!u.closest('[hidden]'))shown++}});
if(empty)empty.hidden=shown>0||!!$('.uview[data-pane=stack]:not([hidden])',list)}
chips.forEach(function(c){on(c,'click',function(){chips.forEach(function(x){x.setAttribute('aria-pressed',x===c?'true':'false')});apply(c.getAttribute('data-filter'),c.getAttribute('data-value'))})});
$$('[data-view]',sec).forEach(function(v){on(v,'click',function(){$$('[data-view]',sec).forEach(function(x){x.setAttribute('aria-pressed',x===v?'true':'false')});$$('.uview',list).forEach(function(p){p.hidden=p.getAttribute('data-pane')!==v.getAttribute('data-view')});var on2=$('[data-filter][aria-pressed=true]',sec);apply(on2?on2.getAttribute('data-filter'):'all',on2?on2.getAttribute('data-value'):'')})})});
$$('[data-cards]').forEach(function(bar){var list=$('[data-card-list]');$$('[data-filter]',bar).forEach(function(c){on(c,'click',function(){$$('[data-filter]',bar).forEach(function(x){x.setAttribute('aria-pressed',x===c?'true':'false')});var v=c.getAttribute('data-value');$$('.card',list).forEach(function(k){k.hidden=c.getAttribute('data-filter')!=='all'&&k.getAttribute('data-city')!==v})})})});

// ---- photos full screen
var LB=$('[data-lb]'),lbList=[],lbAt=0;
function lbShow(i){if(!lbList.length)return;lbAt=(i+lbList.length)%lbList.length;var img=$('img',LB);img.src=lbList[lbAt];LB.hidden=false;document.body.classList.add('lb-open')}
function lbClose(){LB.hidden=true;document.body.classList.remove('lb-open')}
document.addEventListener('click',function(ev){var a=ev.target.closest&&ev.target.closest('[data-lb-item]');if(!a||!LB||S.editor)return;ev.preventDefault();var g=a.closest('[data-gallery]')||a.parentNode;lbList=$$('[data-lb-item]',g).map(function(x){return x.href});lbShow(lbList.indexOf(a.href))});
if(LB){on($('[data-lb-close]',LB),'click',lbClose);on($('[data-lb-prev]',LB),'click',function(){lbShow(lbAt-1)});on($('[data-lb-next]',LB),'click',function(){lbShow(lbAt+1)});
on(LB,'click',function(ev){if(ev.target===LB)lbClose()});document.addEventListener('keydown',function(ev){if(LB.hidden)return;if(ev.key==='Escape')lbClose();if(ev.key==='ArrowLeft')lbShow(lbAt+(S.lang==='ar'?1:-1));if(ev.key==='ArrowRight')lbShow(lbAt+(S.lang==='ar'?-1:1))});
var x0=null;on(LB,'touchstart',function(e){x0=e.touches[0].clientX});on(LB,'touchend',function(e){if(x0===null)return;var dx=e.changedTouches[0].clientX-x0;if(Math.abs(dx)>40)lbShow(lbAt+((dx<0)===(S.lang!=='ar')?1:-1));x0=null})}

// ---- videos, tours and maps load when asked
$$('.facade img').forEach(function(i){function drop(){i.remove()}if(i.complete&&!i.naturalWidth)drop();else on(i,'error',drop)});
$$('[data-embed]').forEach(function(b){on(b,'click',function(){if(S.editor)return;var f=document.createElement('iframe');f.src=b.getAttribute('data-embed');f.title=b.getAttribute('aria-label')||'';f.allow='autoplay; fullscreen; picture-in-picture; xr-spatial-tracking; gyroscope; accelerometer';f.setAttribute('allowfullscreen','');f.loading='lazy';f.referrerPolicy='strict-origin-when-cross-origin';f.className=b.className.replace('facade','frame');b.replaceWith(f)})});

// ---- calculators
function num(s){s=String(s||'').replace(/[\\u0660-\\u0669]/g,function(d){return d.charCodeAt(0)-1632}).replace(/[\\u06F0-\\u06F9]/g,function(d){return d.charCodeAt(0)-1776}).replace(/\\u066B/g,'.').replace(/[\\u066C,\\s]/g,'');var n=parseFloat(s);return isFinite(n)?n:0}
$$('[data-calc=mortgage]').forEach(function(c){function v(n){var i=$('[name='+n+']',c);if(!i)return 0;var x=num(i.value),lo=parseFloat(i.getAttribute('data-min')),hi=parseFloat(i.getAttribute('data-max'));if(isFinite(lo))x=Math.max(lo,x);if(isFinite(hi))x=Math.min(hi,x);return x}
function run(){var loan=Math.max(0,v('price')*(1-v('down')/100)),r=v('rate')/100/12,m=Math.max(1,Math.round(v('years')*12)),pay=r?loan*r/(1-Math.pow(1+r,-m)):loan/m;
$('[data-out=monthly]',c).textContent=price(pay);$('[data-out=loan]',c).textContent=price(loan)}
$$('input',c).forEach(function(i){on(i,'input',run)})});
$$('[data-pay]').forEach(function(p){var i=$('[data-pay-price]',p);if(!i)return;on(i,'input',function(){var v=num(i.value);$$('[data-pct]',p).forEach(function(s){s.textContent=price(v*parseFloat(s.getAttribute('data-pct'))/100)})})});

// ---- countdown
$$('[data-until]').forEach(function(c){var until=Date.parse(c.getAttribute('data-until'));function tick(){var left=Math.max(0,until-Date.now());
var parts={days:Math.floor(left/86400000),hoursShort:Math.floor(left/3600000)%24,minutes:Math.floor(left/60000)%60,seconds:Math.floor(left/1000)%60};
for(var k in parts){var el=$('[data-cd='+k+']',c);if(el)el.textContent=parts[k]}if(left<=0){clearInterval(h);c.classList.add('ended')}}var h=setInterval(tick,1000);tick()});

// ---- numbers count up when they come into view
if('IntersectionObserver' in window&&!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;io.unobserve(e.target);var el=e.target,txt=el.textContent,m=/^([^0-9]*)([0-9][0-9,]*)(.*)$/.exec(txt);if(!m)return;var end=parseInt(m[2].replace(/,/g,''),10);if(!(end>3))return;var t0=null;
function step(t){if(!t0)t0=t;var k=Math.min(1,(t-t0)/900);el.textContent=m[1]+money.format(Math.round(end*k))+m[3];if(k<1)requestAnimationFrame(step)}requestAnimationFrame(step)})},{threshold:.4});$$('[data-count]').forEach(function(el){io.observe(el)})}

// ---- saved homes, on this device only
function favs(){var f=store('site_favs');return Array.isArray(f)?f:[]}
function favCount(){var n=favs().length;$$('[data-fav-count]').forEach(function(b){b.hidden=!n;b.textContent=n})}
$$('[data-fav]').forEach(function(b){var item={};try{item=JSON.parse(b.getAttribute('data-fav'))}catch(e){item={}}
function paint(){var on2=favs().some(function(x){return x.url===item.url});b.setAttribute('aria-pressed',String(on2));var l=$('[data-fav-label]',b);if(l)l.textContent=on2?T.saved:T.save}
on(b,'click',function(){var list=favs(),i=-1;list.forEach(function(x,j){if(x.url===item.url)i=j});if(i>=0)list.splice(i,1);else{list.unshift(item);list=list.slice(0,50);send('favorite')}store('site_favs',list);paint();favCount()});paint()});
favCount();
var FL=$('[data-favorites]');
function renderFavs(){if(!FL)return;var list=favs();if(!list.length)return;FL.textContent='';
var grid=document.createElement('div');grid.className='grid ugrid';list.forEach(function(x){var a=document.createElement('a');a.className='ucard';a.href=x.url;
if(x.image){var ph=document.createElement('div');ph.className='ph sm';var im=document.createElement('img');im.src=x.image;im.alt='';im.loading='lazy';ph.appendChild(im);a.appendChild(ph)}
var bd=document.createElement('div');bd.className='bd';var h=document.createElement('h3');h.textContent=x.title||'';bd.appendChild(h);var m=document.createElement('div');m.className='muted';m.textContent=[x.project,x.place].filter(Boolean).join(' — ');bd.appendChild(m);
var pr=document.createElement('div');pr.className='price';pr.textContent=x.price||'';bd.appendChild(pr);var rm=document.createElement('button');rm.type='button';rm.className='btn btn-secondary';rm.textContent=T.remove||'';rm.onclick=function(ev){ev.preventDefault();store('site_favs',favs().filter(function(y){return y.url!==x.url}));renderFavs();favCount()};bd.appendChild(rm);a.appendChild(bd);grid.appendChild(a)});
FL.appendChild(grid);if(list.length>1){var h2=document.createElement('h2');h2.textContent=T.compare||'';FL.appendChild(h2);var wrap=document.createElement('div');wrap.className='tscroll';var tb=document.createElement('table');tb.className='utable cmp';
var rows=[['',function(x){return x.title}],[T.price,function(x){return x.price}],[T.area,function(x){return x.area}],[T.bedrooms,function(x){return x.bedrooms}],[T.floor,function(x){return x.floor}],[T.status,function(x){return x.stateLabel}]];
rows.forEach(function(r){var tr=document.createElement('tr');var th=document.createElement('th');th.textContent=r[0]||'';tr.appendChild(th);list.forEach(function(x){var td=document.createElement('td');td.textContent=r[1](x)||'—';tr.appendChild(td)});tb.appendChild(tr)});wrap.appendChild(tb);FL.appendChild(wrap)}}
renderFavs();

// ---- sharing
$$('[data-share]').forEach(function(b){on(b,'click',function(){var d={title:document.title,url:location.href};send('share');
if(navigator.share){navigator.share(d).catch(function(e){if(e&&e.name!=='AbortError')console.error('share',e)});return}
if(navigator.clipboard){navigator.clipboard.writeText(location.href).then(function(){toast(T.copied)}).catch(function(e){console.error('copy',e)})}})});

// ---- the owners' area
function post(f,p,done){var err=$('[data-owner-error]')||$('.msg-err',f),b=$('button[type=submit]',f),label=b?b.textContent:'';if(b){b.disabled=true;b.textContent=T.sending||label}
p.lang=S.lang;fetch('/api/site',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p),credentials:'same-origin'}).then(function(r){return r.json().catch(function(){return{ok:false}})})
.then(function(r){if(b){b.disabled=false;b.textContent=label}if(r&&r.ok){if(err)err.hidden=true;done(r)}else if(err){err.hidden=false;err.textContent=(r&&r.message)||S.failed||''}})
.catch(function(e){console.error('owners',e);if(b){b.disabled=false;b.textContent=label}if(err){err.hidden=false;err.textContent=S.failed||''}})}
var OS=$('[data-owner-start]'),OV=$('[data-owner-verify]');
on(OS,'submit',function(ev){ev.preventDefault();var phone=$('[name=phone]',OS).value;post(OS,{action:'owner_start',phone:phone},function(){OS.hidden=true;OV.hidden=false;$('[name=phone]',OV).value=phone;$('[name=code]',OV).focus()})});
on(OV,'submit',function(ev){ev.preventDefault();post(OV,{action:'owner_verify',phone:$('[name=phone]',OV).value,code:$('[name=code]',OV).value},function(){location.reload()})});
$$('[data-owner-request]').forEach(function(f){on(f,'submit',function(ev){ev.preventDefault();var p=formData(f);post(f,{action:'owner_request',category:p.category,message:p.message,reservation_id:p.reservation_id},function(){location.href=location.pathname+'?sent=1'})})});
$$('[data-owner-signout]').forEach(function(f){on(f,'submit',function(ev){ev.preventDefault();post(f,{action:'owner_signout'},function(){location.href=location.pathname.replace(/\\/owners.*/,'/owners')})})});

// ---- inside the builder: a click chooses a block, links lead nowhere
if(S.editor){document.addEventListener('click',function(ev){var a=ev.target.closest&&ev.target.closest('a,button,summary,input,select,textarea,label');var blk=ev.target.closest&&ev.target.closest('[data-block]');
if(a&&!(a.tagName==='BUTTON'&&(a.hasAttribute('data-view')||a.hasAttribute('data-filter')||a.classList.contains('chip'))))ev.preventDefault();
if(blk&&window.parent!==window)window.parent.postMessage({type:'site-block',id:blk.getAttribute('data-block')},'*')},true);
window.addEventListener('message',function(ev){var d=ev.data||{};if(d.type!=='site-select')return;$$('[data-block].is-selected').forEach(function(x){x.classList.remove('is-selected')});var el=d.id&&$('[data-block="'+d.id+'"]');if(el){el.classList.add('is-selected');if(d.scroll)el.scrollIntoView({behavior:'smooth',block:'start'})}})}
})();`;
