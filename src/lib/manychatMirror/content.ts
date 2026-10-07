type NativeObject = Record<string, unknown>;
const object = (value: unknown): NativeObject => value && typeof value === 'object' && !Array.isArray(value) ? value as NativeObject : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const hosts = new Set(['manybot-files.manychat.io', 'manybot-files.s3.eu-central-1.amazonaws.com', 'manybot-thumbnails.s3.eu-central-1.amazonaws.com']);
export function mirrorMedia(payload: NativeObject): { url: string; type: 'image' | 'video' | 'audio' | 'file'; title: string; thumbnail: boolean } | null {
  const model = object(payload.model), content = object(model.content), data = object(content.data), header = object(content.header);
  const kind = text(payload.kind), url = kind === 'attachment' ? text(data.file) : kind === 'template' ? text(header.url) : ['image', 'sticker', 'video', 'file', 'audio', 'voice'].includes(kind) ? text(model.url) : '';
  if (!url) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:' || !hosts.has(parsed.hostname) || parsed.port || parsed.username || parsed.password) return null;
  const thumbnail = parsed.hostname === 'manybot-thumbnails.s3.eu-central-1.amazonaws.com';
  const mime = text(data.mime) || text(model.mime_type);
  const type = thumbnail || kind === 'image' || kind === 'sticker' || mime.startsWith('image/') ? 'image' :
    kind === 'video' || mime.startsWith('video/') ? 'video' : kind === 'audio' || kind === 'voice' || mime.startsWith('audio/') ? 'audio' : 'file';
  return { url: parsed.href, type, title: text(data.title) || text(header.name), thumbnail };
}
export function mirrorChoices(payload: NativeObject): string[] {
  const model = object(payload.model), result: string[] = [];
  if (Array.isArray(model.keyboard)) for (const key of model.keyboard) { const caption = text(object(key).caption); if (caption) result.push(caption); }
  if (Array.isArray(model.sections)) for (const section of model.sections) {
    const options = object(section).options;
    if (Array.isArray(options)) for (const option of options) { const caption = text(object(option).caption); if (caption) result.push(caption); }
  }
  return result;
}
