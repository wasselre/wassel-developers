/** «Read files with AI» in the properties preview: a fixed AI answer for the sample file, or an honest refusal. No network. */
import { ReaderStepError } from '@/lib/reader/api';
import type { ImportAiAnswer } from '@/lib/propertyManagement/importAi';
import type { PmImportAi } from '@/pages/PropertyManagement/PmImportAiTask';

/** A messy office sheet: a title line, Arabic headers, an extra notes column and Arabic payment words. */
export const IMPORT_AI_SAMPLE_NAME = 'كشف وحدات برج الندى.csv';
export const IMPORT_AI_SAMPLE_CSV = [
  'كشف وحدات برج الندى - 2026,,,,,,,,,',
  'رقم الشقة,العمارة,اسم المالك,جوال المالك,المستأجر,بداية العقد,نهاية العقد,قيمة الإيجار,ملاحظات,طريقة السداد',
  'A-101,برج الندى,مالك أول,0501234567,مستأجر أول,15/01/2026,14/01/2027,"45,000 ريال",مفتاحين,شهري',
  'A-102,برج الندى,مالك ثان,0507654321,,,,,,',
  'A-103,برج الندى,مالك أول,0501234567,مستأجر ثان,01/03/2026,28/02/2027,"52,000",,ربع سنوي',
].join('\n');

/** What the AI answers for the sample: one deliberately doubtful choice (notes as the deposit) for the person to correct. */
export const IMPORT_AI_SAMPLE_ANSWER: ImportAiAnswer = {
  sheet: 'Sheet1', header_row: 1,
  columns: [
    { field: 'unit_label', column: 0, confidence: 'high' }, { field: 'building', column: 1, confidence: 'high' },
    { field: 'owner_name', column: 2, confidence: 'high' }, { field: 'owner_phone', column: 3, confidence: 'high' },
    { field: 'tenant_name', column: 4, confidence: 'high' }, { field: 'lease_start', column: 5, confidence: 'high' },
    { field: 'lease_end', column: 6, confidence: 'high' }, { field: 'annual_rent', column: 7, confidence: 'medium' },
    { field: 'deposit', column: 8, confidence: 'low' }, { field: 'payment_cycle', column: 9, confidence: 'high' },
    { field: 'ejar_number', column: -1, confidence: 'high' },
  ],
  payment_cycle_values: [{ printed: 'شهري', meaning: 'monthly' }, { printed: 'ربع سنوي', meaning: 'quarterly' }],
  id_type_values: [], date_order: 'dmy',
  notes: 'The notes column may not be a deposit; check it. Row 1 is a title.',
};

export function importAiFixture({ mode }: { mode: string }): { ai: PmImportAi; calls: { preview: string; ar: boolean }[] } {
  const calls: { preview: string; ar: boolean }[] = [];
  return {
    calls,
    ai: {
      map: async (preview, ar) => {
        calls.push({ preview, ar });
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (mode === 'off') throw new ReaderStepError(ar ? 'قراءة الملفات بالذكاء الاصطناعي متوقفة في هذه الشركة، فطابِق الأعمدة بنفسك. يشغّلها المسؤول من «إعدادات القراءة» في قراءة الملفات بالمشاريع والمخزون.'
          : 'AI file reading is off for this company, so match the columns yourself. An admin turns it on in Reader settings, under file reading in Projects & Inventory.', true);
        if (mode === 'budget') throw new ReaderStepError(ar ? 'قراءة الملفات متوقفة لأن حد الذكاء الاصطناعي لهذا الشهر وصل. يرفعه المسؤول من إعدادات استخدام الذكاء الاصطناعي.'
          : 'File reading is paused: this month\'s AI limit is reached. An admin can raise it in Settings > AI use.', true, 'budget_reached');
        if (mode === 'failed') throw new ReaderStepError(ar ? 'تعذرت مطابقة أعمدة الملف بالذكاء الاصطناعي. طابِقها بنفسك أو حاول مرة أخرى.' : 'The AI could not match the file’s columns. Match them yourself or try again.', false);
        return IMPORT_AI_SAMPLE_ANSWER;
      },
    },
  };
}
