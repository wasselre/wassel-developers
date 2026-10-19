import type { JSONContent } from '@tiptap/core';

/** The owner's Word form «نموذج حجز وحدة» (2026-10-19), transcribed word for word.
 * Documents issued from the earlier photographed form keep their frozen text
 * (with its red [غير واضح] gaps) and its layout; see isReservationFormV2. */
export const RESERVATION_BANK = {bank_name:'الراجحي',bank_account_name:'الخيول العربية للتطوير العمراني',bank_iban:'SA9480000454608016990120'};
export const RESERVATION_TERMS = [
  'قامت الخيول العربية بتطوير الوحدة السكنية المذكورة في الجدول (2) أعلاه لغرض البيع.',
  'قام العميل المذكور في الجدول (1) أعلاه بحجز الوحدة المذكورة في الجدول (2) أعلاه مقابل رسوم الحجز المذكورة في الجدول (3) أعلاه وذلك لغرض الشراء بالقيمة المذكورة في الجدول (3) أعلاه خلال مدة الحجز المذكورة في الجدول (2) أعلاه ووافق المطور على ذلك.',
  'لا يعد هذا الحجز عقد بيع ولا يقوم مقامه.',
  'يتم حجز الوحدة للعميل مدة الحجز في الجدول (2) أعلاه وفي حال لم يقم العميل بالشراء حسب ما ورد في البند (2) أعلاه وانتهت مدة الحجز المذكورة في الجدول (2) أعلاه فسيتم وفورا رفع الحجز عن الوحدة السكنية ويكون العميل بعدم شراءه خلال مدة الحجز أعطى المطور الحق في ذلك بدون الرجوع له ولن يتم إعادة رسوم الحجز مالم يكن التأخير بسبب رفض التمويل للعميل من جهات التمويل.',
  'لا تعد رسوم الحجز جزء من قيمة الوحدة السكنية ويقوم العميل عند جاهزيته للشراء بإصدار شيك مصرفي بكامل قيمة الوحدة المذكورة في الجدول (3) وما يتبعها من ضرائب ويرسل صورة من الشيك لعنوان المطور ويطلب شراء الوحدة السكنية المذكورة في الجدول (2) أعلاه ويجب أن يكون ذلك خلال مدة الحجز وسيتم إعادة رسوم الحجز بعد الإفراغ وسداد كامل القيمة.',
  'في حال الشراء عن طريق جهات التمويل لن يتم توقيع أي عقود بيع أو شراء أو نحوه مع العميل وإنما مع جهة التمويل وعنده سيكون الحجز لاغي فور التوقيع مع جهة التمويل وبدون الرجوع للعميل وسيتم تسليم العميل نسخة من الضمانات ونسخة من مخططات البناء ونسخة من رخصة البناء فقط.',
  'جميع الضمانات تقدم من منفذي الأعمال من مقاولين وموردين ولا يقدم المطور أي ضمانات.',
  'للشركة في أي وقت وحسب تقديرها أن تعيد إلى العميل كامل رسوم الحجز وتنهي حجز الوحدة السكنية إذا وجد لديها ما يقتضي ذلك بدون قيد أو شرط وبدون الرجوع للعميل وأخذ موافقته إنما يكتفي بإشعاره بذلك.',
  'لا تتقاضى الخيول العربية أي عمولات أو سعي لهذه الفيلا وتكون مسؤولية العمولات والسعي لأي أطراف أخرى على العميل.',
  'شيك رسوم الحجز يصدر باسم شركة الخيول العربية للتطوير العمراني، أو حوالة على حساب الشركة في البنك {{bank_name}} باسم ({{bank_account_name}}) وآيبان رقم ({{bank_iban}}).',
  'شيك الشراء يصدر باسم شركة الخيول العربية للتطوير العمراني.',
  'عنوان العميل هو المذكور في الجدول (1) أعلاه وعنوان المطور هو إيميل: (hello@alkhoyool.com).',
  'بتوقيع العميل أدناه فإنه يُقر ويؤكد ويوافق على كل ما تضمنه هذا الحجز.',
];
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
 * Without `form` it is the owner's Word form; with it, the text from Sales settings (layout v3). */
export function buildPhotoReservationTemplate(form?: ReservationFormText): JSONContent {
  const terms = form?.terms?.length ? form.terms : RESERVATION_TERMS;
  return {type:'doc',attrs:{reservationForm:'alkhoyool-photo-v1',reservationLayout:form ? 'v3' : 'v2'},content:[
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
  return template?.attrs?.reservationForm === 'alkhoyool-photo-v1' ||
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
