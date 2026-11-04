import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import archiver from 'archiver';
import ExcelJS from 'exceljs';
import { glob } from 'glob';
import { Minimatch } from 'minimatch';
import readdirGlob from 'readdir-glob';
import unzipper from 'unzipper';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const archiverUtils = require('archiver-utils');
const zipStreamArchiverUtils = require('zip-stream/node_modules/archiver-utils');

const cacheRoot = resolve(fileURLToPath(new URL('../node_modules/.cache', import.meta.url)));
let taskRoot;
let fixtures;

beforeAll(async () => {
  await mkdir(cacheRoot, { recursive: true });
  taskRoot = await mkdtemp(join(cacheRoot, 'marketing-dependencies-'));
  fixtures = join(taskRoot, 'fixtures');
  await mkdir(join(fixtures, 'nested', 'deep'), { recursive: true });
  await writeFile(join(fixtures, 'root.txt'), 'root');
  await writeFile(join(fixtures, 'nested', 'deep', 'keep.txt'), 'nested');
  await writeFile(join(fixtures, 'nested', 'deep', 'skip.log'), 'excluded');
});

afterAll(async () => {
  if (!taskRoot) return;
  // Never let cleanup escape the one disposable directory this test created.
  if (dirname(taskRoot) !== cacheRoot || !basename(taskRoot).startsWith('marketing-dependencies-')) {
    throw new Error(`Refusing to clean an unexpected test path: ${taskRoot}`);
  }
  await rm(taskRoot, { recursive: true, force: true });
});

const collected = (stream) => new Promise((resolve, reject) => {
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  stream.on('end', () => resolve(Buffer.concat(chunks)));
  stream.on('error', reject);
});

async function archiveBuffer(fill) {
  const archive = archiver('zip');
  const output = new PassThrough();
  const bytes = collected(output);
  archive.on('error', (error) => output.destroy(error));
  archive.pipe(output);
  fill(archive);
  await archive.finalize();
  return bytes;
}

async function zipText(buffer) {
  const zip = await unzipper.Open.buffer(buffer);
  return Object.fromEntries(await Promise.all(zip.files.filter((file) => file.type === 'File').map(async (file) => [
    file.path, (await file.buffer()).toString('utf8'),
  ])));
}

describe('ExcelJS archive dependencies', () => {
  it('matches through the minimatch class', () => {
    const matcher = new Minimatch('**/*.txt', { dot: true });
    expect(matcher.match('nested/deep/keep.txt')).toBe(true);
    expect(matcher.match('nested/deep/skip.log')).toBe(false);
  });

  it('uses glob’s promise API with nested paths', async () => {
    const matches = await glob('**/*.txt', { cwd: fixtures, nodir: true, posix: true });
    expect(matches.sort()).toEqual(['nested/deep/keep.txt', 'root.txt']);
  });

  it('expands nested text files synchronously through both archiver-utils callers', () => {
    expect(archiverUtils.file).not.toBe(zipStreamArchiverUtils.file);
    for (const utils of [archiverUtils, zipStreamArchiverUtils]) {
      const matches = utils.file.expand({ cwd: fixtures, nodir: true, posix: true }, '**/*.txt');
      expect(matches.sort()).toEqual(['nested/deep/keep.txt', 'root.txt']);
    }
  });

  it('reads readdir-glob match events as objects', async () => {
    const matches = [];
    const walker = readdirGlob(fixtures, { pattern: '**/*.txt', nodir: true });
    const ended = once(walker, 'end');
    walker.on('match', (match) => matches.push(match.relative.replaceAll(sep, '/')));
    await ended;
    expect(matches.sort()).toEqual(['nested/deep/keep.txt', 'root.txt']);
  });

  it('archives glob and directory sources, honors exclusions, and reads the ZIPs', async () => {
    const globbed = await archiveBuffer((archive) => {
      archive.glob('**/*', { cwd: fixtures, ignore: ['**/*.log'] });
    });
    expect(await zipText(globbed)).toEqual({ 'nested/deep/keep.txt': 'nested', 'root.txt': 'root' });

    const directory = await archiveBuffer((archive) => {
      archive.directory(fixtures, 'directory');
    });
    expect(await zipText(directory)).toEqual({
      'directory/nested/deep/keep.txt': 'nested',
      'directory/nested/deep/skip.log': 'excluded',
      'directory/root.txt': 'root',
    });
  });

  it('preserves Arabic through ExcelJS writeBuffer and read', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('الحجوزات');
    sheet.addRows([['المشروع', 'الحالة'], ['مشروع الرياض', 'محجوز']]);
    const bytes = await workbook.xlsx.writeBuffer();
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.read(Readable.from([bytes]));
    expect(restored.getWorksheet('الحجوزات')?.getCell('A2').value).toBe('مشروع الرياض');
    expect(restored.getWorksheet('الحجوزات')?.getCell('B2').value).toBe('محجوز');
  });

  it('preserves Arabic through the streaming writer and unzipper-backed reader', async () => {
    const output = new PassThrough();
    const bytes = collected(output);
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: output });
    const sheet = writer.addWorksheet('الحجوزات');
    sheet.addRow(['المشروع', 'الحالة']).commit();
    sheet.addRow(['مشروع الرياض', 'محجوز']).commit();
    sheet.commit();
    await writer.commit();

    const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([await bytes]));
    const rows = [];
    for await (const worksheet of reader) {
      for await (const row of worksheet) rows.push(row.values.slice(1));
    }
    expect(rows).toEqual([['المشروع', 'الحالة'], ['مشروع الرياض', 'محجوز']]);
  });
});
