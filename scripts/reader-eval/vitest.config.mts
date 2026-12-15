/**
 * Runs only the Engineering Agent's measurement (scripts/reader-eval/measure.eval.ts), never with the unit tests:
 *   npx vitest run --config scripts/reader-eval/vitest.config.mts
 * It reads the test set from READER_EVAL_SET (default scripts/reader-eval/set; make it first with make-set.mjs) and
 * writes READER_EVAL_OUT (default scripts/reader-eval/out/baseline.json). No network and no AI: the reader runs as
 * "import without AI", with the column mapping it guesses itself, as a person who accepts the guess would get.
 */
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // pdf.js's browser build refuses to load in Node; its legacy build is the same reader for Node.
  resolve: { alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }, { find: '@', replacement: path.resolve(__dirname, '../../src') }] },
  test: {
    include: ['scripts/reader-eval/*.eval.ts'],
    root: path.resolve(__dirname, '../..'),
    environment: 'node',
    testTimeout: 30 * 60_000,
  },
});
