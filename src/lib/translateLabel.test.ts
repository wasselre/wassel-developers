import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));

import { labelQuestions, labelsFromAnswer, labelTranslatorOn, LabelPromptCancelled, translateLabel, validLabelAnswer } from './translateLabel';

describe('labels with no translator in the deployment', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  it('asks for English for Arabic text, builds the slug from it, and never calls the service', async () => {
    expect(labelTranslatorOn()).toBe(false);
    const pending = translateLabel('رخص البناء', 'model');
    const question = labelQuestions.current();
    expect(question).toMatchObject({ input: 'رخص البناء', ask: 'en' });
    question?.answer('Building permits');
    await expect(pending).resolves.toEqual({ label_ar: 'رخص البناء', label_en: 'Building permits', name: 'building_permits' });
    expect(labelQuestions.current()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not ask twice for the same text', async () => {
    await expect(translateLabel('رخص البناء', 'model')).resolves.toMatchObject({ name: 'building_permits' });
    expect(labelQuestions.current()).toBeNull();
  });

  it('asks for Arabic for English text', async () => {
    const pending = translateLabel('Unit number', 'field');
    expect(labelQuestions.current()?.ask).toBe('ar');
    labelQuestions.current()?.answer('رقم الوحدة');
    await expect(pending).resolves.toEqual({ label_ar: 'رقم الوحدة', label_en: 'Unit number', name: 'unit_number' });
  });

  it('asks for English when the text has no letters, because the slug needs them', async () => {
    const pending = translateLabel('178', 'option');
    expect(labelQuestions.current()?.ask).toBe('en');
    labelQuestions.current()?.answer('Tower 178');
    await expect(pending).resolves.toMatchObject({ name: 'tower_178' });
  });

  it('rejects when the person declines, and leaves nothing cached', async () => {
    const pending = translateLabel('حقل ملغى', 'field');
    labelQuestions.current()?.cancel();
    await expect(pending).rejects.toBeInstanceOf(LabelPromptCancelled);
    const again = translateLabel('حقل ملغى', 'field');
    expect(labelQuestions.current()).not.toBeNull();
    labelQuestions.current()?.answer('Cancelled field');
    await again;
  });
});

describe('the answer', () => {
  it('must be in the language asked for', () => {
    expect(validLabelAnswer('رخص', 'en')).toBe(false);
    expect(validLabelAnswer('Permits', 'en')).toBe(true);
    expect(validLabelAnswer('Permits', 'ar')).toBe(false);
    expect(validLabelAnswer('رخص', 'ar')).toBe(true);
  });

  it('never copies one language into the other', () => {
    const labels = labelsFromAnswer('رخص', 'Permits', 'en');
    expect(labels.label_ar).not.toBe(labels.label_en);
  });
});
