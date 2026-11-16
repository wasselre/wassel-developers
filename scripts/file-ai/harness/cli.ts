/**
 * node scripts/file-ai/compare-pipelines.mjs — see that file for the options. Run through the
 * worker's tsx so the worker's modules and their dependencies load as the worker loads them.
 */
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { compare, estimateUsd, fakeModel, markdown, type Choice } from './compare.js';
import { writeSamples, type Expected } from './samples.js';
import { fileAiMessages } from '../../../worker/src/fileAi/modelCall.js';
import { sharpShrinker } from '../../../worker/src/fileAi/reader/tools.js';
import { naivePdfTools } from './naivePdf.js';

const args = process.argv.slice(2);
const opt = (name: string, dflt?: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const flag = (name: string) => args.includes(`--${name}`);
const base = JSON.parse(await readFile(new URL('../../../config/file-ai.json', import.meta.url), 'utf8'));

const live = flag('live');
if (live && !flag('yes-spend')) {
  console.error('Live mode calls Anthropic and spends money. Run it only with the owner\'s approval, adding --yes-spend.');
  process.exit(2);
}
let dir = opt('samples');
if (flag('make-samples')) {
  dir = resolve(opt('samples', 'file-ai-samples')!);
  await writeSamples(dir);
  console.log(`Synthetic samples written to ${dir}`);
}
if (!dir) { console.error('Give --samples <folder> (with expected.json), or --make-samples.'); process.exit(2); }
const expected = JSON.parse(await readFile(join(dir, 'expected.json'), 'utf8')) as Expected[];
const choice: Choice = {
  ocr: (opt('ocr', live ? 'tesseract' : 'none') as 'tesseract' | 'none'),
  visionModel: opt('vision-model', base.analysis.pages.vision.model)!,
  fillModel: opt('fill-model', base.analysis.pages.fillModel)!,
  oldModel: opt('old-model', base.analysis.model)!,
  pdf: opt('pdf', live ? 'poppler' : 'naive') === 'poppler' ? 'poppler' : naivePdfTools,
};

if (flag('estimate')) {
  const files = await Promise.all(expected.map(async (e) => {
    const bytes = (await stat(join(dir!, e.file))).size;
    const text = e.kind === 'pdf' ? (await readFile(join(dir!, e.file))).toString('latin1') : '';
    const pages = e.kind === 'pdf' ? Math.max(1, (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length) : e.kind === 'document' ? 10 : 1;
    return { kind: e.kind, pages, bytes };
  }));
  const est = estimateUsd(files, choice);
  console.log(`Estimate for ${files.length} files (${files.reduce((s, f) => s + f.pages, 0)} pages): old $${est.old.toFixed(3)}, new $${est.new.toFixed(3)}, both $${(est.old + est.new).toFixed(3)}.`);
  process.exit(0);
}

const report = await compare({
  dir, expected, base, choice,
  api: live ? (op) => fileAiMessages(op as 'fill' | 'vision' | 'notes') : () => fakeModel(),
  toJpeg: async (b) => (await sharpShrinker(b, 1600))?.jpeg ?? b,
});
console.log(markdown(report));
if (!live) console.log('\n(Fake model: costs and categories show the harness works, not how a model reads.)');
const out = opt('out');
if (out) { await writeFile(out, JSON.stringify(report, null, 2)); console.log(`Report: ${out}`); }
void readdir;
