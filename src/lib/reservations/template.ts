import type { JSONContent } from '@tiptap/core';

/** A reservation's text comes from Sales settings: each company writes its own terms and
 * bank details (app_reservation_form_versions). Documents issued from an earlier form keep
 * their frozen text and layout; see isReservationFormV2. */
/** The form's three printed unit types; any other type is added as a fourth, ticked box. */
export const RESERVATION_UNIT_TYPES = ['فيلا','دور','شقة'];
export const RESERVATION_FORM_TITLE = 'نموذج حجز وحدة';
const LEGACY_FORM_TITLE = 'حجز وحدة سكنية';

const p = (text: string): JSONContent => text ? {type:'paragraph',content:[{type:'text',text}]} : {type:'paragraph'};
const cell = (text: string, colspan = 1, rowspan = 1): JSONContent => ({type:'tableCell',attrs:{colspan,rowspan},content:[p(text)]});
const row = (...cells: JSONContent[]): JSONContent => ({type:'tableRow',content:cells});
const table = (...rows: JSONContent[]): JSONContent => ({type:'table',content:rows});

/** The form text kept in Sales settings and frozen into each reservation's snapshot (`form`). */
export interface ReservationFormText { title?: string; terms?: string[] }

/** Signature boxes are filled after rendering: `{{client_signature}}` etc. become images (pdf.ts). */
export const SIGNATURE_KEYS = ['client_signature','company_signature'] as const;

/** Cells are listed right to left (the document is RTL); each table's first cell is its section label.
 * With `form` it is the text from Sales settings (layout v3); terms not written yet print a note. */
export function buildPhotoReservationTemplate(form?: ReservationFormText): JSONContent {
  const terms = form?.terms?.length ? form.terms : ['تُكتب الشروط والأحكام في إعدادات المبيعات ← نموذج الحجز.'];
  return {type:'doc',attrs:{reservationForm:'app-photo-v1',reservationLayout:form ? 'v3' : 'v2'},content:[
    {type:'heading',attrs:{level:1,textAlign:'center'},content:[{type:'text',text:form?.title?.trim() || RESERVATION_FORM_TITLE}]},
    table(row(cell('رقم الطلب'),cell('{{reservation_number}}'))),
    table(
      row(cell('1 - بيانات العميل',1,4),cell('الاسم'),cell('{{client_name}}')),
      row(cell('رقم الهوية'),cell('{{client_id_number}}')),
      row(cell('رقم الجوال'),cell('{{client_phone}}')),
      row(cell('الإيميل'),cell('{{client_email}}')),
    ),
    table(
      row(cell('2 - بيانات الوحدة المحجوزة',1,6),cell('{{unit_type_choices}}',6)),
      row(cell('مدة الحجز',3),cell('تنتهي بتاريخ',3)),
      row(cell('{{reservation_days}} يوم',3),cell('{{expires_date}}',3)),
      row(cell('مساحة الوحدة',2),cell('رقم المخطط',2),cell('رقم البلك',2)),
      row(cell('{{unit_area}} م²',2),cell('{{plan_number}}',2),cell('{{parcel_number}}',2)),
      row(cell('رقم الوحدة',2),cell('{{unit_number}}'),cell('نموذج الوحدة',2),cell('{{unit_model}}')),
    ),
    table(
      row(cell('3 - بيانات القيمة والرسوم',1,2),cell('قيمة الوحدة غير شاملة الضريبة'),cell('{{agreed_price}}')),
      row(cell('رسوم الحجز شاملة الضريبة'),cell('{{reservation_amount}}')),
    ),
    {type:'heading',attrs:{level:2,textAlign:'right'},content:[{type:'text',text:'الشروط والأحكام'}]},
    table(...terms.map((text,i) => row(cell(String(i+1)),cell(text)))),
    table(
      row(cell('بيانات الموافقة',1,3),cell('ممثل المطور'),cell('{{company_signatory}}'),cell('العميل'),cell('{{client_name}}')),
      row(cell('التوقيع'),cell('{{company_signature}}'),cell('التوقيع'),cell('{{client_signature}}')),
      row(cell('التاريخ'),cell('{{company_signed_date}}'),cell('التاريخ'),cell('{{client_signed_date}}')),
    ),
  ]};
}

const hasTitle = (template: JSONContent | null | undefined, title: string) =>
  !!template?.content?.some(n => n.type === 'heading' && n.content?.some(c => c.text === title));

export function isPhotoReservationTemplate(template: JSONContent | null | undefined): boolean {
  return template?.attrs?.reservationForm === 'app-photo-v1' ||
    // The document editor strips custom root attributes on save.
    hasTitle(template,LEGACY_FORM_TITLE) || hasTitle(template,RESERVATION_FORM_TITLE);
}

/** The Word form layout; frozen documents from the photographed form keep the older layout. */
export function isReservationFormV2(template: JSONContent | null | undefined): boolean {
  return template?.attrs?.reservationLayout === 'v2' || template?.attrs?.reservationLayout === 'v3' || hasTitle(template,RESERVATION_FORM_TITLE);
}

/** Issued from Sales settings: the database stores only a marker; the text is in the snapshot's `form`. */
export function isSettingsReservationForm(template: JSONContent | null | undefined): boolean {
  return template?.attrs?.reservationLayout === 'v3';
}

export function hasIncompleteTerms(template: JSONContent): boolean {
  return JSON.stringify(template).includes('[[');
}

/** Values are replaced in text nodes, never in raw HTML or attributes. */
export function fillReservationTemplate(node: JSONContent, values: Record<string,unknown>): JSONContent {
  if (node.type === 'image') return {type:'paragraph'};
  return {...node,text:node.text?.replace(/\{\{\s*(\w+)\s*\}\}/g,(_,key:string) => String(values[key] == null || values[key] === '' ? '—' : values[key])),content:node.content?.map(n => fillReservationTemplate(n,values))};
}
