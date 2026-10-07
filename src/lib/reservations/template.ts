import type { JSONContent } from '@tiptap/core';

/** Owner-provided transcription. The owner expressly requested retaining the
 * obscured gaps in red; they are printed visibly instead of inventing terms. */
export const RESERVATION_BANK = {bank_name:'الإنماء',bank_account_name:'ALKHOYOOL ALARABIYA',bank_iban:'SA5005000068200982991000'};
export const PHOTO_TERMS = [
  'قامت الخيول العربية بتطوير الوحدة السكنية المذكورة في الجدول (2) أعلاه لغرض البيع.',
  'قام العميل المذكور في الجدول (1) أعلاه بحجز الوحدة المذكورة في الجدول (2) أعلاه مقابل رسوم الحجز المذكورة في الجدول (3) أعلاه وذلك لغرض الشراء بالقيمة المذكورة في الجدول (3) أعلاه خلال مدة الحجز المذكورة في الجدول (2) أعلاه ووافق المطور على ذلك.',
  'لا يعد هذا الحجز عقد بيع ولا يقوم مقامه.',
  'يتم حجز الوحدة للعميل مدة الحجز في الجدول (2) أعلاه وفي حال لم يقم العميل بالشراء حسب ما ورد في البند (2) أعلاه وانتهت مدة الحجز المذكورة في الجدول (2) [[غير واضح]] رفع الحجز عن الوحدة السكنية ويكون العميل بعدم شرائه خلال مدة الحجز أعطى المطور الحق في ذلك بدون الرجوع له ولن يتم إعادة رسوم الحجز مالم يكن التأخير بسبب [[غير واضح]] للعميل من جهات التمويل.',
  'لا تعد رسوم الحجز جزء من قيمة الوحدة السكنية ويقوم العميل عند جاهزيته للشراء بإصدار شيك مصرفي بكامل قيمة الوحدة المذكورة في الجدول (3) وما [[غير واضح]] صورة من الشيك لعنوان المطور ويطلب شراء الوحدة السكنية المذكورة في الجدول (2) أعلاه ويجب أن يكون ذلك خلال مدة الحجز وسيتم إعادة رسوم الحجز بعد [[غير واضح]] القيمة.',
  'في حال الشراء عن طريق جهات التمويل لن يتم توقيع أي عقود بيع أو شراء أو نحوه مع العميل وإنما مع جهة التمويل وعنده سيكون الحجز لاغي فور التوقيع مع جهة التمويل وبدون الرجوع للعميل وسيتم تسليم العميل نسخة من الضمانات ونسخة من مخططات البناء ونسخة من رخصة البناء فقط.',
  'جميع الضمانات تقدم من منفذي الأعمال من مقاولين وموردين ولا يقدم المطور أو الصندوق أي ضمانات.',
  'للشركة في أي وقت وحسب تقديرها أن تعيد إلى العميل كامل رسوم الحجز وتنهي حجز الوحدة السكنية إذا وجد لديها ما يقتضي ذلك بدون قيد أو شرط وبدون الرجوع للعميل وأخذ موافقته إنما يكتفى بإشعاره بذلك.',
  'لا تتقاضى الخيول العربية أي عمولات أو سعي لهذه الفلل وتكون مسؤولية العمولات والسعي لأي أطراف أخرى على العميل.',
  'شيك رسوم الحجز يصدر باسم شركة الخيول العربية للتطوير العمراني أو حوالة على حساب الشركة في البنك {{bank_name}} باسم ({{bank_account_name}}) وآيبان رقم: ({{bank_iban}}).',
  'شيك الشراء يصدر باسم شركة الخيول العربية للتطوير العمراني.',
  'عنوان العميل هو المذكور في الجدول (1) أعلاه وعنوان المطور هو إيميل: (hello@alkhoyool.com).',
  'بتوقيع العميل أدناه فإنه يقر ويؤكد ويوافق على كل ما تضمنه هذا الحجز.',
];

const p = (text: string): JSONContent => text ? {type:'paragraph',content:[{type:'text',text}]} : {type:'paragraph'};
const cell = (text: string, colspan = 1, rowspan = 1): JSONContent => ({type:'tableCell',attrs:{colspan,rowspan},content:[p(text)]});
const row = (...cells: JSONContent[]): JSONContent => ({type:'tableRow',content:cells});
const table = (...rows: JSONContent[]): JSONContent => ({type:'table',content:rows});
const heading = (text: string): JSONContent => ({type:'heading',attrs:{level:2,textAlign:'right'},content:[{type:'text',text}]});

export function buildPhotoReservationTemplate(clauses: Partial<Record<4 | 5,string>> = {}): JSONContent {
  const terms = PHOTO_TERMS.map((text,i) => clauses[(i+1) as 4 | 5]?.trim() || text);
  return {type:'doc',attrs:{reservationForm:'alkhoyool-photo-v1'},content:[
    {type:'heading',attrs:{level:1,textAlign:'center'},content:[{type:'text',text:'حجز وحدة سكنية'}]},
    p('رقم الطلب: {{reservation_number}} · التاريخ: {{reservation_date}}'),
    table(
      row(cell('1',1,2),cell('بيانات العميل',1,2),cell('الاسم'),cell('{{client_name}}'),cell('رقم الهوية'),cell('{{client_id_number}}')),
      row(cell('رقم الجوال'),cell('{{client_phone}}'),cell('الإيميل'),cell('{{client_email}}')),
    ),
    table(
      row(cell('2',1,3),cell('بيانات الوحدة المحجوزة',1,3),cell('نوع الوحدة'),cell('{{unit_type}}'),cell('مدة الحجز'),cell('{{reservation_days}} يوم'),cell('تنتهي بتاريخ'),cell('{{expires_date}}')),
      row(cell('مساحة الوحدة'),cell('{{unit_area}} م²'),cell('رقم المخطط'),cell('{{plan_number}}'),cell('رقم البلك'),cell('{{parcel_number}}')),
      row(cell('رقم الوحدة'),cell('{{unit_number}}'),cell('نموذج الوحدة'),cell('{{unit_model}}'),cell('المشروع'),cell('{{project_name}}')),
    ),
    table(row(cell('3'),cell('القيمة والرسوم'),cell('قيمة الوحدة غير شاملة الضريبة'),cell('{{agreed_price}}'),cell('رسوم الحجز شاملة الضريبة'),cell('{{reservation_amount}}'))),
    heading('*الشروط والأحكام*'),
    ...terms.map((text,i) => p(`${i+1}. ${text}`)),
    table(
      row(cell('4',1,3),cell('الموافقة',1,3),cell('ممثل المطور'),cell('{{sales_rep}}'),cell('العميل'),cell('{{client_name}}')),
      row(cell('التوقيع'),cell(''),cell('التوقيع'),cell('')),
      row(cell('التاريخ'),cell(''),cell('التاريخ'),cell('')),
    ),
  ]};
}

export function isPhotoReservationTemplate(template: JSONContent | null | undefined): boolean {
  return template?.attrs?.reservationForm === 'alkhoyool-photo-v1' ||
    // The document editor strips custom root attributes on save.
    !!template?.content?.some(n => n.type === 'heading' && n.content?.some(c => c.text === 'حجز وحدة سكنية'));
}

export function hasIncompleteTerms(template: JSONContent): boolean {
  return JSON.stringify(template).includes('[[');
}

/** Values are replaced in text nodes, never in raw HTML or attributes. */
export function fillReservationTemplate(node: JSONContent, values: Record<string,unknown>): JSONContent {
  if (node.type === 'image') return {type:'paragraph'};
  return {...node,text:node.text?.replace(/\{\{\s*(\w+)\s*\}\}/g,(_,key:string) => String(values[key] == null || values[key] === '' ? '—' : values[key])),content:node.content?.map(n => fillReservationTemplate(n,values))};
}
