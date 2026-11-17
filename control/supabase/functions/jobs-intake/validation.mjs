// Shared by the recruiting gateway and isolated tests. Never accepts an arbitrary MIME type.
export const MAX_TOTAL_BYTES = 3 * 1024 * 1024;
export const MAX_FILES = 3;
export const FILE_TYPES = Object.freeze({
  pdf: { mime: 'application/pdf', prefix: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', prefix: [0x50, 0x4b, 0x03, 0x04] },
  png: { mime: 'image/png', prefix: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  jpg: { mime: 'image/jpeg', prefix: [0xff, 0xd8, 0xff] },
  mp3: { mime: 'audio/mpeg' },
  m4a: { mime: 'audio/mp4' },
  wav: { mime: 'audio/wav' },
  ogg: { mime: 'audio/ogg', prefix: [0x4f, 0x67, 0x67, 0x53] },
  webm: { mime: 'audio/webm', prefix: [0x1a, 0x45, 0xdf, 0xa3] },
});
export class InputError extends Error {
  constructor(field, code = 'invalid') { super(code); this.field = field; this.code = code; }
}
const fail = (field, code) => { throw new InputError(field, code); };
const text = (value, min, max, field) => {
  if (typeof value !== 'string') fail(field);
  const result = value.trim();
  if (Array.from(result).length < min || Array.from(result).length > max || result.includes('\0')) fail(field);
  return result;
};
export function validateFields(fields) {
  if (!Array.isArray(fields) || fields.length > 15) fail('fields');
  const ids = new Set();
  return fields.map(field => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) fail('fields');
    const id = text(field.id, 1, 40, 'fields');
    if (!/^[a-z][a-z0-9_]*$/.test(id) || ids.has(id)) fail('fields');
    ids.add(id);
    if (!['text', 'textarea', 'file'].includes(field.type) || typeof field.required !== 'boolean') fail(id);
    const result = { id, type: field.type, required: field.required,
      label_ar: text(field.label_ar, 2, 160, id), label_en: text(field.label_en, 2, 160, id) };
    if (field.type === 'file') {
      if (!Array.isArray(field.extensions) || !field.extensions.length || field.extensions.some(ext => !Object.hasOwn(FILE_TYPES, ext)) || new Set(field.extensions).size !== field.extensions.length) fail(id);
      if (!Number.isInteger(field.max_bytes) || field.max_bytes < 1024 || field.max_bytes > MAX_TOTAL_BYTES) fail(id);
      result.extensions = [...field.extensions]; result.max_bytes = field.max_bytes;
    }
    return result;
  });
}
export function validateApplicant(data, fields) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('application');
  const name = text(data.name, 2, 120, 'name');
  const email = text(data.email, 3, 200, 'email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail('email');
  const phone = text(data.phone, 6, 40, 'phone').replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0));
  if (!/^[+0-9() -]+$/.test(phone) || phone.replace(/\D/g, '').length < 6) fail('phone');
  if (!['ar', 'en'].includes(data.lang)) fail('lang');
  if (data.consent !== true) fail('consent');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.idempotency_key ?? '')) fail('idempotency_key');
  if (!data.answers || typeof data.answers !== 'object' || Array.isArray(data.answers)) fail('answers');
  const expected = new Set(fields.filter(field => field.type !== 'file').map(field => field.id));
  if (Object.keys(data.answers).some(key => !expected.has(key))) fail('answers');
  const answers = {};
  for (const field of fields.filter(item => item.type !== 'file')) {
    answers[field.id] = text(data.answers[field.id] ?? '', field.required ? 2 : 0, field.type === 'text' ? 500 : 3000, field.id);
  }
  return { name, email, phone, lang: data.lang, consent: true, idempotency_key: data.idempotency_key.toLowerCase(), answers };
}
const ascii = (bytes, start, end) => String.fromCharCode(...bytes.slice(start, end));
export async function validateFiles(entries, fields) {
  if (!Array.isArray(entries) || entries.length > MAX_FILES) fail('files', 'file_count');
  const fileFields = fields.filter(field => field.type === 'file');
  const used = new Set(); let total = 0; const result = [];
  for (const [id, file] of entries) {
    const field = fileFields.find(item => item.id === id);
    if (!field || used.has(id) || !file || typeof file.arrayBuffer !== 'function') fail(id, 'file_field');
    used.add(id); total += file.size;
    if (!file.size || file.size > field.max_bytes || total > MAX_TOTAL_BYTES) fail(id, 'file_size');
    const extension = file.name.split('.').pop().toLowerCase();
    const type = FILE_TYPES[extension];
    if (!type || !field.extensions.includes(extension) || file.type.split(';')[0] !== type.mime) fail(id, 'file_type');
    // Read only the signature during validation. Upload bytes remain in the original File.
    const bytes = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    let valid = bytes.length >= 8;
    if (type.prefix) valid &&= type.prefix.every((byte, index) => bytes[index] === byte);
    if (extension === 'mp3') valid &&= ascii(bytes, 0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    if (extension === 'm4a') valid &&= ascii(bytes, 4, 8) === 'ftyp';
    if (extension === 'wav') valid &&= ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WAVE';
    if (!valid) fail(id, 'file_signature');
    result.push({ field_id: id, name: text(file.name.replace(/[\\/\x00-\x1f\x7f]/g, '_'), 1, 180, id), extension, mime: type.mime, size: file.size, file });
  }
  for (const field of fileFields) if (field.required && !used.has(field.id)) fail(field.id, 'required');
  return result;
}
export async function readLimitedBody(request, max = MAX_TOTAL_BYTES + 100 * 1024) {
  if (Number(request.headers.get('content-length') || 0) > max) fail('files', 'body_size');
  if (!request.body) fail('application');
  const reader = request.body.getReader(); const chunks = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); fail('files', 'body_size'); }
    chunks.push(value);
  }
  return new Blob(chunks);
}
