/**
 * The owner statement as a PDF, in the company's identity from its company profile (product rule 4), built in the
 * browser with the same renderer as the purchase order (html2canvas + jsPDF, pages broken between rows). Nothing is
 * stored or sent: the file is downloaded by the person who asked for it.
 */
import type { Row } from '@/lib/propertyManagement/api';
import { companyMarkHtml, companyPrimaryColor, type PublicCompanyProfile } from '@/lib/companyProfile/format';
import { pageBreaks } from '@/lib/procurement/orderDocument';
import { statementTerms, withRunningBalance } from './statementSummary';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (v: unknown) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SOURCE: Record<string, [string, string]> = {
  due: ['إيجار مستحق', 'Rent due'], receipt: ['استلمه المالك', 'Received by the owner'], fee: ['أتعاب', 'Fee'], bill: ['مصروف', 'Expense'],
  deposit_settlement: ['خصم تأمين', 'Deposit deduction'], settlement: ['دفعة للمالك', 'Paid to the owner'],
  bill_payment: ['سداد فاتورة', 'Bill payment'], opening: ['رصيد افتتاحي', 'Opening balance'], credit: ['رصيد دائن', 'Credit'], reversal: ['عكس قيد', 'Reversal'],
  adjustment: ['تسوية', 'Adjustment'], fixed_fee: ['أتعاب ثابتة', 'Fixed fee'],
};
// Riyadh time, so a dispute can match the PDF to what the books said at that moment.
const readAt = (at: unknown) => { const d = new Date(String(at ?? '')); return Number.isNaN(d.getTime()) ? String(at ?? '') : d.toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' }); };
export const statementSource = (key: unknown, ar: boolean) => { const pair = SOURCE[String(key)]; return pair ? pair[ar ? 0 : 1] : String(key ?? ''); };
const source = (key: unknown) => { const pair = SOURCE[String(key)]; return pair ? `${pair[0]} · ${pair[1]}` : esc(key); };

export function statementSheetHtml(value: Row, company: PublicCompanyProfile, logoUrl: string | null = null): string {
  const color = companyPrimaryColor(company), mark = companyMarkHtml(company, logoUrl, 'ar', 'height:48px;width:auto;max-width:220px;object-fit:contain;display:block');
  const owner = value.owner as Row | null, { opening, moves, closing } = statementTerms(value);
  const summary = [`${opening.ar} · ${opening.en} <span dir="ltr">${money(opening.amount)}</span>`, ...moves.map((m) => `${m.amount < 0 ? '−' : '+'} ${m.ar} · ${m.en} <span dir="ltr">${money(Math.abs(m.amount))}</span>`), `= ${closing.ar} · ${closing.en} <strong dir="ltr">${money(closing.amount)}</strong>`].join(' ');
  const rows = withRunningBalance(value).map((l) => `<tr><td dir="ltr">${esc(l.posted_on)}</td><td>${source(l.source)}</td><td>${esc(l.memo)}</td><td dir="ltr" style="text-align:right">${money(l.amount)}</td><td dir="ltr" style="text-align:right">${money(l.balance)}</td></tr>`).join('');
  return `<div style="width:794px;padding:40px;font-family:Tajawal,Arial,sans-serif;color:#302820;background:#fff;font-size:12px">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid ${color};padding-bottom:12px">
    ${logoUrl ? `<div>${mark}</div>` : ''}
    <div dir="rtl"><div style="font-size:18px;font-weight:700;color:${color}">${esc(company.display_name_ar)}</div><div>${esc(company.legal_name_ar)}</div><div>${esc(company.address_ar)}</div></div>
    <div dir="ltr" style="text-align:right"><div style="font-size:18px;font-weight:700">${esc(company.display_name_en)}</div><div>${esc(company.legal_name_en)}</div><div>${esc(company.address_en)}</div></div>
  </div>
  <h1 style="font-size:20px;margin:16px 0 4px">كشف حساب المالك · Owner statement</h1>
  <div>${esc(owner?.name)} · من · From <span dir="ltr">${esc(value.from)}</span> إلى · To <span dir="ltr">${esc(value.to)}</span></div>
  <div>حسب قراءة · Read at <span dir="ltr">${esc(readAt(value.as_of))}</span> · ليست نسخة مُصدرة؛ النسخ المُصدرة محفوظة لدى المكتب · Not an issued version; the office keeps its issued versions</div>
  <p style="margin:12px 0;padding:8px;border:1px solid ${color};line-height:1.8">${summary} (SAR)</p>
  <table style="width:100%;margin-top:12px;border-collapse:collapse" border="1" cellpadding="4">
    <thead style="background:#f8f5e9;border-bottom:2px solid ${color}"><tr><th>التاريخ · Date</th><th>المصدر · Source</th><th>البيان · Memo</th><th>المبلغ · Amount</th><th>الرصيد · Balance</th></tr></thead>
    <tbody><tr><td></td><td colspan="3">${opening.ar} · ${opening.en}</td><td dir="ltr" style="text-align:right">${money(opening.amount)}</td></tr>${rows}
    <tr style="font-weight:700"><td></td><td colspan="3">${closing.ar} · ${closing.en}</td><td dir="ltr" style="text-align:right">${money(closing.amount)}</td></tr></tbody>
  </table>
</div>`;
}

export async function statementPdfFile(value: Row, company: PublicCompanyProfile, logoUrl: string | null = null): Promise<File> {
  const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const holder = document.createElement('div');
  holder.style.position = 'absolute'; holder.style.left = '-10000px'; holder.style.top = '0';
  holder.innerHTML = statementSheetHtml(value, company, logoUrl);
  document.body.appendChild(holder);
  try {
    const sheet = holder.firstElementChild as HTMLElement;
    // The sheet carries only inline styles; the app's own stylesheets (oklch colours html2canvas cannot read) are left out
    // of the copy it draws.
    const canvas = await html2canvas(sheet, { scale: 2, backgroundColor: '#fff', useCORS: true, onclone: (copy) => copy.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => node.remove()) });
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210, pageH = 297, pxPerMm = canvas.width / pageW, pagePx = Math.floor(pageH * pxPerMm), scale = canvas.width / sheet.offsetWidth, top = sheet.getBoundingClientRect().top;
    const rowBottoms = Array.from(sheet.querySelectorAll('tr')).map((tr) => Math.round((tr.getBoundingClientRect().bottom - top) * scale));
    let y = 0;
    for (const [page, end] of pageBreaks(canvas.height, pagePx, rowBottoms).entries()) {
      const slice = document.createElement('canvas');
      slice.width = canvas.width; slice.height = end - y;
      slice.getContext('2d')!.drawImage(canvas, 0, y, canvas.width, slice.height, 0, 0, canvas.width, slice.height);
      if (page > 0) pdf.addPage();
      pdf.addImage(slice.toDataURL('image/jpeg', 0.85), 'JPEG', 0, 0, pageW, slice.height / pxPerMm); // JPEG keeps a statement page small.
      y = end;
    }
    const owner = String((value.owner as Row | null)?.name ?? 'owner').replace(/[\\/:*?"<>|]+/g, '-');
    return new File([pdf.output('blob')], `${owner} ${String(value.from)} ${String(value.to)}.pdf`, { type: 'application/pdf' });
  } finally {
    document.body.removeChild(holder);
  }
}

/** Saves the file through the browser's own download. */
export function downloadFile(file: File) {
  const url = URL.createObjectURL(file), link = document.createElement('a');
  link.href = url; link.download = file.name; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
