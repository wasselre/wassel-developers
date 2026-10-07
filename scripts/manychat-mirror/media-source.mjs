// Original-file locations/hosts observed in this account's retained payloads.
// Do not traverse arbitrary message hyperlinks or use thumbnail URLs as originals.
const ORIGINAL_HOSTS = new Set(['manybot-files.manychat.io', 'manybot-files.s3.eu-central-1.amazonaws.com']);
export function originalMedia(row) {
  const part = row.model;
  const source = row.kind === 'attachment' ? { url: part?.content?.data?.file, mime: part?.content?.data?.mime } :
    ['image', 'video', 'file', 'sticker', 'audio', 'voice'].includes(row.kind) ? { url: part?.url, mime: part?.mime_type } :
    row.kind === 'template' ? { url: part?.content?.header?.url } : null;
  if (!source || typeof source.url !== 'string') return null;
  let url;
  try { url = new URL(source.url); } catch { return { failure: 'Invalid attachment URL' }; }
  if (url.protocol !== 'https:' || !ORIGINAL_HOSTS.has(url.hostname) || url.port || url.username || url.password) return { failure: 'Unreviewed attachment host' };
  return source;
}
