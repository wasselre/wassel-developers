import type { JSONContent } from '@tiptap/core';
import { renderDocumentHtml } from '@/lib/documents/render';
import { rasterizeSectionsToPdf } from '@/lib/projects/unitsPdf';
import { fillReservationTemplate,isPhotoReservationTemplate } from './template';

export function reservationDisplayValues(snapshot: Record<string,unknown>): Record<string,unknown> {
  const values = {...snapshot};
  for (const key of ['agreed_price','reservation_amount']) {
    const amount = Number(values[key]);
    values[key] = Number.isFinite(amount) ? amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—';
  }
  values.unit_type = (values.unit_type_labels as {label_ar?:string} | null)?.label_ar ?? values.unit_type;
  values.sales_rep = values.sales_rep_ar ?? values.sales_rep;
  const expires = new Date(String(values.expires_at ?? ''));
  values.expires_date = Number.isFinite(expires.getTime()) ? new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).format(expires) : '—';
  return values;
}
export function photoReservationHtml(template: JSONContent, snapshot: Record<string,unknown>, draft = false): string {
  const content = renderDocumentHtml(fillReservationTemplate(template,reservationDisplayValues(snapshot)))
    .split('[[غير واضح]]').join('<span style="color:#dc2626;font-weight:700">[غير واضح]</span>');
  return `<article dir="rtl" class="reservation-paper" style="width:794px;min-height:1120px;box-sizing:border-box;padding:36px 42px 28px;background:white;color:#302936;font-family:'Alkhoyool Arabic',Arial,sans-serif">
    <style>
      .reservation-paper *{box-sizing:border-box}
      .reservation-paper header{text-align:center;margin:0 0 21px;padding:0 0 18px;border-bottom:2px solid #c2a285}
      .reservation-paper header img{width:240px;height:auto}
      .reservation-paper h1{text-align:center;font-size:24px;font-weight:700;color:#4c3c70;margin:0 0 8px}
      .reservation-paper h1+p{text-align:center;color:#786b80;font-size:10px;margin-bottom:17px}
      .reservation-paper h2{text-align:right;text-decoration:none;font-size:13px;font-weight:700;color:#4c3c70;margin:17px 0 9px;padding:0 10px 0 0;border-right:3px solid #c2a285}
      .reservation-paper p{font-size:10.5px;line-height:1.85;margin:6px 0;overflow-wrap:anywhere}
      .reservation-paper table{border-collapse:separate;border-spacing:0;table-layout:fixed;width:100%;margin:10px 0 17px;border:1px solid #dcd4e2;border-radius:7px;overflow:hidden}
      .reservation-paper td,.reservation-paper th{border:0;border-left:1px solid #e7e0eb;border-bottom:1px solid #e7e0eb;text-align:center;padding:7px 6px;vertical-align:middle;overflow-wrap:anywhere}
      .reservation-paper tr:last-child td{border-bottom:0}
      .reservation-paper tr td:last-child{border-left:0}
      .reservation-paper td p{font-size:10.5px;line-height:1.55;margin:0;min-height:16px}
      .reservation-paper tr:first-child td:first-child{width:30px;background:#f4eee7;color:#6c4c72;font-weight:700;border-bottom:0}
      .reservation-paper tr:first-child td:first-child p{font-size:12px}
      .reservation-paper tr:first-child td:nth-child(2){width:90px;background:#4c3c70;color:white;font-weight:700;border-bottom:0}
      .reservation-paper table tr:first-child td:nth-child(3),.reservation-paper table tr:first-child td:nth-child(5),.reservation-paper table tr:first-child td:nth-child(7),.reservation-paper table tr:not(:first-child) td:nth-child(odd){background:#faf7f3;color:#62506e;font-weight:700}
      .reservation-paper table:first-of-type tr:last-child td:last-child p{font-size:9.5px}
      .reservation-paper table:nth-of-type(3) td:nth-child(4) p,.reservation-paper table:nth-of-type(3) td:nth-child(6) p{font-size:13px;font-weight:700;color:#4c3c70}
      .reservation-paper table:last-of-type{margin-top:17px}
      .reservation-paper table:last-of-type tr:not(:first-child) td:nth-child(even){height:35px}
      .reservation-paper footer{font-size:9px;color:#8a7b8c;text-align:center;margin-top:18px;padding-top:10px;border-top:1px solid #dfd0c0}
      .reservation-paper .draft{color:#88662f;background:#fbf4e9;text-align:center;font-size:10px;padding:6px;margin-bottom:12px;border-radius:5px}
    </style>
    <header><img src="/assets/alkhoyool-logo.png" alt="الخيول العربية" /></header>${draft ? '<div class="draft">مسودة معاينة · لم يتم إنشاء أو تأكيد حجز</div>' : ''}${content}
    <footer>الخيول العربية · hello@alkhoyool.com</footer></article>`;
}
export async function buildPhotoReservationPdf(template: JSONContent,snapshot: Record<string,unknown>,draft = false): Promise<Blob> {
  return rasterizeSectionsToPdf([reservationDocumentHtml(template,snapshot,draft)],'portrait');
}

/** Saved company templates retain their layout in both preview and PDF. */
export function reservationDocumentHtml(template:JSONContent,snapshot:Record<string,unknown>,draft=false):string {
  if(isPhotoReservationTemplate(template))return photoReservationHtml(template,snapshot,draft);
  const content=renderDocumentHtml(fillReservationTemplate(template,reservationDisplayValues(snapshot)))
    .split('[[غير واضح]]').join('<span style="color:#dc2626;font-weight:700">[غير واضح]</span>');
  return `<article dir="rtl" style="width:794px;padding:36px;box-sizing:border-box;font-family:'Alkhoyool Arabic',Arial,sans-serif;background:white;color:#3a2d57"><style>table{width:100%;border-collapse:collapse}td,th{border:1px solid #e3ccb8;padding:6px;text-align:inherit;font-size:13px;overflow-wrap:anywhere}td p,th p{margin:0;line-height:1.4}h1{font-size:24px;margin:14px 0 6px}h2{font-size:18px;margin:14px 0 6px}h1,h2{color:#4c3c70}p{font-size:13px;margin:5px 0;line-height:1.5}ul{font-size:12px;line-height:1.5;margin:8px 0}</style><header style="border-bottom:3px solid #c2a285;padding-bottom:16px"><img src="/assets/alkhoyool-logo.png" style="height:48px;max-width:340px;object-fit:contain"/></header>${draft?'<p style="color:#a16207">مسودة معاينة · لم يتم إنشاء أو تأكيد حجز</p>':''}${content}</article>`;
}
