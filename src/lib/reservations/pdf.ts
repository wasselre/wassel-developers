import type { JSONContent } from '@tiptap/core';
import { renderDocumentHtml } from '@/lib/documents/render';
import { rasterizeSectionsToPdf } from '@/lib/projects/unitsPdf';
import { companyMark, companyProfileNow } from '@/lib/companyProfile/client';
import { CUSTOMER_COLORS, companyDisplayName, companyLegalName, companyPrimaryColor, companyWebsiteLabel, type PublicCompanyProfile } from '@/lib/companyProfile/format';
import { buildPhotoReservationTemplate,fillReservationTemplate,isPhotoReservationTemplate,isReservationFormV2,isSettingsReservationForm,RESERVATION_UNIT_TYPES,type ReservationFormText } from './template';

/** Signatures placed in the approval boxes (app_reservation_signatures). */
export interface ReservationSignature { signer_name: string; signer_title?: string | null; image: string; stamp_image?: string | null; signed_at: string }
export interface ReservationSignatures { client?: ReservationSignature | null; company?: ReservationSignature | null; paperSigned?: boolean }
const IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const esc = (text: string) => text.replace(/[&<>"']/g,c => `&#${c.charCodeAt(0)};`);
const riyadhDate = (value: unknown) => { const d = new Date(String(value ?? '')); return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).format(d) : ''; };

const { text: INK, soft: SOFT, line: LINE, lineSoft: LINE_SOFT, tint: TINT } = CUSTOMER_COLORS;
const FONT = 'Tajawal,Arial,sans-serif';

/** {{company}} and {{company_legal_name}} in the form's terms read the company's profile. */
export function reservationDisplayValues(snapshot: Record<string,unknown>, profile?: PublicCompanyProfile): Record<string,unknown> {
  const values: Record<string,unknown> = {...snapshot};
  if (profile) { values.company = companyDisplayName(profile,'ar'); values.company_legal_name = companyLegalName(profile,'ar'); }
  for (const key of ['agreed_price','reservation_amount']) {
    const amount = Number(values[key]);
    values[key] = Number.isFinite(amount) ? amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
  }
  values.unit_type = (values.unit_type_labels as {label_ar?:string} | null)?.label_ar ?? values.unit_type;
  const unitType = String(values.unit_type ?? '').trim();
  values.unit_type_choices = [...RESERVATION_UNIT_TYPES,...(unitType && !RESERVATION_UNIT_TYPES.includes(unitType) ? [unitType] : [])]
    .map(type => `${type === unitType ? '☑' : '☐'} ${type}`).join('  ');
  values.sales_rep = values.sales_rep_ar ?? values.sales_rep;
  const expires = new Date(String(values.expires_at ?? ''));
  values.expires_date = Number.isFinite(expires.getTime()) ? new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).format(expires) : '—';
  return values;
}
export function photoReservationHtml(template: JSONContent, snapshot: Record<string,unknown>, profile: PublicCompanyProfile, draft = false): string {
  const primary = companyPrimaryColor(profile);
  const content = renderDocumentHtml(fillReservationTemplate(template,reservationDisplayValues(snapshot,profile)))
    .split('[[غير واضح]]').join('<span style="color:#dc2626;font-weight:700">[غير واضح]</span>');
  return `<article dir="rtl" class="reservation-paper" style="width:794px;min-height:1120px;box-sizing:border-box;padding:28px 42px 24px;background:white;color:${INK};font-family:${FONT}">
    <style>
      .reservation-paper *{box-sizing:border-box}
      .reservation-paper header{text-align:center;margin:0 0 14px;padding:0 0 12px;border-bottom:2px solid ${primary}}
      .reservation-paper h1{text-align:center;font-size:24px;font-weight:700;color:${primary};margin:0 0 8px}
      .reservation-paper h1+p{text-align:center;color:${SOFT};font-size:10px;margin-bottom:17px}
      .reservation-paper h2{text-align:right;text-decoration:none;font-size:13px;font-weight:700;color:${primary};margin:17px 0 9px;padding:0 10px 0 0;border-right:3px solid ${primary}}
      .reservation-paper p{font-size:10.5px;line-height:1.8;margin:5px 0;overflow-wrap:anywhere}
      .reservation-paper table{border-collapse:separate;border-spacing:0;table-layout:fixed;width:100%;margin:10px 0 14px;border:1px solid ${LINE};border-radius:7px;overflow:hidden}
      .reservation-paper td,.reservation-paper th{border:0;border-left:1px solid ${LINE_SOFT};border-bottom:1px solid ${LINE_SOFT};text-align:center;padding:7px 6px;vertical-align:middle;overflow-wrap:anywhere}
      .reservation-paper tr:last-child td{border-bottom:0}
      .reservation-paper tr td:last-child{border-left:0}
      .reservation-paper td p{font-size:10.5px;line-height:1.55;margin:0;min-height:16px}
      .reservation-paper tr:first-child td:first-child{width:30px;background:${TINT};color:${SOFT};font-weight:700;border-bottom:0}
      .reservation-paper tr:first-child td:first-child p{font-size:12px}
      .reservation-paper tr:first-child td:nth-child(2){width:90px;background:${primary};color:white;font-weight:700;border-bottom:0}
      .reservation-paper table tr:first-child td:nth-child(3),.reservation-paper table tr:first-child td:nth-child(5),.reservation-paper table tr:first-child td:nth-child(7),.reservation-paper table tr:not(:first-child) td:nth-child(odd){background:${TINT};color:${SOFT};font-weight:700}
      .reservation-paper table:first-of-type tr:last-child td:last-child p{font-size:9.5px}
      .reservation-paper table:nth-of-type(3) td:nth-child(4) p,.reservation-paper table:nth-of-type(3) td:nth-child(6) p{font-size:13px;font-weight:700;color:${primary}}
      .reservation-paper table:last-of-type{margin-top:14px}
      .reservation-paper table:last-of-type tr:not(:first-child) td:nth-child(even){height:35px}
      .reservation-paper footer{font-size:9px;color:${SOFT};text-align:center;margin-top:12px;padding-top:10px;border-top:1px solid ${LINE_SOFT}}
      .reservation-paper .draft{color:#92400E;background:#FEF3C7;text-align:center;font-size:10px;padding:6px;margin-bottom:12px;border-radius:5px}
    </style>
    <header>${companyMark(profile,'ar','width:240px;height:auto;display:inline-block')}</header>${draft ? '<div class="draft">مسودة معاينة · لم يتم إنشاء أو تأكيد حجز</div>' : ''}${content}
    <footer>${esc([companyDisplayName(profile,'ar'),profile.support_email].filter(Boolean).join(' · '))}</footer></article>`;
}
/** The owner's Word form: logos header, client and unit side by side, numbered terms table. */
export function reservationFormV2Html(template: JSONContent, snapshot: Record<string,unknown>, profile: PublicCompanyProfile, draft = false, signatures: ReservationSignatures = {}): string {
  const primary = companyPrimaryColor(profile);
  // Issued from Sales settings: the frozen text is in the snapshot.
  if (isSettingsReservationForm(template)) template = buildPhotoReservationTemplate((snapshot.form ?? {}) as ReservationFormText);
  const display = reservationDisplayValues(snapshot,profile);
  const values = {...display,
    client_signature:'[[SIG:client]]', company_signature:'[[SIG:company]]',
    client_signed_date:riyadhDate(signatures.client?.signed_at) || '[[BLANK]]', company_signed_date:riyadhDate(signatures.company?.signed_at) || '[[BLANK]]',
    company_signatory:signatures.company?.signer_name || display.sales_rep};
  const img = (src: unknown, cls: string) => typeof src === 'string' && IMAGE.test(src) ? `<img class="${cls}" src="${src}" alt="" />` : '';
  const client = signatures.client ? img(signatures.client.image,'sig') : signatures.paperSigned ? '<span class="sig-note">موقّع ورقياً</span>' : '';
  const company = signatures.company ? `<span class="sig-box">${img(signatures.company.image,'sig')}${img(signatures.company.stamp_image,'stamp')}</span>` : '';
  const content = renderDocumentHtml(fillReservationTemplate(template,values))
    .split('[[غير واضح]]').join('<span style="color:#dc2626;font-weight:700">[غير واضح]</span>')
    .split('[[SIG:client]]').join(client).split('[[SIG:company]]').join(company).split('[[BLANK]]').join('');
  const projectMark = snapshot.project_name ? `<span class="project-name">${esc(String(snapshot.project_name))}</span>` : '';
  return `<article dir="rtl" class="reservation-form" style="width:794px;min-height:1120px;box-sizing:border-box;padding:26px 40px 20px;background:white;color:${INK};font-family:${FONT};display:flex;flex-direction:column">
    <style>
      .reservation-form *{box-sizing:border-box}
      .reservation-form header{display:flex;align-items:center;justify-content:space-between;margin:0 0 10px}
      .reservation-form header .project-name{font-size:13px;font-weight:700;color:${primary}}
      .reservation-form .content{display:grid;grid-template-columns:1fr 1fr;column-gap:10px;align-items:start}
      .reservation-form .content>*{grid-column:1 / -1}
      .reservation-form .content>table:nth-of-type(2),.reservation-form .content>table:nth-of-type(3){grid-column:auto}
      .reservation-form h1{text-align:center;font-size:22px;font-weight:700;color:${primary};margin:0 0 10px}
      .reservation-form h2{text-align:right;text-decoration:none;font-size:13px;font-weight:700;color:${primary};margin:6px 0 6px;padding:0 9px 0 0;border-right:3px solid ${primary}}
      .reservation-form p{font-size:10px;line-height:1.55;margin:0;overflow-wrap:anywhere}
      .reservation-form table{border-collapse:collapse;table-layout:fixed;width:100%;margin:0 0 10px;border:1px solid ${LINE}}
      .reservation-form td,.reservation-form th{border:1px solid ${LINE_SOFT};text-align:center;padding:5px 6px;vertical-align:middle;overflow-wrap:anywhere}
      .reservation-form td p{min-height:15px}
      .reservation-form td[rowspan]:not([rowspan="1"]){width:78px;background:${primary};color:white;font-weight:700}
      .reservation-form td[rowspan]:not([rowspan="1"]) p{font-size:10.5px;line-height:1.5}
      .reservation-form .content>table:nth-of-type(1) td:first-child{width:110px}
      .reservation-form .content>table:nth-of-type(1) td:first-child,.reservation-form .content>table:nth-of-type(2) tr:first-child td:nth-child(2),.reservation-form .content>table:nth-of-type(2) tr:not(:first-child) td:first-child,.reservation-form .content>table:nth-of-type(3) tr:nth-child(2) td,.reservation-form .content>table:nth-of-type(3) tr:nth-child(4) td,.reservation-form .content>table:nth-of-type(3) tr:nth-child(6) td:nth-child(odd),.reservation-form .content>table:nth-of-type(4) tr:first-child td:nth-child(2),.reservation-form .content>table:nth-of-type(4) tr:not(:first-child) td:first-child,.reservation-form .content>table:nth-of-type(6) tr:first-child td:nth-child(even),.reservation-form .content>table:nth-of-type(6) tr:not(:first-child) td:nth-child(odd){background:${TINT};color:${SOFT};font-weight:700}
      .reservation-form .content>table:nth-of-type(1) td:last-child p{font-weight:700;color:${primary}}
      .reservation-form .content>table:nth-of-type(2) tr:first-child td:nth-child(2){width:64px}
      .reservation-form .content>table:nth-of-type(4) td:last-child p{font-size:12.5px;font-weight:700;color:${primary}}
      .reservation-form .content>table:nth-of-type(5) td:first-child{width:28px;background:${TINT};color:${SOFT};font-weight:700}
      .reservation-form .content>table:nth-of-type(5) td:last-child{text-align:justify;padding:4px 8px}
      .reservation-form .content>table:nth-of-type(5) td p{font-size:10.4px;line-height:1.55}
      .reservation-form .content>table:nth-of-type(6) tr:not(:first-child) td:nth-child(even){height:32px}
      .reservation-form .content>table:nth-of-type(6) tr:nth-child(2) td:nth-child(even){height:58px;padding:2px 6px}
      .reservation-form .sig{max-height:52px;max-width:150px;vertical-align:middle}
      .reservation-form .sig-box{position:relative;display:inline-block;min-width:120px;min-height:52px}
      .reservation-form .stamp{position:absolute;inset-inline-start:-14px;top:-12px;height:76px;opacity:.85}
      .reservation-form .sig-note{font-size:10px;color:${SOFT};font-weight:700}
      .reservation-form footer{margin-top:auto;font-size:9.5px;color:${SOFT};text-align:left;padding-top:8px;border-top:1px solid ${LINE_SOFT}}
      .reservation-form .draft{color:#92400E;background:#FEF3C7;text-align:center;font-size:10px;padding:5px;margin-bottom:8px;border-radius:5px}
    </style>
    <header>${companyMark(profile,'ar','width:200px;max-height:72px;object-fit:contain;object-position:right center')}${projectMark}</header>${draft ? '<div class="draft">مسودة معاينة · لم يتم إنشاء أو تأكيد حجز</div>' : ''}<div class="content">${content}</div>
    <footer dir="ltr">${esc(companyWebsiteLabel(profile))}</footer></article>`;
}
export async function buildPhotoReservationPdf(template: JSONContent,snapshot: Record<string,unknown>,draft = false): Promise<Blob> {
  return rasterizeSectionsToPdf([reservationDocumentHtml(template,snapshot,await companyProfileNow(),draft)],'portrait');
}

/** What app_reservation_staff('state') returns, for the audit page. */
export interface ReservationSigningState {
  signatures: Array<ReservationSignature & { party: 'client' | 'company'; method: string; phone_masked?: string | null; ip?: string | null; user_agent?: string | null; signed_by?: string | null; document_hash: string }>;
  events: Array<{ event: string; at: string; ip?: string | null; user_agent?: string | null; details?: Record<string,unknown> }>;
  document_hash: string | null;
}
export const SIGNING_EVENTS: Record<string,[string,string]> = {
  link_created:['إنشاء رابط التوقيع','Signing link created'], link_revoked:['إلغاء الرابط','Link revoked'], code_sent:['إرسال رمز التحقق','Code sent'],
  code_wrong:['رمز غير صحيح','Wrong code'], phone_verified:['التحقق من رقم الجوال','Phone verified'], link_opened:['فتح الرابط دون رمز','Link opened without a code'], client_signed:['توقيع العميل','Client signed'],
  receipt_uploaded:['رفع إيصال الدفع','Receipt uploaded'], signed_copy_downloaded:['تحميل النسخة الموقعة','Signed copy downloaded'],
};
const riyadhTime = (value: string) => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',dateStyle:'short',timeStyle:'medium'}).format(new Date(value));

/** The signing record printed after the document: who signed, how, when, and the document fingerprint. */
export function reservationAuditHtml(snapshot: Record<string,unknown>, state: ReservationSigningState, profile: PublicCompanyProfile): string {
  const primary = companyPrimaryColor(profile);
  const sig = (party: 'client'|'company') => state.signatures.find(s => s.party === party);
  const client = sig('client'), company = sig('company');
  // A code was checked only if the phone was verified before the client signed.
  const verified = !!client && state.events.some(e => e.event === 'phone_verified' && e.at <= client.signed_at);
  const rows = state.events.map(e => `<tr><td dir="ltr">${esc(riyadhTime(e.at))}</td><td>${esc(SIGNING_EVENTS[e.event]?.[0] ?? e.event)}</td><td dir="ltr">${esc(e.ip ?? '')}</td><td dir="ltr" class="ua">${esc((e.user_agent ?? '').slice(0,90))}</td></tr>`).join('');
  return `<article dir="rtl" class="reservation-audit" style="width:794px;min-height:1120px;box-sizing:border-box;padding:32px 40px;background:white;color:${INK};font-family:${FONT}">
    <style>.reservation-audit h1{font-size:20px;color:${primary};margin:0 0 4px}.reservation-audit p{font-size:11px;line-height:1.7;margin:4px 0}
      .reservation-audit table{width:100%;border-collapse:collapse;margin:10px 0 16px;table-layout:fixed}.reservation-audit td,.reservation-audit th{border:1px solid ${LINE_SOFT};padding:5px 6px;font-size:10px;text-align:start;overflow-wrap:anywhere;vertical-align:top}
      .reservation-audit th{background:${TINT};color:${SOFT}}.reservation-audit .hash{font-family:monospace;font-size:10px;direction:ltr;unicode-bidi:embed;word-break:break-all}.reservation-audit .ua{font-size:8.5px;color:${SOFT}}
      .reservation-audit h2{font-size:13px;color:${primary};margin:14px 0 4px}</style>
    <div style="margin-bottom:12px">${companyMark(profile,'ar','width:170px;max-height:64px;object-fit:contain;object-position:right center')}</div>
    <h1>سجل التوقيع الإلكتروني</h1>
    <p>نموذج الحجز رقم <b dir="ltr">${esc(String(snapshot.reservation_number ?? ''))}</b> للعميل ${esc(String(snapshot.client_name ?? ''))}، الوحدة ${esc(String(snapshot.unit_number ?? ''))} — ${esc(String(snapshot.project_name ?? ''))}.</p>
    <p>بصمة المستند (SHA-256): <span class="hash">${esc(state.document_hash ?? '')}</span></p>
    <h2>التوقيعات</h2>
    <table><tr><th style="width:18%">الطرف</th><th>الموقّع</th><th style="width:24%">الوقت (الرياض)</th><th>طريقة التوقيع</th></tr>
      ${client ? `<tr><td>العميل</td><td>${esc(client.signer_name)}</td><td dir="ltr">${esc(riyadhTime(client.signed_at))}</td><td>${verified ? 'توقيع إلكتروني عبر رابط آمن بعد التحقق برمز لمرة واحدة أُرسل إلى الجوال' : 'توقيع إلكتروني عبر رابط سري خاص بالعميل أُرسل إلى الجوال'} <span dir="ltr">${esc(client.phone_masked ?? '')}</span>${client.ip ? ` · IP <span dir="ltr">${esc(client.ip)}</span>` : ''}</td></tr>`
        : `<tr><td>العميل</td><td colspan="3">وقّع العميل نموذجاً ورقياً مرفقاً بالحجز</td></tr>`}
      ${company ? `<tr><td>المطور</td><td>${esc(company.signer_name)}${company.signer_title ? ` — ${esc(company.signer_title)}` : ''}</td><td dir="ltr">${esc(riyadhTime(company.signed_at))}</td><td>التوقيع والختم المعتمدان في إعدادات المبيعات، طُبّقا عند تأكيد استلام الدفعة${company.signed_by ? ` بواسطة ${esc(company.signed_by)}` : ''}</td></tr>` : ''}
    </table>
    <p>كل توقيع مرتبط ببصمة المستند أعلاه؛ أي تغيير في نص النموذج أو بياناته يغيّر البصمة.</p>
    ${rows ? `<h2>سجل الأحداث</h2><table><tr><th style="width:24%">الوقت (الرياض)</th><th style="width:26%">الحدث</th><th style="width:16%">IP</th><th>الجهاز</th></tr>${rows}</table>` : ''}
  </article>`;
}

/** The final signed copy: the document with both signatures, the signing record, then any paper-signed scans. */
export async function buildSignedReservationPdf(template: JSONContent, snapshot: Record<string,unknown>, signatures: ReservationSignatures,
  state: ReservationSigningState, scans: string[] = []): Promise<Blob> {
  const scanPages = scans.map(src => `<article style="width:794px;min-height:1120px;padding:30px;box-sizing:border-box;background:white;display:flex;align-items:center;justify-content:center"><img src="${src}" style="max-width:100%;max-height:1060px;object-fit:contain" alt="" /></article>`);
  const profile = await companyProfileNow();
  return rasterizeSectionsToPdf([reservationDocumentHtml(template,snapshot,profile,false,signatures), reservationAuditHtml(snapshot,state,profile), ...scanPages],'portrait');
}

/** Saved company templates retain their layout in both preview and PDF. */
export function reservationDocumentHtml(template:JSONContent,snapshot:Record<string,unknown>,profile:PublicCompanyProfile,draft=false,signatures:ReservationSignatures={}):string {
  if(isReservationFormV2(template))return reservationFormV2Html(template,snapshot,profile,draft,signatures);
  if(isPhotoReservationTemplate(template))return photoReservationHtml(template,snapshot,profile,draft);
  const primary=companyPrimaryColor(profile);
  const content=renderDocumentHtml(fillReservationTemplate(template,reservationDisplayValues(snapshot,profile)))
    .split('[[غير واضح]]').join('<span style="color:#dc2626;font-weight:700">[غير واضح]</span>');
  return `<article dir="rtl" style="width:794px;padding:36px;box-sizing:border-box;font-family:${FONT};background:white;color:${INK}"><style>table{width:100%;border-collapse:collapse}td,th{border:1px solid ${LINE};padding:6px;text-align:inherit;font-size:13px;overflow-wrap:anywhere}td p,th p{margin:0;line-height:1.4}h1{font-size:24px;margin:14px 0 6px}h2{font-size:18px;margin:14px 0 6px}h1,h2{color:${primary}}p{font-size:13px;margin:5px 0;line-height:1.5}ul{font-size:12px;line-height:1.5;margin:8px 0}</style><header style="border-bottom:3px solid ${primary};padding-bottom:16px">${companyMark(profile,'ar','height:48px;max-width:340px;object-fit:contain')}</header>${draft?'<p style="color:#a16207">مسودة معاينة · لم يتم إنشاء أو تأكيد حجز</p>':''}${content}</article>`;
}
