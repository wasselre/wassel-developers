import { describe, expect, it } from 'vitest';
import { File } from 'node:buffer';
import { MAX_TOTAL_BYTES, readLimitedBody, validateApplicant, validateFields, validateFiles } from '../../control/supabase/functions/jobs-intake/validation.mjs';
const fields = [{ id: 'experience', type: 'textarea', label_ar: 'الخبرة', label_en: 'Experience', required: true }, { id: 'cv', type: 'file', label_ar: 'السيرة الذاتية', label_en: 'CV', required: true, extensions: ['pdf'], max_bytes: MAX_TOTAL_BYTES }];
const application = () => ({ name: 'Example Applicant', email: 'EXAMPLE@example.invalid', phone: '+٩٦٦٥٠١٢٣٤٥٦٧', lang: 'ar', consent: true, idempotency_key: '00000000-0000-4000-8000-000000000001', answers: { experience: 'Synthetic experience answer' } });
describe('recruiting intake boundaries', () => {
  it('normalizes Arabic phone and email; retains a stable retry key', () => {
    expect(validateApplicant(application(), fields)).toMatchObject({ email: 'example@example.invalid', phone: '+966501234567' });
  });
  it('rejects unknown answers, missing consent and a missing required answer', () => {
    expect(() => validateApplicant({ ...application(), answers: { other: 'x' } }, fields)).toThrow();
    expect(() => validateApplicant({ ...application(), consent: false }, fields)).toThrow();
    expect(() => validateApplicant({ ...application(), answers: {} }, fields)).toThrow();
  });
  it('rejects unsafe file configuration, duplicate fields and absent translations', () => {
    expect(() => validateFields([...fields, fields[0]])).toThrow();
    expect(() => validateFields([{ ...fields[1], extensions: ['html'] }])).toThrow();
    expect(() => validateFields([{ ...fields[0], label_ar: '' }])).toThrow();
    expect(validateFields(fields)).toEqual(fields);
  });
  it('accepts a PDF signature and refuses renamed executable content', async () => {
    const pdf = new File(['%PDF-1.7\nsynthetic fixture'], 'cv.pdf', { type: 'application/pdf' });
    expect(await validateFiles([['cv', pdf]], fields)).toMatchObject([{ field_id: 'cv', mime: 'application/pdf' }]);
    const executable = new File(['MZ executable fake contents'], 'cv.pdf', { type: 'application/pdf' });
    await expect(validateFiles([['cv', executable]], fields)).rejects.toMatchObject({ code: 'file_signature' });
  });
  it('refuses missing, duplicate, oversized and unconfigured file fields', async () => {
    await expect(validateFiles([], fields)).rejects.toMatchObject({ field: 'cv', code: 'required' });
    const pdf = new File(['%PDF-1.7\n'], 'cv.pdf', { type: 'application/pdf' });
    await expect(validateFiles([['cv', pdf], ['cv', pdf]], fields)).rejects.toMatchObject({ code: 'file_field' });
    await expect(validateFiles([['extra', pdf]], fields)).rejects.toMatchObject({ code: 'file_field' });
    const large = new File([new Uint8Array(MAX_TOTAL_BYTES + 1)], 'cv.pdf', { type: 'application/pdf' });
    await expect(validateFiles([['cv', large]], fields)).rejects.toMatchObject({ code: 'file_size' });
  });
  it('bounds streamed bodies even without a Content-Length header', async () => {
    let cancelled = false;
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(11)); }, cancel() { cancelled = true; } });
    await expect(readLimitedBody(new Request('https://example.invalid', { method: 'POST', body: stream, duplex: 'half' }), 10)).rejects.toMatchObject({ code: 'body_size' });
    expect(cancelled).toBe(true);
  });
});
