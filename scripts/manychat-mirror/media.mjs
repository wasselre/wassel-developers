import { readFileSync, existsSync, mkdirSync, openSync, closeSync, unlinkSync, writeFileSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { atomicWrite } from './archive.mjs';
import { ACCOUNT_ID } from './collector.mjs';
import { originalMedia } from './media-source.mjs';

const [output] = process.argv.slice(2);
if (!output) throw new Error('Private ManyChat archive directory required.');
const rows = readFileSync(join(output, 'messages.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
if (rows.some(r => r.accountId !== ACCOUNT_ID)) throw new Error('Foreign account in media archive.');
const directory = join(output, 'media-originals'); mkdirSync(directory, { recursive: true, mode: 0o700 });
const lockPath = join(directory, '.media.lock');
const lock = openSync(lockPath, 'wx', 0o600); writeFileSync(lock, JSON.stringify({ pid: process.pid }));
const indexPath = join(directory, 'index.json');
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { accountId: ACCOUNT_ID, originals: {}, references: {}, failures: {} };
if (index.accountId !== ACCOUNT_ID) { closeSync(lock); unlinkSync(lockPath); throw new Error('Media account mismatch.'); }
const candidates = new Map();
const maximumBytes = 512 * 1024 * 1024;
for (const row of rows) {
  const source = originalMedia(row);
  if (!source) continue;
  if (source.failure) { index.failures[row.key] = source.failure; continue; }
  const key = createHash('sha256').update(source.url).digest('hex');
  candidates.set(key, source);
  index.references[row.key] = key;
}
let downloaded = 0, failures = 0, offset = 0;
const pending = [...candidates.entries()];
try {
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (offset < pending.length) {
      const [key, source] = pending[offset++];
      if (index.originals[key]?.status === 'archived') continue;
      try {
        const response = await fetch(source.url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(90000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const mime = response.headers.get('content-type')?.split(';')[0]?.trim();
        const expectedBytes = Number(response.headers.get('content-length'));
        if (expectedBytes > maximumBytes) throw new Error('Above 512 MiB download limit');
        if (mime === 'text/html') throw new Error('HTML response instead of media');
        const disk = statfsSync(directory, { bigint: true });
        if (disk.bavail * disk.bsize < BigInt(Math.max(expectedBytes, maximumBytes)) + 2n * 1024n ** 3n) throw new Error('Insufficient free disk space');
        const reader = response.body.getReader(), chunks = []; let size = 0;
        for (;;) {
          const { value, done } = await reader.read(); if (done) break;
          size += value.length; if (size > maximumBytes) { await reader.cancel(); throw new Error('Above 512 MiB download limit'); }
          chunks.push(value);
        }
        const bytes = Buffer.concat(chunks);
        if (!bytes.length || (source.mime === 'application/pdf' && bytes.subarray(0, 5).toString() !== '%PDF-')) throw new Error('Attachment content mismatch');
        const hash = createHash('sha256').update(bytes).digest('hex');
        const extension = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'video/mp4': '.mp4', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a' }[mime || source.mime] || '.bin';
        const name = hash + extension;
        if (!existsSync(join(directory, name))) atomicWrite(join(directory, name), bytes);
        index.originals[key] = { status: 'archived', file: name, sha256: hash, bytes: size, mime, archivedAt: new Date().toISOString() };
        delete index.failures[key]; downloaded++;
      } catch (error) {
        index.failures[key] = /^(HTTP \d{3}|Above 512 MiB download limit|HTML response instead of media|Insufficient free disk space|Attachment content mismatch)$/.test(error.message) ? error.message :
          ['TimeoutError', 'AbortError'].includes(error.name) ? 'Download timed out after 90 seconds' : 'Network error or rejected redirect';
        failures++;
      }
      atomicWrite(indexPath, JSON.stringify(index) + '\n');
    }
  }));
  atomicWrite(indexPath, JSON.stringify(index) + '\n');
  console.log(JSON.stringify({ references: Object.keys(index.references).length, uniqueUrls: candidates.size,
    downloadedThisRun: downloaded, archivedUrls: Object.keys(index.originals).length, failedThisRun: failures,
    allMediaCoverageVerified: false }));
} finally { closeSync(lock); unlinkSync(lockPath); }
