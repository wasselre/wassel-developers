/**
 * The management contract for one version of a contract request (migration 20261205140000), as the owner reads it:
 * Arabic HTML printed by the browser (the only client path that shapes Arabic correctly; see openPrintPdf in
 * src/lib/documents/export.ts), with self-hosted fonts and Latin digits. The company's customer reads it, so it carries
 * the company's identity from its profile, never Wassel's (product rule 4). It shows the version's facts, then the
 * office's standard clauses from Property settings (contract_clauses), then the signatures. Nothing here computes money:
 * the amounts are printed as the request holds them.
 */
import type {Row} from './api';
import {FEE_BASIS} from './labels';
import {formatDate,toDateValue} from '@/components/ui/standard/dates';
import {latinDigits,money,number,phone as phoneText} from '@/components/ui/standard/format';
import {CUSTOMER_COLORS,companyLegalName,companyMarkHtml,companyPrimaryColor,documentFontFaces,type PublicCompanyProfile} from '@/lib/companyProfile/format';

export const CONTRACT_CLAUSES_PLACEHOLDER='تُضاف هنا البنود القانونية المعتمدة من إعدادات إدارة الأملاك.';
const ID_TYPE:Record<string,string>={national_id:'هوية وطنية',iqama:'إقامة',passport:'جواز سفر',commercial_registration:'سجل تجاري',other:'هوية أخرى'};
const UNIT_STATE:Record<string,string>={leased:'مؤجرة',vacant_ready:'شاغرة جاهزة',needs_preparation:'تحتاج تجهيز'};

export interface ContractVersionInput{
 /** The request's record (app_pm_contract_request): its number, and the owner's name when the owner is on file. */
 request:Row;
 /** One item of the record's versions: its number, data and owner_party_id. */
 version:Row;
 /** Property settings' contract_clauses; empty prints the marked placeholder. */
 clauses:string;
 profile:PublicCompanyProfile;
 logoUrl?:string|null;
 origin?:string;
 now?:Date;
}

const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const text=(value:unknown)=>value===null||value===undefined?'':String(value).trim();
const list=(value:unknown)=>(Array.isArray(value)?value:[]) as Row[];
/** Numbers, codes and phones never reverse inside Arabic text (B6.6). */
const iso=(value:string)=>`<bdi dir="ltr">${esc(latinDigits(value))}</bdi>`;
/** A contract always writes the year, so the date is formatted against a reference far from it. */
const day=(value:unknown)=>{const raw=text(value).slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return '—';try{return esc(formatDate(raw,new Date('1900-01-01T12:00:00+03:00'),'ar'));}catch{return esc(raw);}};
const amount=(value:unknown)=>{const n=Number(value);return value===null||value===undefined||value===''||!Number.isFinite(n)?'—':iso(money(n,'ar'));};
const percent=(value:unknown)=>{const n=Number(value);return value===null||value===undefined||value===''||!Number.isFinite(n)?'':iso(number(n,3)+'%');};
const yes=(value:unknown)=>value===false?'لا':'نعم';
const blank='<span class="blank"></span>';

/** The data of the version: its own copy, or the record's when the version predates per-version data. */
function versionData(request:Row,version:Row):Row{
 if(version.data&&typeof version.data==='object')return version.data as Row;
 return Number(version.version)===Number(request.version)?((request.data??{}) as Row):{};
}

export function contractVersionTitle(request:Row,version:Row){return `عقد إدارة أملاك - ${text(request.number)} - النسخة ${text(version.version)}`;}

/** The whole document, ready to print; every value is escaped. */
export function contractVersionHtml({request,version,clauses,profile,logoUrl=null,origin='',now=new Date()}:ContractVersionInput):string{
 const data=versionData(request,version),owner=(data.owner??{}) as Row,terms=(data.terms??{}) as Row,buildings=list(data.buildings),units=[...list(data.units),...list(data.existing_units).map((u):Row=>({label:[text(u.label),text(u.unit_number)].filter(Boolean).join(" ")}))],counts=list(data.unit_counts);
 const onFile=!!(version.owner_party_id??(Number(version.version)===Number(request.version)?request.owner_party_id:null));
 const ownerName=onFile?text(request.owner):text(owner.name_ar)||text(owner.name_en)||text(request.owner);
 const office=companyLegalName(profile,'ar'),accent=companyPrimaryColor(profile),number_=text(request.number),v=text(version.version);
 const fact=(label:string,value:string)=>`<tr><th>${esc(label)}</th><td>${value}</td></tr>`;
 const firstParty=[fact('الاسم',ownerName?esc(ownerName):blank),
  ...(onFile?[]:[fact('الهوية',owner.id_type&&text(owner.id_number)?`${esc(ID_TYPE[text(owner.id_type)]??'هوية')} ${iso(text(owner.id_number))}`:blank),fact('الجوال',text(owner.phone)?iso(phoneText(text(owner.phone))):blank)])].join('');
 const buildingName=(b:Row)=>text(b.name_ar)||text(b.name_en)||'—';
 const buildingBlocks=buildings.length?buildings.map((b,index)=>{
  const picked=(b.place??{}) as Row,place=[text(picked.district_ar)||text(b.district),text(picked.city_ar)||text(b.city),text(picked.region_ar),text(b.address)].filter(Boolean).join('، ');
  const areas=list(b.common_areas).map(c=>text(c.label_ar)||text(c.label_en)).filter(Boolean).join('، ');
  return `<div class="building"><h3>${esc(buildings.length>1?`المبنى ${index+1}: `:'المبنى: ')}${esc(buildingName(b))}${text(b.building_number)?` · رقم ${iso(text(b.building_number))}`:''}</h3>
   <p>العنوان: ${place?esc(place):'—'}</p><p>المرافق المشتركة: ${areas?esc(areas):'لا توجد'}</p></div>`;
 }).join(''):'<p>لا مباني محددة في هذه النسخة.</p>';
 const byKey=new Map(buildings.map(b=>[text(b.key),b]));
 const showBuilding=buildings.length>1;
 const unitRows=units.map(u=>`<tr><td>${esc(text(u.label)||'—')}</td>${showBuilding?`<td>${esc(byKey.has(text(u.building_key))?buildingName(byKey.get(text(u.building_key)) as Row):'—')}</td>`:''}<td>${text(u.floor)?iso(text(u.floor)):'—'}</td><td>${text(u.area)&&Number.isFinite(Number(u.area))?iso(number(Number(u.area),2)):text(u.area)?iso(text(u.area)):'—'}</td><td>${text(u.bedrooms)?iso(text(u.bedrooms)):'—'}</td><td>${esc(UNIT_STATE[text(u.state)]??'—')}</td></tr>`).join('');
 const countRows=counts.map(c=>`<tr><td>${esc(text(c.unit_type)||'—')}</td>${showBuilding?`<td>${esc(byKey.has(text(c.building_key))?buildingName(byKey.get(text(c.building_key)) as Row):'—')}</td>`:''}<td>${iso(text(c.count)||'—')}</td><td>${text(c.area_from)&&text(c.area_to)&&text(c.area_from)!==text(c.area_to)?iso(text(c.area_from))+' – '+iso(text(c.area_to)):text(c.area_from)||text(c.area_to)?iso(text(c.area_from)||text(c.area_to)):'—'}</td><td>${esc(text(c.notes)||'—')}</td></tr>`).join('');
 // Unit counts (owner decision 6 Dec 2026): the contract names the types and how many; the units are listed after approval.
 const countTable=counts.length?`<table class="units"><thead><tr><th>نوع الوحدات</th>${showBuilding?'<th>المبنى</th>':''}<th>العدد</th><th>المساحة م² (تقريبية)</th><th>ملاحظات</th></tr></thead><tbody>${countRows}</tbody></table>`:'';
 const unitTable=counts.length&&!units.length?countTable:units.length?`<table class="units"><thead><tr><th>الوحدة</th>${showBuilding?'<th>المبنى</th>':''}<th>الدور</th><th>المساحة م²</th><th>غرف النوم</th><th>الحالة</th></tr></thead><tbody>${unitRows}</tbody></table>`:'<p>لا وحدات محددة في هذه النسخة.</p>';
 const basis=text(terms.fee_basis),feeWords=FEE_BASIS[basis]?.[0]??'—';
 const fee=basis==='percent_of_collected'?`${esc(feeWords)}: ${percent(terms.fee_percent)||'—'}`:basis==='fixed_monthly'?`${esc(feeWords)}: ${amount(terms.fee_fixed)} شهرياً`:esc(feeWords);
 const vat=percent(terms.vat_percent);
 const clauseText=text(clauses);
 const general=clauseText?`<div class="clauses">${esc(latinDigits(clauseText))}</div>`:`<p class="placeholder">${esc(CONTRACT_CLAUSES_PLACEHOLDER)}</p>`;
 const signature=(title:string,name:string)=>`<div class="sign"><h3>${esc(title)}</h3><p>الاسم: ${name?esc(name):blank}</p><p>التوقيع: ${blank}</p><p>التاريخ: ${blank}</p></div>`;
 const mark=companyMarkHtml(profile,logoUrl,'ar','max-height:56px;max-width:220px');
 const title=contractVersionTitle(request,version);
 const prepared=day(toDateValue(now));
 const {text:ink,soft,line,tint}=CUSTOMER_COLORS;
 return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
${documentFontFaces(origin)}
@page{size:A4;margin:18mm 16mm 20mm}
*{box-sizing:border-box}
body{font-family:Tajawal,Arial,sans-serif;font-weight:500;color:${ink};background:#fff;margin:0;font-size:14px;line-height:1.7}
main{max-width:178mm;margin:0 auto}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid ${accent};padding-bottom:12px;margin-bottom:16px}
header h1{font-size:22px;margin:0;font-weight:700}
header p{margin:2px 0;color:${soft}}
h2{font-size:16px;font-weight:700;margin:18px 0 8px;color:${accent}}
h3{font-size:14px;font-weight:700;margin:8px 0 4px}
p{margin:0 0 4px}
table{border-collapse:collapse;width:100%;margin:4px 0 8px}
th,td{border:1px solid ${line};padding:5px 8px;text-align:start;vertical-align:top}
th{background:${tint};font-weight:700}
table.facts th{width:32%}
.parties{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.building{margin-bottom:6px}
.clauses{white-space:pre-wrap}
.placeholder{border:1px dashed ${soft};padding:8px 10px;color:${soft}}
.signatures{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:24px;page-break-inside:avoid}
.sign{border-top:1px solid ${line};padding-top:8px}
.blank{display:inline-block;min-width:150px;border-bottom:1px solid ${ink};height:1.2em;vertical-align:bottom}
footer{margin-top:24px;border-top:1px solid ${line};padding-top:8px;color:${soft};font-size:12px}
bdi{unicode-bidi:isolate}
</style>
</head>
<body>
<main>
<header><div><h1>عقد إدارة أملاك</h1><p>طلب التعاقد ${iso(number_)} · النسخة ${iso(v)}</p></div><div>${mark}</div></header>
<h2>الأطراف</h2>
<div class="parties">
<div><h3>الطرف الأول (المالك)</h3><table class="facts">${firstParty}</table></div>
<div><h3>الطرف الثاني (المكتب)</h3><table class="facts">${fact('الاسم',office?esc(office):blank)}</table></div>
</div>
<h2>أولاً: العقار</h2>
${buildingBlocks}
${unitTable}
<h2>ثانياً: المدة</h2>
<table class="facts">${fact('تبدأ في',day(terms.starts_on))}${fact('تنتهي في',text(terms.ends_on)?day(terms.ends_on):'مفتوحة المدة')}</table>
<h2>ثالثاً: الأتعاب</h2>
<table class="facts">${fact('أتعاب المكتب',fee)}${vat?fact('ضريبة القيمة المضافة على الأتعاب',vat):''}</table>
<h2>رابعاً: صلاحيات المكتب</h2>
<table class="facts">${fact('تحصيل الإيجار',yes(terms.can_collect_rent))}${fact('توقيع عقود الإيجار',yes(terms.can_sign_leases))}${fact('تسويق الوحدات',yes(terms.can_market))}</table>
<h2>خامساً: الحدود المالية</h2>
<table class="facts">${fact('حد اعتماد الصيانة',amount(terms.repair_limit??0))}${fact('المبلغ المحتجز',amount(terms.reserve_amount??0))}</table>
<h2>سادساً: البنود العامة</h2>
${general}
<div class="signatures">${signature('الطرف الأول (المالك)',ownerName)}${signature('الطرف الثاني (المكتب)',office)}</div>
<footer>طلب ${iso(number_)} · النسخة ${iso(v)} · أُعدّ في ${prepared}</footer>
</main>
<script>(function(){var images=Array.prototype.slice.call(document.images).map(function(image){return image.complete?Promise.resolve():new Promise(function(done){image.onload=done;image.onerror=done;});});Promise.all([document.fonts.ready].concat(images)).then(function(){setTimeout(function(){window.print();},150);});})();</script>
</body>
</html>`;
}

/** Opens the contract in a new window and prints it; false when the browser blocked the window. */
export function printContractVersion(input:ContractVersionInput):boolean{
 const w=window.open('','_blank');
 if(!w)return false;
 w.document.open();
 w.document.write(contractVersionHtml({origin:window.location.origin,...input}));
 w.document.close();
 return true;
}
