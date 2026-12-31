// After the AI, by code: a status without printed words is emptied and asked; the currency is checked once per file.
const cl=s=>String(s??'').normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u0640\u064b-\u0652]/g,'').replace(/[أإآ]/g,'ا');
const WORD={available:/متاح|متوفر|متبقي|شاغر|للبيع|available|for sale|vacant/i,reserved:/محجوز|حجز|عربون|reserved|book(?:ed|ing)|pre[\s_-]*book|on hold|\bhold\b/i,sold:/مباع|مبيع|بيعت|تم البيع|sold/i},NOT=/غير\s*(?:متاح|متوفر)|not\s+available|unavailable/i;
export const meaning=w=>{const t=cl(w);if(!t.trim()||NOT.test(t))return null;const m=Object.keys(WORD).filter(k=>WORD[k].test(t));return m.length===1?m[0]:null};
// Settled 26 Dec: booked_paid and pre_booking = reserved ("book(ed|ing)", "pre_book" above), so they raise no question. A floor heading that says "both available" gives the status (prompt.mjs).
export const RIYAL=/ريال|ر\s*\.?\s*س|sar\b|sr\b|riyal|rial|﷼|\u20c1/i;
/** units: AI rows of one file. Changes status in place, returns the questions per row. */
export function statusRule(u){const ask=[],s=u.status==='unknown'?null:u.status??null;if(s){const m=meaning(u.status_words);
if(u.status_basis==='none'||!cl(u.status_words).trim()){u.status='unknown';ask.push('status: no printed word gives it')}
else if(m&&m!==s){u.status='unknown';ask.push(`status: the words "${u.status_words}" do not say ${s}`)}
else if(!m)ask.push(`status: please check the words "${u.status_words}"`)}
if((!s||u.status==='unknown')&&u.status_mark)ask.push(`status: shown only by a colour or mark (${u.status_mark}), no printed meaning`);return ask}
/** currencies printed on the pages that hold prices -> {file questions, other: true when prices are not riyals} */
export function currencyRule(list,hasPrice){const c=[...new Set(list.map(x=>cl(x).trim()).filter(Boolean))],bad=c.filter(x=>!RIYAL.test(x));if(!hasPrice)return{file:[],other:false};if(bad.length)return{file:[`the prices are not in riyals or not only: ${bad.join(', ')}`],other:true};if(!c.length)return{file:['the file prints no currency beside its prices: are they riyals?'],other:false};return{file:[],other:false}}

/** Fix 1 for price lists (26 Dec 2026): the floor column against the unit number. Which part of the number goes with the floor is LEARNED from each file. It is used only when that part
 *  fits at least FIT of the rows; rows that break it are asked, with both values. No usable part = no check (and the file says so). rows: [{row, code, floor}] */
export const FLOOR_CHECK={FIT:0.95,MIN_ROWS:20,MIN_PER_VALUE:5};
export function floorCheck(rows,{FIT,MIN_ROWS,MIN_PER_VALUE}=FLOOR_CHECK){
const parts=c=>{const t=String(c??'').match(/\d+|[A-Za-z\u0600-\u06ff]+/g)??[],o={};t.forEach((x,i)=>{o[`part ${i+1}`]=x;o[`part ${t.length-i} from the end`]=x;if(/^\d{3,4}$/.test(x))o[`hundreds of part ${t.length-i} from the end`]=x.slice(0,-2)});return o};
const L=rows.filter(r=>r.code&&r.floor).map(r=>({r,p:parts(r.code),f:String(r.floor).trim()}));if(L.length<MIN_ROWS||new Set(L.map(x=>x.f)).size<2)return{used:null,why:'too few rows with a number and a floor, or one floor only',bad:[]};
let best=null;for(const k of new Set(L.flatMap(x=>Object.keys(x.p)))){const X=L.filter(x=>x.p[k]!==undefined);if(X.length<.95*L.length)continue;const g={};X.forEach(x=>{const c=(g[x.p[k]]??={});c[x.f]=(c[x.f]??0)+1});const top=Object.fromEntries(Object.entries(g).map(([v,c])=>[v,Object.entries(c).sort((a,b)=>b[1]-a[1])[0][0]])),vals=Object.keys(g).length,floors=new Set(Object.values(top)).size,hit=X.filter(x=>top[x.p[k]]===x.f).length/X.length;
if(floors<2||vals>3*floors||X.length/vals<MIN_PER_VALUE)continue;const s=hit-.002*vals;if(!best||s>best.s)best={k,s,hit,top,X}}
if(!best||best.hit<FIT)return{used:null,why:best?`the best part of the number fits only ${(100*best.hit).toFixed(1)}% of the rows`:'no part of the unit number goes with the floor',bad:[]};
return{used:best.k,hit:best.hit,top:best.top,bad:best.X.filter(x=>best.top[x.p[best.k]]!==x.f).map(x=>({row:x.r.row,code:x.r.code,ask:`floor: the floor column says "${x.f}", the unit number ${x.r.code} says "${best.top[x.p[best.k]]}". Which is right?`}))}}
