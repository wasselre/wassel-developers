/**
 * The tenant's receipt for a verified payment (change 11, docs/pm-daily-money.md). The tenant is the company's customer,
 * so the receipt carries the company's identity from its profile (logo or name, legal name, contact line), never
 * Wassel's (product rule 4). It is printed by the browser (the only client path that shapes Arabic correctly, as the
 * management contract does), and it exists only after verification: app_pm_rent_receipt_document refuses a receipt that
 * is not verified. Every amount is the server's: what the receipt paid is its own allocations, made at verification.
 */
import type {Row} from '@/lib/propertyManagement/api';
import {DUE_KIND,METHODS} from '@/lib/propertyManagement/labels';
import {formatDate} from '@/components/ui/standard/dates';
import {latinDigits,phone as phoneText} from '@/components/ui/standard/format';
import {documentMoney} from '@/lib/propertyManagement/documentMoney';
import {amountInWords} from '@/components/ui/standard/money';
import {CUSTOMER_COLORS,companyDisplayName,companyLegalName,companyMarkHtml,companyPrimaryColor,companyWebsiteLabel,documentFontFaces,type PublicCompanyProfile} from '@/lib/companyProfile/format';

export interface ReceiptDocumentInput{doc:Row;profile:PublicCompanyProfile;logoUrl?:string|null;lang:'ar'|'en';origin?:string}
const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const text=(value:unknown)=>value===null||value===undefined?'':String(value).trim();
/** Numbers, codes and phones never reverse inside Arabic text (B6.6). */
const iso=(value:string)=>`<bdi dir="ltr">${esc(latinDigits(value))}</bdi>`;
/** A receipt always writes the year, so the date is formatted against a reference far from it. */
const day=(value:unknown,lang:'ar'|'en')=>{const raw=text(value).slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return '—';try{return esc(formatDate(raw,new Date('1900-01-01T12:00:00+03:00'),lang));}catch{return esc(raw);}};
const amount=(value:unknown,lang:'ar'|'en')=>{const n=Number(value);return value===null||value===undefined||value===''||!Number.isFinite(n)?'—':iso(documentMoney(n,lang));};
/** The receipt's short reference: the start of its id (the record has no separate receipt number). */
export const receiptReference=(id:unknown)=>text(id).replace(/-/g,'').slice(0,8).toUpperCase();

export function receiptTitle(doc:Row,lang:'ar'|'en'){const ref=receiptReference((doc.receipt as Row|null)?.id);return lang==='ar'?`سند قبض ${ref}`:`Payment receipt ${ref}`;}

export function receiptHtml({doc,profile,logoUrl=null,lang,origin=''}:ReceiptDocumentInput):string{
 const w=(ar:string,en:string)=>lang==='ar'?ar:en,receipt=(doc.receipt??{}) as Row,lease=(doc.lease??{}) as Row,unit=(doc.unit??{}) as Row,building=(unit.building??null) as Row|null,tenant=(doc.tenant??{}) as Row;
 const allocations=(Array.isArray(doc.allocations)?doc.allocations:[]) as Row[],accent=companyPrimaryColor(profile),office=companyLegalName(profile,lang)||companyDisplayName(profile,lang);
 const total=Number(receipt.amount),words=Number.isSafeInteger(total)&&total>=0?amountInWords(total,lang):'';
 const buildingName=building?text(lang==='ar'?building.name:building.name_en||building.name):'';
 const method=(METHODS[text(receipt.method)]??[text(receipt.method),text(receipt.method)])[lang==='ar'?0:1];
 const fact=(label:string,value:string)=>`<tr><th>${esc(label)}</th><td>${value}</td></tr>`;
 const period=(row:Row)=>{const kind=(DUE_KIND[text(row.kind)]??[text(row.kind),text(row.kind)])[lang==='ar'?0:1];return `${esc(kind)} · ${text(row.period_from)?`${day(row.period_from,lang)}${text(row.period_to)?` – ${day(row.period_to,lang)}`:''}`:day(row.due_on,lang)}`;};
 const lines=allocations.length?allocations.map(row=>`<tr><td>${period(row)}</td><td class="num">${amount(row.amount,lang)}</td></tr>`).join(''):`<tr><td colspan="2">${esc(w('لم يُوزَّع على استحقاقات.','Not applied to any due.'))}</td></tr>`;
 const credit=Number(doc.credit_added)>0?`<tr><td>${esc(w('رصيد دائن للمستأجر','Tenant credit'))}</td><td class="num">${amount(doc.credit_added,lang)}</td></tr>`:'';
 const contact=[text(lang==='ar'?profile.address_ar:profile.address_en)||text(profile.address_ar||profile.address_en),text(profile.support_phone)?iso(phoneText(text(profile.support_phone))):'',text(profile.support_email)?iso(text(profile.support_email)):'',companyWebsiteLabel(profile)?iso(companyWebsiteLabel(profile)):''].filter(Boolean).map(part=>part.startsWith('<bdi')?part:esc(part)).join(' · ');
 const mark=companyMarkHtml(profile,logoUrl,lang,'max-height:56px;max-width:220px');
 const {text:ink,soft,line,tint}=CUSTOMER_COLORS;
 return `<!DOCTYPE html>
<html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}">
<head>
<meta charset="utf-8">
<title>${esc(receiptTitle(doc,lang))}</title>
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
p{margin:0 0 4px}
table{border-collapse:collapse;width:100%;margin:4px 0 8px}
th,td{border:1px solid ${line};padding:5px 8px;text-align:start;vertical-align:top}
th{background:${tint};font-weight:700}
table.facts th{width:32%}
td.num{white-space:nowrap}
tfoot td{font-weight:700}
footer{margin-top:24px;border-top:1px solid ${line};padding-top:8px;color:${soft};font-size:12px}
bdi{unicode-bidi:isolate}
</style>
</head>
<body>
<main>
<header><div><h1>${esc(w('سند قبض','Payment receipt'))}</h1><p>${esc(w('المرجع','Reference'))} ${iso(receiptReference(receipt.id))} · ${day(receipt.received_on,lang)}</p>${office?`<p>${esc(office)}</p>`:''}</div><div>${mark}</div></header>
<table class="facts">
${fact(w('استلمنا من','Received from'),esc(text(tenant.name)||'—'))}
${fact(w('الوحدة والعقد','Unit and lease'),[text(unit.label)?esc(text(unit.label)):'',buildingName?esc(buildingName):'',text(lease.number)?iso(text(lease.number)):''].filter(Boolean).join(' · ')||'—')}
${fact(w('المبلغ','Amount'),`${amount(receipt.amount,lang)}${words?` · ${esc(words)}`:''}`)}
${fact(w('طريقة الدفع','Method'),`${esc(method)}${text(receipt.reference)?` · ${iso(text(receipt.reference))}`:''}`)}
${fact(w('تاريخ الاستلام','Received on'),day(receipt.received_on,lang))}
${fact(w('تحقق منه','Verified on'),day(receipt.decided_at,lang))}
</table>
<h2>${esc(w('ما الذي سُدّد','What was paid'))}</h2>
<table><thead><tr><th>${esc(w('الاستحقاق','Due'))}</th><th>${esc(w('المبلغ','Amount'))}</th></tr></thead><tbody>${lines}${credit}</tbody>
<tfoot><tr><td>${esc(w('المستحق على العقد في','Still due on the lease on'))} ${day(doc.balance_on??new Date().toISOString(),lang)}</td><td class="num">${amount(((doc.balance_now??{}) as Row).due_now,lang)}</td></tr></tfoot></table>
<footer>${contact||esc(office)}</footer>
</main>
<script>(function(){var images=Array.prototype.slice.call(document.images).map(function(image){return image.complete?Promise.resolve():new Promise(function(done){image.onload=done;image.onerror=done;});});Promise.all([document.fonts.ready].concat(images)).then(function(){setTimeout(function(){window.print();},150);});})();</script>
</body>
</html>`;
}

/** Opens the receipt in its own window and prints it; false when the browser blocked the window. Call inside the click. */
export function printReceipt(input:ReceiptDocumentInput):boolean{
 const w=window.open('','_blank');
 if(!w)return false;
 w.document.open();
 w.document.write(receiptHtml({origin:window.location.origin,...input}));
 w.document.close();
 return true;
}
