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
  return `<article dir="rtl" class="reservation-paper" style="width:794px;min-height:1120px;box-sizing:border-box;padding:38px 42px 28px;background:white;color:#171717;font-family:'Alkhoyool Arabic',Arial,sans-serif">
    <style>.reservation-paper *{box-sizing:border-box}.reservation-paper header{text-align:center;margin:4px 0 34px}.reservation-paper header img{width:240px;height:auto}.reservation-paper h1{text-align:center;font-size:19px;margin:0 0 6px}.reservation-paper h2{text-align:right;text-decoration:underline;font-size:12px;margin:15px 0 5px}.reservation-paper p{font-size:10.2px;line-height:1.75;margin:5px 0;overflow-wrap:anywhere}.reservation-paper table{border-collapse:collapse;table-layout:fixed;width:100%;margin:10px 0 20px}.reservation-paper td,.reservation-paper th{border:1.4px solid #171717;text-align:center;padding:6px 5px;vertical-align:middle;overflow-wrap:anywhere}.reservation-paper td p{font-size:10.5px;line-height:1.5;margin:0;min-height:16px}.reservation-paper table:first-of-type tr:last-child td:last-child p{font-size:9px}.reservation-paper td[rowspan]{font-weight:700;background:#f5f4f1}.reservation-paper table:last-child{margin-top:20px}.reservation-paper footer{font-size:9px;color:#666;text-align:center;margin-top:12px}.reservation-paper .draft{color:#a16207;background:#fff7ed;text-align:center;font-size:11px;padding:5px;margin-bottom:8px}</style>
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

