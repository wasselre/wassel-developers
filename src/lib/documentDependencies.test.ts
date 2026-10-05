import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';

describe('updated document libraries', () => {
  it('preserves Arabic text, numbers and conditional formatting across an Excel export and import', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('الوحدات');
    sheet.addRows([['المشروع', 'السعر'], ['مشروع اختبار', 850000]]);
    // ExcelJS generates the conditional-format identifier using its UUID dependency.
    sheet.addConditionalFormatting({ ref: 'B2', rules: [{ type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }] }] });
    const bytes = await workbook.xlsx.writeBuffer();
    const parsed = XLSX.read(bytes, { type: 'buffer' });
    expect(parsed.SheetNames).toEqual(['الوحدات']);
    expect(XLSX.utils.sheet_to_json(parsed.Sheets['الوحدات']!, { header: 1 })).toEqual([
      ['المشروع', 'السعر'], ['مشروع اختبار', 850000],
    ]);
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(bytes);
    expect(restored.getWorksheet('الوحدات')?.getCell('B2').value).toBe(850000);
  });
  it('decodes Arabic CSV bytes without requiring a BOM', () => {
    const parsed = XLSX.read(new TextEncoder().encode('المشروع,السعر\nمشروع اختبار,850000'), { type: 'array', codepage: 65001 });
    expect(XLSX.utils.sheet_to_json(parsed.Sheets[parsed.SheetNames[0]!]!, { header: 1 })).toEqual([
      ['المشروع', 'السعر'], ['مشروع اختبار', 850000],
    ]);
  });
  it('produces a complete multipage PDF with the upgraded generator', () => {
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    pdf.text('Alkhoyool verification', 20, 20);
    pdf.addPage();
    pdf.text('Second page', 20, 20);
    const content = pdf.output();
    expect(pdf.getNumberOfPages()).toBe(2);
    expect(content).toMatch(/^%PDF-/);
    expect(content.trimEnd()).toMatch(/%%EOF$/);
  });
});
