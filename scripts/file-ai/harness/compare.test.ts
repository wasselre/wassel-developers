import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compare, costUsd, estimateUsd, fakeModel, markdown, score } from './compare';
import { naivePdfTools } from './naivePdf';
import { writeSamples } from './samples';
import shipped from '../../../config/file-ai.json' with { type: 'json' };
import type { OcrEngine } from '../../../worker/src/fileAi/reader/types';

const dirs: string[] = [];
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });

describe('File AI proof harness', () => {
  it('runs old and new on the same synthetic files with fakes, scoring cost, time and accuracy', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fa-harness-')); dirs.push(dir);
    const expected = await writeSamples(dir);
    const ocrCalls: number[] = [];
    const ocr: OcrEngine = { name: 'fake-ocr', recognize: async () => { ocrCalls.push(1); return ''; } };
    const report = await compare({ dir, expected, base: shipped as Record<string, unknown>, api: () => fakeModel(), toJpeg: async (b) => b,
      choice: { ocr, visionModel: 'claude-haiku-5-5', fillModel: 'claude-haiku-5-5', oldModel: 'claude-haiku-4-5-20251001', pdf: naivePdfTools } });
    expect(report.runs).toHaveLength(5);
    expect(report.choice).toMatchObject({ ocr: 'fake-ocr', pdf: 'naive-js' });
    // Before S5, Word and PowerPoint were marked «brochure» unread; now they are read.
    const docx = report.runs.find((r) => r.file === 'handover.docx')!;
    expect(docx.old).toMatchObject({ calls: 0, usd: 0, result: { primary_category: 'brochure' } });
    expect(docx.new.calls).toBeGreaterThan(0);
    expect(report.runs.find((r) => r.file === 'scanned-plan.pdf')!.new.result?.primary_category).toBe('unit_plan');
    expect(ocrCalls.length).toBeGreaterThan(0);
    expect(report.totals.new.primary!).toBeGreaterThan(report.totals.old.primary!);
    expect(report.totals.old.usd).toBeGreaterThan(0);
    expect(markdown(report)).toContain('| New |');
  });

  it('prices calls from the price book and scores answers', () => {
    expect(costUsd('claude-haiku-5-5', 1_000_000, 1_000_000)).toBeCloseTo(0.6);
    expect(costUsd('claude-haiku-4-5-20251001', 1_000_000, 0)).toBeCloseTo(1);
    expect(score({ file: 'x', kind: 'pdf', primary_category: 'brochure', names: ['A B'] }, { primary_category: 'brochure' }, ['the a b tower'])).toMatchObject({ primary: true, names: 1 });
    const est = estimateUsd([{ kind: 'pdf', pages: 10, bytes: 1000 }], { ocr: 'none', visionModel: 'claude-haiku-5-5', fillModel: 'claude-haiku-5-5', oldModel: 'claude-haiku-4-5-20251001', pdf: 'poppler' });
    expect(est.old).toBeGreaterThan(est.new);
  });
});
