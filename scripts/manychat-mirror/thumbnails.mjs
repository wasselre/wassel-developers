// Save the image thumbnails actually observed in this pilot. This does not
// claim to back up the original attachments; no session cookies are sent.
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { ACCOUNT_ID } from './collector.mjs';
import { atomicWrite, assertOutsideCheckout } from './archive.mjs';

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--output') throw new Error('Provide --output archive directory.');
const output = resolve(args[1]);
assertOutsideCheckout(output, resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const messages = readFileSync(join(output, 'messages.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
if (messages.some(message => message.accountId !== ACCOUNT_ID)) throw new Error('Foreign account in archive.');
const directory = join(output, 'media-thumbnails'); mkdirSync(directory, { recursive: true, mode: 0o700 });
const items = [], saved = new Map();
for (const message of messages) for (const media of message.media || []) {
  if (!media.url) continue;
  const item = { messageKey: message.key, conversationId: message.conversationId,
    sourceId: message.sourceId, originalAttachmentVerified: false, status: 'not_downloaded' };
  items.push(item);
  try {
    const url = new URL(media.url);
    if (url.protocol !== 'https:' || url.hostname !== 'manybot-thumbnails.s3.eu-central-1.amazonaws.com' || url.username || url.password) {
      item.status = 'unsupported_source'; continue;
    }
    if (saved.has(media.url)) { Object.assign(item, saved.get(media.url)); continue; }
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 30000);
    let bytes, mime;
    try {
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      mime = response.headers.get('content-type')?.split(';')[0];
      if (!response.ok || !mime?.startsWith('image/')) throw new Error('Thumbnail response invalid.');
      const chunks = []; let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 10 * 1024 * 1024) { controller.abort(); throw new Error('Thumbnail too large.'); }
        chunks.push(chunk);
      }
      bytes = Buffer.concat(chunks);
      if (!bytes.length) throw new Error('Empty thumbnail.');
    } finally { clearTimeout(deadline); }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const extension = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[mime] || '.bin';
    const filename = sha256 + extension; atomicWrite(join(directory, filename), bytes);
    const result = { status: 'thumbnail_saved', filename, mime, sha256, bytes: bytes.length };
    saved.set(media.url, result); Object.assign(item, result);
  } catch { item.status = 'download_failed'; }
}
const index = { accountId: ACCOUNT_ID, generatedAt: new Date().toISOString(), originalAttachmentsVerified: false,
  items, savedThumbnails: items.filter(item => item.status === 'thumbnail_saved').length };
atomicWrite(join(directory, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log(JSON.stringify({ savedThumbnailReferences: index.savedThumbnails, uniqueUrlsSaved: saved.size,
  failures: items.filter(item => item.status !== 'thumbnail_saved').length, originalAttachmentsVerified: false }));
