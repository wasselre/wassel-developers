/**
 * Outside-backup plans, crypto, SigV4 and failure isolation with synthetic data and injected fakes.
 * No provider, real fleet registry, environment file or credential is used.
 */
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { compareRecordedCounts, monthlyRestorePick, restoreOutsideAndCompare } from './lib/backup.mjs';
import {
  copyStorageToTar, decrypt, dumpCommand, dumpEnvironment, encrypt, fetchStorageServiceKey,
  missingBackupEnv, nightlyPlan, retention, runNightly, sha256, signAwsRequest, storageCopyPlan, uploadMultipart, uploadTo,
} from './lib/outsideBackup.mjs';

const ref = 'fakeabcdefghijklmnop1';
const otherRef = 'fakeqrstuvwxyzabcdef2';
const CLI = fileURLToPath(new URL('./backup-nightly.mjs', import.meta.url));
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const dirs = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }); });
const collect = async (stream) => { const chunks = []; for await (const chunk of stream) chunks.push(Buffer.from(chunk)); return Buffer.concat(chunks); };
const registry = () => ({ companies: {
  alpha: { slug: 'alpha', ref, status: 'active' },
  beta: { slug: 'beta', ref: otherRef, status: 'active' },
  suspended: { slug: 'suspended', ref, status: 'suspended' },
  leaving: { slug: 'leaving', ref, status: 'offboarding' },
  gone: { slug: 'gone', ref, status: 'removed' },
} });

function registryFile() {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-outside-test-'));
  dirs.push(dir);
  const file = join(dir, 'registry.json');
  writeFileSync(file, JSON.stringify(registry()));
  return file;
}

describe('outside backup plans', () => {
  it('covers active and suspended companies and skips offboarding and removed companies', () => {
    const plan = nightlyPlan(registry(), { now: new Date('2026-11-11T01:00:00Z') });
    expect(plan.map((company) => company.slug)).toEqual(['alpha', 'beta', 'suspended']);
    expect(plan[0]).toMatchObject({
      databaseKey: 'alpha/2026-11-11/db.dump.enc', filesKey: 'alpha/2026-11-11/files.tar.enc',
    });
  });

  it('dumps custom format with auth but no Vault or password in argv', () => {
    const argv = dumpCommand({ ref });
    const text = argv.join(' ');
    expect(argv[0]).toBe('pg_dump');
    expect(argv).toContain('-Fc');
    expect(text).toContain(`postgres.${ref}@`);
    expect(text).toContain('--exclude-schema=vault');
    expect(text).not.toContain('--exclude-schema=auth');
    expect(text).not.toContain('PGPASSWORD');
    expect(text).not.toContain('synthetic-password');
    expect(dumpCommand({ ref, includeAuth: false }).join(' ')).toContain('--exclude-schema=auth');
    expect(dumpEnvironment('synthetic-password')).toEqual({ PGPASSWORD: 'synthetic-password' });
    expect(storageCopyPlan(['company-files'])[0]).toMatchObject({ bucket: 'company-files', list: { operation: 'list' }, download: { operation: 'download' } });
  });

  it('fetches the service key at run time without returning it in plans or errors', async () => {
    let path;
    const key = await fetchStorageServiceKey({ slug: 'alpha', ref }, { apiImpl: async (value) => {
      path = value;
      return [{ name: 'service_role', api_key: 'synthetic-service-key' }];
    } });
    expect(key).toBe('synthetic-service-key');
    expect(path).toBe(`/projects/${ref}/api-keys?reveal=true`);
    expect(JSON.stringify(storageCopyPlan(['company-files']))).not.toContain(key);
  });
});

describe('encryption and S3 contract', () => {
  it('round-trips a stream and produces ciphertext different from the clear data', async () => {
    const clear = Buffer.from('synthetic database bytes\n'.repeat(1000));
    const encrypted = await collect(encrypt(Readable.from([clear.subarray(0, 17), clear.subarray(17)]), publicKey));
    expect(encrypted.equals(clear)).toBe(false);
    expect(encrypted.length).toBeGreaterThan(clear.length);
    const restored = await collect(decrypt(Readable.from([encrypted.subarray(0, 23), encrypted.subarray(23, 311), encrypted.subarray(311)]), privateKey));
    expect(restored.equals(clear)).toBe(true);
  });

  it('matches every intermediate of the published AWS get-vanilla vector', () => {
    const signed = signAwsRequest({
      method: 'GET', url: 'https://example.amazonaws.com/', region: 'us-east-1', service: 'service',
      accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      now: new Date('2015-08-30T12:36:00Z'),
    });
    expect(signed.canonicalRequest).toBe('GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256(signed.canonicalRequest)).toBe('bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63');
    expect(signed.stringToSign).toBe('AWS4-HMAC-SHA256\n20150830T123600Z\n20150830/us-east-1/service/aws4_request\nbb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63');
    expect(signed.signature).toBe('5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  });

  it('uploads one signed encrypted PUT and records its actual SHA-256', async () => {
    let request;
    const target = {
      endpoint: 'https://storage.example.invalid', bucket: 'synthetic-backups', region: 'ap-south-1',
      accessKeyId: 'synthetic-access', secretAccessKey: 'synthetic-secret', now: () => new Date('2026-11-11T01:02:03Z'),
      fetchImpl: async (url, init) => {
        request = { url: String(url), init };
        return { ok: true, status: 200, headers: new Map([['ETag', '"synthetic-etag"']]) };
      },
    };
    const result = await uploadTo(target, { key: 'alpha/2026-11-11/db.dump.enc', body: Buffer.from('encrypted synthetic bytes') });
    expect(request.url).toBe('https://storage.example.invalid/synthetic-backups/alpha/2026-11-11/db.dump.enc');
    expect(request.init.method).toBe('PUT');
    expect(request.init.headers['x-amz-content-sha256']).toBe(result.checksum);
    expect(request.init.headers.Authorization).toContain('AWS4-HMAC-SHA256 Credential=synthetic-access/20261111/ap-south-1/s3/aws4_request');
    expect(result).toMatchObject({ sizeBytes: 25, checksum: sha256('encrypted synthetic bytes'), location: 's3://synthetic-backups/alpha/2026-11-11/db.dump.enc' });
  });

  it('streams multipart parts and completes with their ETags without buffering the whole object', async () => {
    const requests = [];
    const target = {
      endpoint: 'https://storage.example.invalid', bucket: 'synthetic-backups', region: 'ap-south-1',
      accessKeyId: 'synthetic-access', secretAccessKey: 'synthetic-secret', now: () => new Date('2026-11-11T01:02:03Z'),
      fetchImpl: async (url, init) => {
        requests.push({ url: new URL(url), init });
        const create = new URL(url).searchParams.has('uploads') && init.method === 'POST';
        return {
          ok: true, status: 200,
          headers: new Map([['ETag', `"part-${requests.length}"`]]),
          text: async () => create ? '<InitiateMultipartUploadResult><UploadId>synthetic-upload</UploadId></InitiateMultipartUploadResult>' : '',
        };
      },
    };
    const result = await uploadMultipart(target, {
      key: 'alpha/2026-11-11/db.dump.enc', stream: Readable.from(['abcd', 'efgh', 'ij']),
    }, 4);
    expect(requests.map(({ init }) => init.method)).toEqual(['POST', 'PUT', 'PUT', 'PUT', 'POST']);
    expect(requests[0].url.searchParams.has('uploads')).toBe(true);
    expect(requests.slice(1, 4).map(({ init }) => Buffer.from(init.body).toString())).toEqual(['abcd', 'efgh', 'ij']);
    expect(requests.at(-1).url.searchParams.get('uploadId')).toBe('synthetic-upload');
    expect(Buffer.from(requests.at(-1).init.body).toString()).toContain('<CompleteMultipartUpload>');
    expect(result).toMatchObject({ sizeBytes: 10, checksum: sha256('abcdefghij'), parts: 3 });
  });
});

describe('retention and isolated nightly runs', () => {
  it('drops sets older than 30 days but keeps the newest complete set of every company', () => {
    const objects = [
      { key: 'alpha/2026-09-01/db.dump.enc', lastModified: '2026-09-01T02:00:00Z' },
      { key: 'alpha/2026-10-01/db.dump.enc', lastModified: '2026-10-01T02:00:00Z' },
      { key: 'alpha/2026-11-10/db.dump.enc', lastModified: '2026-11-10T02:00:00Z' },
      { key: 'alpha/2026-11-10/files.tar.enc', lastModified: '2026-11-10T02:01:00Z' },
      { key: 'beta/2026-08-01/db.dump.enc', lastModified: '2026-08-01T02:00:00Z' },
    ];
    expect(retention(objects, { now: new Date('2026-11-11T02:00:00Z') })).toEqual([
      'alpha/2026-09-01/db.dump.enc', 'alpha/2026-10-01/db.dump.enc',
    ]);
  });

  it('records and returns one company failure while every later company still runs', async () => {
    const records = [];
    const uploads = [];
    const result = await runNightly({
      registry: { companies: { alpha: registry().companies.alpha, beta: registry().companies.beta } },
      now: new Date('2026-11-11T01:00:00Z'), publicKey,
      readSecrets: async () => ({ dbPassword: 'synthetic-db-password' }),
      fetchServiceKey: async () => 'synthetic-service-key',
      listBuckets: async () => ['company-files'],
      countDatabase: async () => ({ public: { records: 3 }, auth: { users: 2 } }),
      dump: async ({ company }) => {
        if (company.slug === 'alpha') throw new Error('synthetic secret must not reach the record');
        return Readable.from('synthetic pg dump');
      },
      copyStorage: async () => Readable.from('synthetic tar'),
      upload: async (target, object) => {
        const body = await collect(object.stream);
        uploads.push(object.key);
        return { key: object.key, location: `s3://synthetic/${object.key}`, sizeBytes: body.length, checksum: sha256(body) };
      },
      record: async (record) => { records.push(record); },
    });
    expect(uploads).toEqual(['beta/2026-11-11/db.dump.enc', 'beta/2026-11-11/files.tar.enc']);
    expect(records.map((record) => [record.slug, record.ok])).toEqual([['alpha', false], ['beta', true]]);
    expect(records[0].detail.error).not.toContain('synthetic secret');
    expect(records[1].detail.counts).toEqual({ public: { records: 3 }, auth: { users: 2 } });
    expect(result.failures).toHaveLength(1);
    expect(result.alerts[0].message).toContain('today');
    expect(result.ok).toBe(false);
  });

  it('lists only the company prefix and never deletes another company objects', async () => {
    const deleted = [];
    const listOptions = [];
    const result = await runNightly({
      registry: { companies: { alpha: registry().companies.alpha } },
      now: new Date('2026-11-11T01:00:00Z'), publicKey,
      readSecrets: async () => ({ dbPassword: 'synthetic-db-password' }),
      listBuckets: async () => [], countDatabase: async () => ({ auth: { users: 1 } }),
      dump: async () => Readable.from('synthetic pg dump'), copyStorage: async () => Readable.from('synthetic tar'),
      upload: async (target, object) => ({
        key: object.key, location: `s3://synthetic/${object.key}`, sizeBytes: 1, checksum: 'synthetic-checksum',
      }),
      listObjects: async (target, options) => {
        listOptions.push(options);
        return [
          { key: 'alpha/2026-09-01/db.dump.enc', lastModified: '2026-09-01T02:00:00Z' },
          { key: 'alpha/2026-11-10/db.dump.enc', lastModified: '2026-11-10T02:00:00Z' },
          { key: 'beta/2026-08-01/db.dump.enc', lastModified: '2026-08-01T02:00:00Z' },
        ];
      },
      deleteObject: async (target, key) => { deleted.push(key); },
    });
    expect(result.ok).toBe(true);
    expect(listOptions).toEqual([{ prefix: 'alpha/' }]);
    expect(deleted).toEqual(['alpha/2026-09-01/db.dump.enc']);
  });
});

describe('monthly restore test', () => {
  it('picks the oldest test and rotates after that company is tested', () => {
    const now = new Date('2026-11-11T00:00:00Z');
    const first = monthlyRestorePick(registry(), [
      { slug: 'alpha', kind: 'restore_test', finished_at: '2026-09-01T00:00:00Z' },
      { slug: 'beta', kind: 'restore_test', finished_at: '2026-10-01T00:00:00Z' },
    ], now);
    expect(first.slug).toBe('alpha');
    const second = monthlyRestorePick(registry(), [
      { slug: 'alpha', kind: 'restore_test', finished_at: '2026-11-01T00:00:00Z' },
      { slug: 'beta', kind: 'restore_test', finished_at: '2026-10-01T00:00:00Z' },
    ], now);
    expect(second.slug).toBe('beta');
    expect(monthlyRestorePick(registry(), [], now).slug).not.toBe('leaving');
    expect(monthlyRestorePick(registry(), [], now).slug).not.toBe('gone');
  });

  it('compares against nightly counts, including auth, and records a missing-schema mismatch', async () => {
    const records = [];
    let cleaned = false;
    const expectedCounts = { public: { synthetic: 2 }, auth: { users: 2 } };
    const result = await restoreOutsideAndCompare({
      registry: registry(), history: [], now: new Date('2026-11-11T00:00:00Z'), privateKey: 'synthetic-owner-key',
      download: async () => ({
        stream: Readable.from('encrypted'), sizeBytes: 9, checksum: 'synthetic-checksum',
        location: 's3://synthetic/latest', counts: expectedCounts,
      }),
      decrypt: (stream, key) => { expect(key).toBe('synthetic-owner-key'); return stream; },
      restoreDump: async ({ dump }) => {
        expect(await collect(dump)).toEqual(Buffer.from('encrypted'));
        return { dir: '/synthetic/throwaway', cleanup: async () => { cleaned = true; } };
      },
      compare: async ({ dir, expectedCounts: supplied }) => {
        expect(dir).toBe('/synthetic/throwaway');
        expect(supplied).toEqual(expectedCounts);
        const counts = compareRecordedCounts(supplied, { public: { synthetic: 1 } });
        return {
          ok: counts.ok, tables: 2, rows: { exported: 2, restored: 1 }, counts,
          failed: [{ table: 'public.synthetic' }, ...counts.failed], files: { ok: true },
        };
      },
      record: async (record) => { records.push(record); },
    });
    expect(result.ok).toBe(false);
    expect(result.report.counts.failed).toContainEqual({ schema: 'auth', error: 'missing_schema', ok: false });
    expect(result.alert.message).toMatch(/differs/);
    expect(records[0]).toMatchObject({ kind: 'restore_test', ok: false, sizeBytes: 9, checksum: 'synthetic-checksum' });
    expect(cleaned).toBe(true);
  });
});

describe('off by default and manual workflow', () => {
  it('apply refuses before reading a registry when the switch and settings are absent', () => {
    const run = spawnSync(process.execPath, [CLI, '--apply', '--registry', '/not/read'], {
      env: { PATH: process.env.PATH ?? '' }, encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('FLEET_BACKUPS_ENABLED');
    expect(run.stderr).toContain('FLEET_BACKUP_S3_BUCKET');
    expect(run.stderr).toContain('FLEET_BACKUP_PUBLIC_KEY');
    expect(missingBackupEnv({})).toContain('FLEET_BACKUPS_ENABLED');
  });

  it('CLI dry-run prints every eligible company without provider calls', () => {
    const run = spawnSync(process.execPath, [CLI, '--registry', registryFile()], {
      env: { PATH: process.env.PATH ?? '' }, encoding: 'utf8',
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('DRY-RUN');
    for (const slug of ['alpha', 'beta', 'suspended']) expect(run.stdout).toContain(slug);
    for (const slug of ['leaving', 'gone']) expect(run.stdout).not.toContain(slug);
  });

  it('workflow is dispatch-only and never uploads an artifact or prints a dump', () => {
    const text = readFileSync('.github/workflows/backup-nightly.yml', 'utf8');
    expect(text).toMatch(/^on:\n  workflow_dispatch:/m);
    expect(text).not.toMatch(/^  schedule:/m);
    expect(text).toContain('# schedule:');
    expect(text).toContain('switch on after the owner chooses the bucket and region');
    expect(text).toContain("if: vars.FLEET_BACKUPS_ENABLED == 'true'");
    expect(text).toContain('vars.FLEET_ALLOWED_ACTOR');
    expect(text).not.toContain('actions/upload-artifact');
    expect(text).not.toMatch(/\bcat\b/);
  });
});


describe('storage archive format', () => {
  it('keeps long object names in a ustar prefix instead of truncating them', async () => {
    const name = `folder/${'p'.repeat(110)}/file.pdf`;
    const archive = await collect(copyStorageToTar(storageCopyPlan(['company-files']), {
      list: async () => [name], download: async () => Buffer.from('synthetic file'),
      now: new Date('2026-11-11T00:00:00Z'),
    }));
    expect(archive.subarray(0, 100).toString().replaceAll('\0', '')).toBe('file.pdf');
    expect(archive.subarray(345, 500).toString().replaceAll('\0', '')).toBe(`company-files/folder/${'p'.repeat(110)}`);
    expect(archive.subarray(512, 526).toString()).toBe('synthetic file');
  });
});
