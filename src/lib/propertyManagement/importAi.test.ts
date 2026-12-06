import { describe, expect, it } from 'vitest';
import { IMPORT_COLUMNS } from './csv';
import { IMPORT_FIELDS } from '../../../api/_lib/projectReader/prompts';
import {
  columnSamples, fieldForHeader, fromAiAnswer, guessFromHeaders, headerKey, importRows, mappingReady, plainDate, plainNumber, plainPhone, setFieldColumn,
  type ImportAiAnswer,
} from './importAi';

/** A messy office sheet: a title line, Arabic headers with spelling variants, an extra column, a totals row. */
const arabicSheet = {
  'كشف الوحدات': [
    ['كشف وحدات برج الندى - ٢٠٢٦', '', '', '', '', '', '', '', ''],
    ['رقم الشقة', 'العماره', 'اسم المالك', 'جوال المالك', 'المستأجر', 'تاريخ بداية العقد', 'تاريخ نهاية العقد', 'قيمة الإيجار', 'ملاحظات', 'طريقة السداد'],
    ['A-101', 'برج الندى', 'مالك أول', '٠٥٠١٢٣٤٥٦٧', 'مستأجر أول', '15/01/2026', '14/01/2027', '٤٥٬٠٠٠ ريال', 'مفتاحين', 'شهري'],
    ['A-102', 'برج الندى', 'مالك ثان', '+966 50 765 4321', '', '', '', '', '', ''],
    ['الإجمالي', '', '', '', '', '', '', '45,000', '', ''],
  ],
};

const englishSheet = {
  Units: [
    ['Unit No.', 'Tower', 'Owner Name', 'Owner Mobile', 'Tenant', 'Tenant Phone', 'Start Date', 'End Date', 'Annual Rent (SAR)', 'Payment Frequency', 'Deposit', 'Ejar #', 'Colour'],
    ['B-7', 'Tower B', 'An owner', '0559876543', 'A tenant', '0551112222', '2026-03-01', '2027-02-28', '60,000.00', 'Quarterly', '5,000', '10293847', 'blue'],
  ],
};

describe('headerKey', () => {
  it('folds Arabic spelling variants, diacritics, case and punctuation', () => {
    expect(headerKey('العمارة')).toBe(headerKey('العماره'));
    expect(headerKey('الإيجار')).toBe(headerKey('الايجار'));
    expect(headerKey(' Unit_No. ')).toBe('unitno');
    expect(headerKey('رقم الشقّة')).toBe(headerKey('رقم الشقة'));
  });
});

describe('fieldForHeader', () => {
  it('reads Arabic and English headers, owner and tenant words before plain ones', () => {
    expect(fieldForHeader('رقم الشقة')?.field).toBe('unit_label');
    expect(fieldForHeader('جوال المالك')?.field).toBe('owner_phone');
    expect(fieldForHeader('Owner Mobile')?.field).toBe('owner_phone');
    expect(fieldForHeader('Tenant Phone')?.field).toBe('tenant_phone');
    expect(fieldForHeader('Annual Rent (SAR)')).toEqual({ field: 'annual_rent', confidence: 'medium' });
    expect(fieldForHeader('Tower')).toEqual({ field: 'building', confidence: 'high' });
    expect(fieldForHeader('Colour')).toBeNull();
    expect(fieldForHeader('')).toBeNull();
  });
});

describe('guessFromHeaders', () => {
  it('finds the header row under a title line and maps the Arabic columns, leaving extra columns out', () => {
    const m = guessFromHeaders(arabicSheet);
    expect(m.sheet).toBe('كشف الوحدات');
    expect(m.header_row).toBe(1);
    expect(m.fields.unit_label.column).toBe(0);
    expect(m.fields.building.column).toBe(1);
    expect(m.fields.owner_name.column).toBe(2);
    expect(m.fields.owner_phone.column).toBe(3);
    expect(m.fields.tenant_name.column).toBe(4);
    expect(m.fields.lease_start.column).toBe(5);
    expect(m.fields.lease_end.column).toBe(6);
    expect(m.fields.annual_rent.column).toBe(7);
    expect(m.fields.payment_cycle.column).toBe(9);
    expect(Object.values(m.fields).some((f) => f.column === 8)).toBe(false);
    expect(m.cycles).toEqual({ 'شهري': 'monthly' });
    expect(mappingReady(m)).toBe(true);
  });

  it('turns every data row into the import’s own shape, without the totals row', () => {
    const m = guessFromHeaders(arabicSheet);
    expect(importRows(arabicSheet, m)).toEqual([
      { unit_label: 'A-101', building: 'برج الندى', owner_name: 'مالك أول', owner_phone: '0501234567', tenant_name: 'مستأجر أول',
        lease_start: '2026-01-15', lease_end: '2027-01-14', annual_rent: '45000', payment_cycle: 'monthly' },
      { unit_label: 'A-102', building: 'برج الندى', owner_name: 'مالك ثان', owner_phone: '966507654321' },
    ]);
    expect(columnSamples(arabicSheet, m, 0)).toEqual(['A-101', 'A-102']);
  });

  it('maps English headers with an extra column', () => {
    const m = guessFromHeaders(englishSheet);
    const [row] = importRows(englishSheet, m);
    expect(row).toEqual({ unit_label: 'B-7', building: 'Tower B', owner_name: 'An owner', owner_phone: '0559876543', tenant_name: 'A tenant',
      tenant_phone: '0551112222', lease_start: '2026-03-01', lease_end: '2027-02-28', annual_rent: '60000.00', payment_cycle: 'quarterly',
      deposit: '5000', ejar_number: '10293847' });
  });
});

describe('fromAiAnswer', () => {
  const answer: ImportAiAnswer = {
    sheet: 'كشف الوحدات', header_row: 1,
    columns: [
      { field: 'unit_label', column: 0, confidence: 'high' },
      { field: 'deposit', column: 8, confidence: 'low' },
      { field: 'not_a_field', column: 2, confidence: 'high' },
      { field: 'owner_share', column: 99, confidence: 'high' },
    ],
    payment_cycle_values: [{ printed: 'شهري', meaning: 'monthly' }],
    id_type_values: [], date_order: 'dmy', notes: 'Row 4 is a total.',
  };
  it('takes the AI’s columns, keeps header guesses it left out, and ignores unknown fields or columns', () => {
    const m = fromAiAnswer(arabicSheet, answer);
    expect(m.fields.unit_label).toEqual({ column: 0, confidence: 'high', source: 'ai' });
    expect(m.fields.deposit).toEqual({ column: 8, confidence: 'low', source: 'ai' });
    expect(m.fields.owner_name.source).toBe('header');
    expect(m.fields.owner_share.column).toBeNull();
    expect(m.notes).toBe('Row 4 is a total.');
  });
  it('lets the person change a column, marked as theirs', () => {
    const m = setFieldColumn(arabicSheet, fromAiAnswer(arabicSheet, answer), 'deposit', null);
    expect(m.fields.deposit).toEqual({ column: null, confidence: null, source: null });
    expect(setFieldColumn(arabicSheet, m, 'key', 0).fields.key.source).toBe('person');
  });
});

describe('value shapes', () => {
  it('reads numbers with Arabic digits, currency and separators', () => {
    expect(plainNumber('٤٥٬٠٠٠ ريال')).toBe('45000');
    expect(plainNumber('SAR 1,234,567.50')).toBe('1234567.50');
    expect(plainNumber('1.234,5')).toBe('1234.5');
    expect(plainNumber('12,5')).toBe('12.5');
    expect(plainNumber('abc')).toBe('');
  });
  it('reads dates day first, month first when the day cannot be a month, ISO and Excel day numbers', () => {
    expect(plainDate('15/01/2026')).toBe('2026-01-15');
    expect(plainDate('01/02/2026')).toBe('2026-02-01');
    expect(plainDate('01/02/2026', 'mdy')).toBe('2026-01-02');
    expect(plainDate('1/15/26')).toBe('2026-01-15');
    expect(plainDate('٢٠٢٦/٠٣/٠١')).toBe('2026-03-01');
    expect(plainDate('46037')).toBe('2026-01-15');
    expect(plainDate('31/02/2026')).toBe('31/02/2026');
  });
  it('keeps phone digits only', () => {
    expect(plainPhone('+966 (50) 765-4321')).toBe('966507654321');
  });
});

it('the AI schema lists exactly the import’s columns', () => {
  expect([...IMPORT_FIELDS]).toEqual([...IMPORT_COLUMNS]);
});
