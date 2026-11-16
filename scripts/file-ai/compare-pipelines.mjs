#!/usr/bin/env node
/**
 * File AI proof harness (Sales V1 S5): old vs new pipeline on the same sample files — cost, time and
 * accuracy, with the OCR tool, the image model and the fill model as choices.
 *
 *   node scripts/file-ai/compare-pipelines.mjs --make-samples --samples /tmp/fa      synthetic files, fake model, no spend
 *   node scripts/file-ai/compare-pipelines.mjs --samples <folder> --estimate          cost estimate, no call
 *   node scripts/file-ai/compare-pipelines.mjs --samples <folder> --live --yes-spend \
 *     --pdf poppler --ocr tesseract --vision-model claude-haiku-5-5 --fill-model claude-haiku-5-5 --out report.json
 *
 * <folder> holds the files and expected.json: [{ "file", "kind": "pdf|document|image", "primary_category",
 * "asset_nature"?, "subjects"?, "names"? }]. Live mode needs the owner's approval, company-approved sample
 * files, APP_ANTHROPIC_API_KEY in the environment, and poppler and tesseract (ara+eng) installed (the AI
 * worker's image has them). Its calls go through the metered File AI client (feature file_tagging).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tsx = fileURLToPath(new URL('../../worker/node_modules/.bin/tsx', import.meta.url));
const cli = fileURLToPath(new URL('./harness/cli.ts', import.meta.url));
const r = spawnSync(tsx, [cli, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
