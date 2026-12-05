/**
 * Encrypted nightly copies outside Supabase, with injected provider I/O and no bucket creation.
 * Built to the published spec, not observed live. Passwords and service keys never enter argv or logs.
 */
import {
  constants as cryptoConstants, createCipheriv, createDecipheriv, createHash, createHmac,
  privateDecrypt, publicEncrypt, randomBytes,
} from 'node:crypto';
import { Readable } from 'node:stream';
import { activeCompanies } from './registry.mjs';
import { hostedRefusal } from './supabase.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const ENCRYPTION_MAGIC = Buffer.from('WASSEL01');
const GCM_TAG_BYTES = 16;
export const DEFAULT_RETENTION_DAYS = 30;
export const BACKUP_S3_ENV = Object.freeze([
  'FLEET_BACKUP_S3_ENDPOINT', 'FLEET_BACKUP_S3_BUCKET', 'FLEET_BACKUP_S3_REGION',
  'FLEET_BACKUP_S3_ACCESS_KEY_ID', 'FLEET_BACKUP_S3_SECRET_ACCESS_KEY',
]);

// Platform-owned schemas need Supabase's own extensions/roles and cannot be recreated by pg_restore.
// pg_dump already omits pg_catalog, pg_toast and information_schema. auth and storage are deliberately
// retained: auth keeps logins and password hashes; storage keeps file metadata. Vault is omitted because
// its project encryption key does not travel; every Vault value is re-set from the fleet secret store.
export const SUPABASE_INTERNAL_SCHEMAS = Object.freeze([
  '_realtime', 'cron', 'extensions', 'graphql', 'graphql_public', 'net', 'pgbouncer',
  'pgsodium', 'pgsodium_masks', 'realtime', 'supabase_functions', 'supabase_migrations', 'vault',
]);

function validPart(value, label) {
  if (!/^[a-z0-9-]+$/i.test(value ?? '')) throw new Error(`${label} is missing or invalid.`);
  return value;
}

/**
 * The shared pooler in session mode (port 5432), per docs/fleet/providers/supabase-management.md
 * "Database connections for pg_dump": GitHub-hosted runners are IPv4-only, and session mode keeps the
 * exported snapshot and pg_dump's session state (transaction mode on 6543 does not). The pooler host
 * carries a cluster index that is copied from the project's Connect dialog, so a company's own
 * `poolerHost` wins and `aws-0-<region>` is only the fallback. Built to the published spec, not observed
 * live. The pooler carries the ref in its username; the password is supplied separately in PGPASSWORD.
 */
const POOLER_HOST = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/;

export function poolerUrl(ref, region = 'ap-south-1', poolerHost = null) {
  validPart(ref, 'Project ref');
  const refusal = hostedRefusal(ref);
  if (refusal) throw new Error(refusal);
  validPart(region, 'Project region');
  const host = poolerHost ?? `aws-0-${region}.pooler.supabase.com`;
  if (!POOLER_HOST.test(host)) throw new Error('Pooler host must look like aws-<index>-<region>.pooler.supabase.com.');
  return `postgresql://postgres.${ref}@${host}:5432/postgres`;
}

export function dumpEnvironment(password) {
  if (!password) throw new Error('The database password is not in the fleet secret store.');
  return { PGPASSWORD: password };
}

/** pg_dump writes its custom-format stream to stdout. No password or dump path appears in argv. */
export function dumpCommand({ ref, includeAuth = true, region = 'ap-south-1', poolerHost = null, snapshot }) {
  const excluded = includeAuth ? SUPABASE_INTERNAL_SCHEMAS : [...SUPABASE_INTERNAL_SCHEMAS, 'auth'];
  if (typeof snapshot !== 'string' || !snapshot) throw new Error('A pg_dump snapshot is required.');
  return [
    'pg_dump', '-Fc', '--no-owner', '--no-acl', `--snapshot=${snapshot}`,
    ...excluded.map((schema) => `--exclude-schema=${schema}`),
    '--dbname', poolerUrl(ref, region, poolerHost),
  ];
}

/** Storage operations stay abstract here; the executor gets its service key only at run time. */
export function storageCopyPlan(buckets = []) {
  return buckets.map((entry) => {
    const bucket = typeof entry === 'string' ? entry : entry?.bucket ?? entry?.id ?? entry?.name;
    if (!bucket || bucket.includes('/') || bucket.includes('..')) throw new Error('A storage bucket name is invalid.');
    return {
      bucket,
      list: { operation: 'list', bucket },
      download: { operation: 'download', bucket, name: '<each listed object>' },
      archivePrefix: `${bucket}/`,
    };
  });
}

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** RSA-OAEP wraps a random AES-256 key; the streamed payload uses AES-256-GCM. */
export function encrypt(stream, publicKey) {
  if (!publicKey) throw new Error('FLEET_BACKUP_PUBLIC_KEY is not set.');
  const dataKey = randomBytes(32);
  const iv = randomBytes(12);
  const wrappedKey = publicEncrypt({ key: publicKey, padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, dataKey);
  if (wrappedKey.length > 65_535) throw new Error('The backup public key is too large.');
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  dataKey.fill(0);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(wrappedKey.length);
  return Readable.from((async function* encrypted() {
    yield Buffer.concat([ENCRYPTION_MAGIC, length, wrappedKey, iv]);
    for await (const chunk of stream) {
      const part = cipher.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      if (part.length) yield part;
    }
    const last = cipher.final();
    if (last.length) yield last;
    yield cipher.getAuthTag();
  })());
}

/** The inverse is used by the owner-run restore test; production backup jobs need only encrypt(). */
export function decrypt(stream, privateKey) {
  if (!privateKey) throw new Error('The owner-held backup private key is required.');
  return Readable.from((async function* decrypted() {
    let pending = Buffer.alloc(0);
    let cipher = null;
    let tail = Buffer.alloc(0);
    for await (const chunk of stream) {
      pending = Buffer.concat([pending, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      if (!cipher) {
        if (pending.length < ENCRYPTION_MAGIC.length + 2) continue;
        if (!pending.subarray(0, ENCRYPTION_MAGIC.length).equals(ENCRYPTION_MAGIC)) throw new Error('The encrypted backup format is not recognized.');
        const wrappedLength = pending.readUInt16BE(ENCRYPTION_MAGIC.length);
        const headerLength = ENCRYPTION_MAGIC.length + 2 + wrappedLength + 12;
        if (pending.length < headerLength) continue;
        const wrappedAt = ENCRYPTION_MAGIC.length + 2;
        const wrappedKey = pending.subarray(wrappedAt, wrappedAt + wrappedLength);
        const dataKey = privateDecrypt({ key: privateKey, padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, wrappedKey);
        const iv = pending.subarray(wrappedAt + wrappedLength, headerLength);
        cipher = createDecipheriv('aes-256-gcm', dataKey, iv);
        dataKey.fill(0);
        pending = pending.subarray(headerLength);
      }
      const data = Buffer.concat([tail, pending]);
      pending = Buffer.alloc(0);
      if (data.length <= GCM_TAG_BYTES) { tail = data; continue; }
      tail = data.subarray(data.length - GCM_TAG_BYTES);
      const plain = cipher.update(data.subarray(0, data.length - GCM_TAG_BYTES));
      if (plain.length) yield plain;
    }
    if (!cipher || tail.length !== GCM_TAG_BYTES) throw new Error('The encrypted backup is truncated.');
    cipher.setAuthTag(tail);
    const last = cipher.final();
    if (last.length) yield last;
  })());
}

async function bytesOf(value) {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === 'string' || value instanceof Uint8Array) return Buffer.from(value);
  if (value?.arrayBuffer) return Buffer.from(await value.arrayBuffer());
  const chunks = [];
  for await (const chunk of value ?? []) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function awsEncode(value, keepSlash = false) {
  let result = '';
  for (const byte of Buffer.from(String(value))) {
    const char = String.fromCharCode(byte);
    if (/[A-Za-z0-9_.~-]/.test(char) || (keepSlash && char === '/')) result += char;
    else result += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return result;
}

const hmac = (key, value) => createHmac('sha256', key).update(value).digest();

/** Minimal header-based SigV4, exported so the published AWS vector can pin every intermediate. */
export function signAwsRequest({
  method, url: input, region, service = 's3', accessKeyId, secretAccessKey, sessionToken,
  body = '', headers = {}, now = new Date(),
}) {
  const url = input instanceof URL ? new URL(input) : new URL(input);
  const payloadHash = headers['x-amz-content-sha256'] ?? sha256(Buffer.isBuffer(body) ? body : Buffer.from(body));
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const allHeaders = {
    ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), String(value)])),
    host: url.host,
    'x-amz-date': date,
  };
  if (sessionToken) allHeaders['x-amz-security-token'] = sessionToken;
  const names = Object.keys(allHeaders).sort();
  const canonicalHeaders = names.map((name) => `${name}:${allHeaders[name].trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  const query = [...url.searchParams.entries()]
    .map(([name, value]) => [awsEncode(name), awsEncode(value)])
    .sort(([aName, aValue], [bName, bValue]) => (aName < bName ? -1 : aName > bName ? 1 : aValue < bValue ? -1 : aValue > bValue ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`).join('&');
  const canonicalRequest = [method.toUpperCase(), awsEncode(decodeURIComponent(url.pathname), true), query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${date.slice(0, 8)}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonicalRequest)].join('\n');
  const dateKey = hmac(`AWS4${secretAccessKey}`, date.slice(0, 8));
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, service);
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { authorization, canonicalRequest, stringToSign, signature, payloadHash, headers: { ...allHeaders, Authorization: authorization } };
}

function s3Config(target = {}) {
  const env = target.env ?? process.env;
  const endpoint = target.endpoint ?? env.FLEET_BACKUP_S3_ENDPOINT;
  const bucket = target.bucket ?? env.FLEET_BACKUP_S3_BUCKET;
  const region = target.region ?? env.FLEET_BACKUP_S3_REGION;
  const accessKeyId = target.accessKeyId ?? env.FLEET_BACKUP_S3_ACCESS_KEY_ID;
  const secretAccessKey = target.secretAccessKey ?? env.FLEET_BACKUP_S3_SECRET_ACCESS_KEY;
  const sessionToken = target.sessionToken ?? env.FLEET_BACKUP_S3_SESSION_TOKEN;
  for (const [name, value] of Object.entries({ endpoint, bucket, region, accessKeyId, secretAccessKey })) {
    if (!value) throw new Error(`S3 backup setting is missing: ${name}.`);
  }
  const base = new URL(endpoint);
  if (base.protocol !== 'https:' && target.allowHttp !== true) throw new Error('The S3 backup endpoint must use HTTPS.');
  if (bucket.includes('/')) throw new Error('The S3 backup bucket is invalid.');
  const pathStyle = target.pathStyle ?? !['0', 'false'].includes(env.FLEET_BACKUP_S3_PATH_STYLE ?? '');
  return { base, bucket, region, accessKeyId, secretAccessKey, sessionToken, pathStyle };
}

function s3Url(config, key = '', query = {}) {
  const url = new URL(config.base);
  const basePath = url.pathname.replace(/\/$/, '');
  if (config.pathStyle) url.pathname = `${basePath}/${config.bucket}/${awsEncode(key, true)}`.replace(/\/$/, '');
  else {
    url.hostname = `${config.bucket}.${url.hostname}`;
    url.pathname = `${basePath}/${awsEncode(key, true)}`.replace(/\/$/, '');
  }
  for (const [name, value] of Object.entries(query)) if (value !== undefined) url.searchParams.append(name, value);
  return url;
}

async function s3Send(target, { method = 'GET', key = '', query = {}, body = Buffer.alloc(0), contentType } = {}) {
  const config = s3Config(target);
  const url = s3Url(config, key, query);
  const payloadHash = sha256(body);
  const headers = { 'x-amz-content-sha256': payloadHash };
  if (contentType) headers['content-type'] = contentType;
  const signed = signAwsRequest({ method, url, ...config, body, headers, now: target.now?.() ?? new Date() });
  const response = await (target.fetchImpl ?? fetch)(url, { method, headers: signed.headers, body: method === 'GET' || method === 'DELETE' ? undefined : body });
  if (!response.ok) {
    const error = new Error(`S3 ${method} failed with status ${response.status}; provider detail redacted.`);
    error.status = response.status;
    throw error;
  }
  return response;
}

export const backupObjectKey = (slug, date, name) => `${slug}/${date}/${name}`;
export const MULTIPART_PART_BYTES = 64 * 1024 * 1024;
const MAX_MULTIPART_PARTS = 10_000;

const etagOf = (response) => response.headers?.get?.('ETag') ?? response.headers?.get?.('etag') ?? null;
const xmlEscape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const xmlRoot = (text, name) => new RegExp(`^\\s*<${name}(?:\\s[^>]*)?>`).test(text);
const multipartLimitError = (partSize) => new Error(partSize === MULTIPART_PART_BYTES
  ? 'The object would need more than 10,000 parts at 64 MiB each, exceeding the 625 GiB limit. Use a larger part size before uploading.'
  : `The object would need more than 10,000 parts at ${partSize} bytes each. Use a larger part size before uploading.`);

/**
 * Stream an object through S3 multipart upload in 64 MiB parts. Only one part is buffered.
 * A declared object.sizeBytes is checked before CreateMultipartUpload; unknown-size streams are
 * still refused before part 10,001. Built to the published spec, not observed live.
 */
export async function uploadMultipart(target, object, partSize = MULTIPART_PART_BYTES) {
  if (!Number.isSafeInteger(partSize) || partSize < 1) throw new Error('The multipart part size is invalid.');
  if (object.sizeBytes !== undefined) {
    if (!Number.isSafeInteger(object.sizeBytes) || object.sizeBytes < 0) throw new Error('The multipart object size is invalid.');
    if (object.sizeBytes > partSize * MAX_MULTIPART_PARTS) throw multipartLimitError(partSize);
  }
  const input = object.body ?? object.stream;
  const created = await s3Send(target, {
    method: 'POST', key: object.key, query: { uploads: '' },
    contentType: object.contentType ?? 'application/octet-stream',
  });
  let uploadId;
  try {
    uploadId = xmlDecode(xmlText(await created.text(), 'UploadId'));
    if (!uploadId) throw new Error('S3 CreateMultipartUpload returned no UploadId.');

    const parts = [];
    const hash = createHash('sha256');
    const pending = Buffer.allocUnsafe(partSize);
    let pendingLength = 0;
    let sizeBytes = 0;

    async function uploadPart() {
      if (parts.length >= MAX_MULTIPART_PARTS) throw multipartLimitError(partSize);
      const partNumber = parts.length + 1;
      const response = await s3Send(target, {
        method: 'PUT', key: object.key, query: { partNumber, uploadId }, body: pending.subarray(0, pendingLength),
      });
      const etag = etagOf(response);
      if (!etag) throw new Error(`S3 UploadPart ${partNumber} returned no ETag.`);
      parts.push({ partNumber, etag });
      pendingLength = 0;
    }

    for await (const chunk of input ?? []) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (!data.length) continue;
      hash.update(data);
      sizeBytes += data.length;
      let offset = 0;
      while (offset < data.length) {
        const take = Math.min(partSize - pendingLength, data.length - offset);
        data.copy(pending, pendingLength, offset, offset + take);
        pendingLength += take;
        offset += take;
        if (pendingLength === partSize) await uploadPart();
      }
    }
    if (pendingLength || !parts.length) await uploadPart();
    const checksum = hash.digest('hex');
    if (object.checksum && object.checksum !== checksum) throw new Error('The encrypted backup checksum changed before upload.');

    const body = Buffer.from(`<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${parts.map((part) => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${xmlEscape(part.etag)}</ETag></Part>`).join('')}</CompleteMultipartUpload>`);
    const completed = await s3Send(target, {
      method: 'POST', key: object.key, query: { uploadId }, body,
    });
    const completedBody = await completed.text();
    if (xmlRoot(completedBody, 'Error')) throw new Error('S3 CompleteMultipartUpload returned an Error in its 200 response.');
    if (!xmlRoot(completedBody, 'CompleteMultipartUploadResult')) throw new Error('S3 CompleteMultipartUpload returned no CompleteMultipartUploadResult.');
    return {
      key: object.key, location: `s3://${s3Config(target).bucket}/${object.key}`,
      sizeBytes, checksum, etag: xmlDecode(xmlText(completedBody, 'ETag')) || null, parts: parts.length,
    };
  } catch (error) {
    if (uploadId) {
      try { await s3Send(target, { method: 'DELETE', key: object.key, query: { uploadId } }); } catch { /* Keep the original upload failure. */ }
    }
    throw error;
  }
}

/** Buffers only an already in-memory small object; async streams always use multipart upload. */
export async function uploadTo(target, object) {
  const input = object.body ?? object.stream;
  if (input && typeof input[Symbol.asyncIterator] === 'function') return uploadMultipart(target, object);
  const body = await bytesOf(input);
  const checksum = sha256(body);
  if (object.checksum && object.checksum !== checksum) throw new Error('The encrypted backup checksum changed before upload.');
  const response = await s3Send(target, { method: 'PUT', key: object.key, body, contentType: object.contentType ?? 'application/octet-stream' });
  const config = s3Config(target);
  return {
    key: object.key, location: `s3://${config.bucket}/${object.key}`, sizeBytes: body.length, checksum,
    etag: etagOf(response),
  };
}

const xmlText = (block, name) => block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? '';
const xmlDecode = (value) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');

/** All pages of ListObjectsV2, using only fields in the published S3 contract. */
export async function listS3Objects(target, { prefix = '' } = {}) {
  const objects = [];
  let continuationToken;
  do {
    const response = await s3Send(target, { query: { 'list-type': '2', prefix, 'continuation-token': continuationToken } });
    const text = await response.text();
    for (const match of text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const block = match[1];
      objects.push({
        key: xmlDecode(xmlText(block, 'Key')),
        lastModified: xmlText(block, 'LastModified'),
        size: Number(xmlText(block, 'Size') || 0),
        etag: xmlText(block, 'ETag'),
      });
    }
    continuationToken = xmlText(text, 'IsTruncated') === 'true' ? xmlDecode(xmlText(text, 'NextContinuationToken')) : undefined;
  } while (continuationToken);
  return objects;
}

export async function deleteS3Object(target, key) {
  const response = await s3Send(target, { method: 'DELETE', key });
  if (response.status !== 204) throw new Error(`S3 DELETE returned ${response.status}, not the documented 204.`);
}

/** Downloads one encrypted object for the restore test; error bodies are never surfaced. */
export async function downloadS3Object(target, key) {
  const response = await s3Send(target, { key });
  const body = Buffer.from(await response.arrayBuffer());
  return { stream: Readable.from(body), body, key, sizeBytes: body.length, checksum: sha256(body), location: `s3://${s3Config(target).bucket}/${key}` };
}

/** Every offboarding record protects its company's objects until remove is completely done. */
export function protectedOffboardingSlugs(records) {
  const values = Array.isArray(records) ? records : Object.values(records ?? {});
  return [...new Set(values.map((row) => row?.record ?? row)
    .filter((record) => record?.slug && record.steps?.remove?.state !== 'done')
    .map((record) => record.slug))].sort();
}

/** Protected companies lose nothing; every other company keeps its newest complete daily set. */
export function retention(objects, { days = DEFAULT_RETENTION_DAYS, now = new Date(), protectedSlugs = [] } = {}) {
  if (!Number.isFinite(days) || days < 0) throw new Error('Retention days must be a non-negative number.');
  const protectedCompanies = new Set(protectedSlugs);
  const cutoff = new Date(now).getTime() - days * DAY_MS;
  const byCompany = new Map();
  for (const object of objects) {
    const key = object.key ?? object.Key;
    if (!key?.includes('/')) continue;
    const slug = key.split('/')[0];
    const day = key.split('/')[1];
    const embeddedTime = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T23:59:59.999Z`) : Number.NaN;
    const rawTime = object.lastModified ?? object.LastModified;
    const parsedTime = rawTime ? Date.parse(rawTime) : Number.NaN;
    const time = Number.isFinite(parsedTime) ? parsedTime : embeddedTime;
    if (!byCompany.has(slug)) byCompany.set(slug, []);
    byCompany.get(slug).push({ key, time, prefix: /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${slug}/${day}/` : null });
  }
  const remove = [];
  for (const [slug, entries] of byCompany) {
    if (protectedCompanies.has(slug)) continue;
    entries.sort((a, b) => b.time - a.time || b.key.localeCompare(a.key));
    const newest = entries[0];
    for (const entry of entries) {
      if (!Number.isFinite(entry.time) || entry.time >= cutoff) continue;
      if (entry.key === newest.key || (newest.prefix && entry.key.startsWith(newest.prefix))) continue;
      remove.push(entry.key);
    }
  }
  return remove.sort();
}

function utcDate(now) {
  return new Date(now).toISOString().slice(0, 10);
}

export function nightlyPlan(registry, { now = new Date(), log = () => {} } = {}) {
  const date = utcDate(now);
  return activeCompanies(registry).filter((company) => {
    const retired = hostedRefusal(company.ref);
    if (retired) log(`${company.slug}: skipped, no outside backup: ${retired}`);
    return !retired;
  }).map((company) => ({
    slug: company.slug, ref: company.ref, region: company.region ?? 'ap-south-1', date,
    buckets: company.buckets ?? [],
    databaseKey: backupObjectKey(company.slug, date, 'db.dump.enc'),
    filesKey: backupObjectKey(company.slug, date, 'files.tar.enc'),
  }));
}

export function missingBackupEnv(env = process.env) {
  const missing = [];
  if (env.FLEET_BACKUPS_ENABLED !== '1') missing.push('FLEET_BACKUPS_ENABLED');
  for (const name of BACKUP_S3_ENV) if (!env[name]) missing.push(name);
  if (!env.FLEET_BACKUP_PUBLIC_KEY) missing.push('FLEET_BACKUP_PUBLIC_KEY');
  return missing;
}

export function assertBackupEnabled(env = process.env) {
  const missing = missingBackupEnv(env);
  if (missing.length) throw new Error(`Outside backups are OFF or incomplete. Missing: ${missing.join(', ')}`);
}

/** Fetches the legacy service_role key at run time through the documented Management API. */
export async function fetchStorageServiceKey(company, { apiImpl } = {}) {
  if (!apiImpl) throw new Error('A Management API function must be injected.');
  const keys = await apiImpl(`/projects/${company.ref}/api-keys?reveal=true`);
  const key = Array.isArray(keys) ? keys.find((entry) => entry.name === 'service_role')?.api_key : null;
  if (!key) throw new Error(`No service_role key is available for ${company.slug}.`);
  return key;
}

function tarHeader(name, size, now) {
  if (Buffer.byteLength(name) > 255) throw new Error('A storage object name is too long for the tar archive.');
  let shortName = name;
  let prefix = '';
  if (Buffer.byteLength(shortName) > 100) {
    for (let slash = name.lastIndexOf('/'); slash > 0; slash = name.lastIndexOf('/', slash - 1)) {
      const candidatePrefix = name.slice(0, slash);
      const candidateName = name.slice(slash + 1);
      if (Buffer.byteLength(candidatePrefix) <= 155 && Buffer.byteLength(candidateName) <= 100) {
        prefix = candidatePrefix;
        shortName = candidateName;
        break;
      }
    }
  }
  if (Buffer.byteLength(shortName) > 100) throw new Error('A storage object name cannot be represented in the tar archive.');
  const header = Buffer.alloc(512);
  const write = (value, offset, length) => header.write(String(value), offset, length, 'utf8');
  const octal = (value, length) => `${Math.max(0, value).toString(8).padStart(length - 1, '0')}\0`;
  write(shortName, 0, 100);
  if (prefix) write(prefix, 345, 155);
  write(octal(0o644, 8), 100, 8);
  write(octal(0, 8), 108, 8);
  write(octal(0, 8), 116, 8);
  write(octal(size, 12), 124, 12);
  write(octal(Math.floor(new Date(now).getTime() / 1000), 12), 136, 12);
  header.fill(32, 148, 156);
  write('0', 156, 1);
  write('ustar', 257, 6);
  write('00', 263, 2);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return header;
}

function safeArchiveName(bucket, name) {
  const value = `${bucket}/${name}`;
  if (!name || name.startsWith('/') || value.split('/').some((part) => part === '..')) throw new Error('A storage object name is unsafe for a tar archive.');
  return value;
}

/** A streaming ustar archive; list/download functions and their credentials are injected. */
export function copyStorageToTar(plans, { list, download, now = new Date() }) {
  return Readable.from((async function* archive() {
    for (const plan of plans) {
      const entries = await list(plan.bucket);
      for (const entry of entries) {
        const name = typeof entry === 'string' ? entry : entry.name;
        const body = await bytesOf(await download(plan.bucket, name));
        yield tarHeader(safeArchiveName(plan.bucket, name), body.length, now);
        yield body;
        const padding = body.length % 512;
        if (padding) yield Buffer.alloc(512 - padding);
      }
    }
    yield Buffer.alloc(1024);
  })());
}

const combinedChecksum = (database, files) => sha256(`${database.checksum}\n${files.checksum}`);
const backupLocation = (database) => database.location.slice(0, -'db.dump.enc'.length);

/**
 * Runs companies serially and records every outcome. A failure is sanitized and returned as a
 * "today" monitor alert; it never prevents the remaining companies from running.
 */
export async function runNightly(deps) {
  const now = typeof deps.now === 'function' ? deps.now : () => deps.now ?? new Date();
  const plan = deps.plan ?? nightlyPlan(deps.registry, { now: now(), log: deps.log });
  const results = [];
  const failures = [];
  const record = deps.record ?? (async () => {});
  for (const company of plan) {
    let stage = 'prepare';
    let result;
    try {
      const secrets = await deps.readSecrets(company.slug);
      const password = secrets.dbPassword ?? secrets.db_password;
      const serviceKey = deps.fetchServiceKey ? await deps.fetchServiceKey(company) : undefined;
      const buckets = deps.listBuckets ? await deps.listBuckets(company) : company.buckets;
      const plans = storageCopyPlan(buckets);
      stage = 'database';
      const snapshot = await deps.openDumpSnapshot({ company, password });
      let counts;
      let database;
      try {
        if (typeof snapshot?.id !== 'string' || !snapshot.id) throw new Error('The database snapshot is unavailable.');
        counts = snapshot.counts;
        if (!counts || typeof counts !== 'object' || Array.isArray(counts)) throw new Error('Database table counts are unavailable.');
        const argv = dumpCommand({ ref: company.ref, region: company.region, poolerHost: company.poolerHost ?? null, snapshot: snapshot.id });
        const dumped = await deps.dump({ company, argv, env: dumpEnvironment(password) });
        database = await (deps.upload ?? uploadTo)(deps.target, {
          key: company.databaseKey, stream: encrypt(dumped.stream ?? dumped.body ?? dumped, deps.publicKey ?? deps.target?.env?.FLEET_BACKUP_PUBLIC_KEY),
        });
        if (dumped.completion) await dumped.completion;
      } finally {
        await snapshot.close();
      }
      stage = 'files';
      const copied = await deps.copyStorage({ company, plans, serviceKey });
      const files = await (deps.upload ?? uploadTo)(deps.target, {
        key: company.filesKey, stream: encrypt(copied.stream ?? copied.body ?? copied, deps.publicKey ?? deps.target?.env?.FLEET_BACKUP_PUBLIC_KEY),
      });
      stage = 'retention';
      let deleted = 0;
      if (deps.listObjects && deps.deleteObject) {
        const prefix = `${company.slug}/`;
        const listed = await deps.listObjects(deps.target, { prefix });
        const objects = listed.filter((object) => (object.key ?? object.Key)?.startsWith(prefix));
        const offboardingRecords = deps.offboardingRecords ?? deps.registry?.offboardingRecords ?? deps.registry?.offboardings;
        const protectedSlugs = [
          ...protectedOffboardingSlugs(offboardingRecords),
          ...(deps.protectedSlugs ?? []),
        ];
        const keys = retention(objects, { days: deps.retentionDays, now: now(), protectedSlugs });
        for (const key of keys) { await deps.deleteObject(deps.target, key); deleted += 1; }
      }
      result = {
        slug: company.slug, kind: 'nightly', ok: true,
        sizeBytes: database.sizeBytes + files.sizeBytes, checksum: combinedChecksum(database, files),
        location: backupLocation(database), detail: { database, files, counts, retentionDeleted: deleted },
      };
    } catch {
      result = {
        slug: company.slug, kind: 'nightly', ok: false, sizeBytes: 0, checksum: null, location: null,
        detail: { stage, error: 'Backup failed; provider detail redacted.' },
      };
    }
    try { await record(result); } catch {
      result = { ...result, ok: false, detail: { stage: 'record', error: 'The control record failed; provider detail redacted.' } };
    }
    results.push(result);
    if (!result.ok) failures.push({ ...result, alert: `${company.slug}: nightly backup failed today (${result.detail.stage}).` });
  }
  return { ok: failures.length === 0, results, failures, alerts: failures.map((failure) => ({ slug: failure.slug, kind: 'nightly', level: 'alert', message: failure.alert })) };
}
