/**
 * The issued purchase order as a PDF the supplier receives (docs/procurement.md). It carries the
 * company's identity from its company profile (product rule 4) and only what the order version
 * holds: the supplier, the lines and the amounts in four parts. Built in the browser and saved
 * through the normal upload before the order is issued, so the file exists before the order shows
 * Issued; no new server path.
 */
import { companyMarkHtml, companyPrimaryColor, type PublicCompanyProfile } from '@/lib/companyProfile/format';
import type { ProcOrder } from './api';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (v: string | null | undefined) => (v ? Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/**
 * The order sheet, in Arabic and English side by side, as self-contained HTML, in the company's
 * colour with its logo (R17-U-12; the name stands in while it has no logo).
 */
export function orderSheetHtml(o: ProcOrder, company: PublicCompanyProfile, logoUrl: string | null = null): string {
  const color = companyPrimaryColor(company);
  const mark = companyMarkHtml(company, logoUrl, 'ar', 'height:48px;width:auto;max-width:220px;object-fit:contain;display:block');
  const terms = o.terms_mode === 'standard'
    ? `الشروط القياسية للشراء، النسخة ${esc(o.standard_terms?.version)} · Standard purchase terms, version ${esc(o.standard_terms?.version)}`
    : 'الشروط المرفقة بالأمر · The terms attached to this order';
  const rows = (o.lines ?? []).filter((l) => Number(l.qty) > 0).map((l) => `<tr>
    <td>${l.line_no}</td><td>${esc(l.description)}</td><td dir="ltr">${esc(l.qty)}</td><td>${esc(l.unit)}</td>
    <td dir="ltr">${money(l.unit_price)}</td><td dir="ltr">${money(l.amount)}</td></tr>`).join('');
  return `<div style="width:794px;padding:40px;font-family:Tajawal,Arial,sans-serif;color:#222;background:#fff;font-size:12px">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid ${color};padding-bottom:12px">
    ${logoUrl ? `<div>${mark}</div>` : ''}
    <div dir="rtl"><div style="font-size:18px;font-weight:700;color:${color}">${esc(company.display_name_ar)}</div><div>${esc(company.legal_name_ar)}</div><div>${esc(company.address_ar)}</div></div>
    <div dir="ltr" style="text-align:right"><div style="font-size:18px;font-weight:700">${esc(company.display_name_en)}</div><div>${esc(company.legal_name_en)}</div><div>${esc(company.address_en)}</div></div>
  </div>
  <h1 style="font-size:20px;margin:16px 0 4px">أمر شراء · Purchase order ${esc(o.number)}</h1>
  <div>النسخة · Version ${o.version} · التاريخ · Date <span dir="ltr">${today()}</span></div>
  <table style="width:100%;margin-top:12px;border-collapse:collapse"><tr>
    <td style="vertical-align:top;padding:4px"><strong>المورد · Supplier</strong><br>${esc(o.supplier.name_ar)}<br>${esc(o.supplier.name_en)}<br>
      ${o.supplier.cr_number ? `السجل التجاري · CR <span dir="ltr">${esc(o.supplier.cr_number)}</span><br>` : ''}${o.supplier.vat_number ? `الرقم الضريبي · VAT <span dir="ltr">${esc(o.supplier.vat_number)}</span>` : ''}</td>
    <td style="vertical-align:top;padding:4px"><strong>المشروع · Project</strong><br>${esc(o.project?.name ?? '—')}<br>
      ${o.deliver_by ? `التسليم قبل · Deliver by <span dir="ltr">${esc(o.deliver_by)}</span><br>` : ''}${esc(o.delivery_note ?? '')}</td>
  </tr></table>
  <table style="width:100%;margin-top:12px;border-collapse:collapse" border="1" cellpadding="4">
    <thead style="background:#f5f5f5;border-bottom:2px solid ${color}"><tr><th>#</th><th>الوصف · Description</th><th>الكمية · Qty</th><th>الوحدة · Unit</th><th>سعر الوحدة قبل الضريبة · Unit price before VAT</th><th>المبلغ قبل الضريبة · Amount before VAT</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <table style="margin-top:12px;margin-inline-start:auto;border-collapse:collapse" cellpadding="4">
    <tr><td>المبلغ قبل الضريبة · Before VAT (SAR)</td><td dir="ltr" style="text-align:right">${money(o.amount.before_vat)}</td></tr>
    <tr><td>ضريبة القيمة المضافة · VAT ${Number(o.amount.vat_rate)}%</td><td dir="ltr" style="text-align:right">${money(o.amount.vat)}</td></tr>
    <tr style="font-weight:700"><td>الإجمالي شامل الضريبة · Total with VAT (SAR)</td><td dir="ltr" style="text-align:right">${money(o.amount.total)}</td></tr>
  </table>
  <p style="margin-top:16px">${terms}</p>
</div>`;
}

/**
 * Where each page ends: at the last row boundary that fits, so a line is never cut across two
 * pages (R17-U-12); a single row taller than a page is cut where it must be.
 */
export function pageBreaks(total: number, pagePx: number, rowBottoms: number[]): number[] {
  const ends: number[] = [];
  for (let y = 0; y < total;) {
    const limit = y + pagePx;
    if (limit >= total) { ends.push(total); break; }
    const fit = rowBottoms.filter((b) => b > y && b <= limit);
    const end = fit.length ? Math.max(...fit) : limit;
    ends.push(end);
    y = end;
  }
  return ends;
}

/** Renders the sheet to an A4 PDF file, page by page, breaking pages between rows. */
export async function orderPdfFile(o: ProcOrder, company: PublicCompanyProfile, logoUrl: string | null = null): Promise<File> {
  const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const holder = document.createElement('div');
  holder.style.position = 'absolute'; holder.style.left = '-10000px'; holder.style.top = '0';
  holder.innerHTML = orderSheetHtml(o, company, logoUrl);
  document.body.appendChild(holder);
  try {
    const sheet = holder.firstElementChild as HTMLElement;
    const canvas = await html2canvas(sheet, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210; const pageH = 297;
    const pxPerMm = canvas.width / pageW;
    const pagePx = Math.floor(pageH * pxPerMm);
    const scale = canvas.width / sheet.offsetWidth;
    const top = sheet.getBoundingClientRect().top;
    const rowBottoms = Array.from(sheet.querySelectorAll('tr')).map((tr) => Math.round((tr.getBoundingClientRect().bottom - top) * scale));
    let y = 0;
    for (const [page, end] of pageBreaks(canvas.height, pagePx, rowBottoms).entries()) {
      const slice = document.createElement('canvas');
      slice.width = canvas.width; slice.height = end - y;
      slice.getContext('2d')!.drawImage(canvas, 0, y, canvas.width, slice.height, 0, 0, canvas.width, slice.height);
      if (page > 0) pdf.addPage();
      pdf.addImage(slice.toDataURL('image/png'), 'PNG', 0, 0, pageW, slice.height / pxPerMm);
      y = end;
    }
    return new File([pdf.output('blob')], `${o.number}-v${o.version}.pdf`, { type: 'application/pdf' });
  } finally {
    document.body.removeChild(holder);
  }
}
