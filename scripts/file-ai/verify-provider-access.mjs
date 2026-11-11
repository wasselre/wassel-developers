// Uses the actual inherited analyzer and fal helper with synthetic inputs.
// No source-company data is accessed. A private temporary audio object
// is removed after the fal request; no application rows or metering rows are written.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { runEnrichmentJob } from '../../worker/src/runEnrichmentJob.ts';
import { transcribeAudioUrl } from '../../worker/src/marketing/content/falTranscribe.ts';
import { deploymentBinding } from '../validate-project-env.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const profile = JSON.parse(readFileSync(resolve(root, 'config/file-ai.json'), 'utf8'));
const isolation = deploymentBinding();
const origin = `https://${isolation.supabaseProjectRef}.supabase.co`;
assert.equal(isolation.application, 'wassel-developers');
assert.equal(process.env.SUPABASE_URL, origin);
assert.equal(profile.analysis.model, 'claude-haiku-4-5-20251001');
assert.equal(profile.transcription.model, 'fal-ai/wizper');
assert.equal(process.env.FAL_BASE_URL, 'https://queue.fal.run');
for (const name of ['FAL_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) assert.ok(process.env[name], `${name} missing`);
assert.ok(process.env.APP_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY, 'APP_ANTHROPIC_API_KEY or legacy ANTHROPIC_API_KEY missing');
const keyClaims = JSON.parse(Buffer.from(process.env.SUPABASE_SERVICE_ROLE_KEY.split('.')[1], 'base64url').toString());
assert.equal(keyClaims.ref, isolation.supabaseProjectRef);
assert.equal(keyClaims.role, 'service_role');
const sourceBlob = execFileSync('git', ['hash-object', 'worker/src/runEnrichmentJob.ts'], { cwd: root, encoding: 'utf8' }).trim();
const analyzer = readFileSync(resolve(root, 'worker/src/runEnrichmentJob.ts'), 'utf8');
assert.ok(analyzer.includes(`const ENRICH_MODEL = '${profile.analysis.model}'`));
assert.ok(analyzer.includes('result.link_suggestions = sugg'));
assert.ok(analyzer.includes('withPrivateAudio'));

const originalFetch = globalThis.fetch;
let suppressedMetering = 0;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
  if (url.origin === origin && url.pathname === '/rest/v1/ai_usage') {
    suppressedMetering++;
    return new Response(null, { status: 201 });
  }
  assert.ok([origin, 'https://api.anthropic.com', 'https://queue.fal.run'].includes(url.origin), 'Unexpected network origin');
  assert.ok(!url.username && !url.password, 'Credentials in URL rejected');
  const signal = AbortSignal.any([AbortSignal.timeout(30_000), ...(init.signal ? [init.signal] : [])]);
  return originalFetch(input, { ...init, signal, redirect: 'error' });
};
const storageHeaders = {
  Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
  apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
};
let audioPath;
let cleanupConfirmed = false;
try {
  // Synthetic vision input; the exact source analyzer performs JPEG conversion,
  // uses its original prompt/schema/model, and calls its original SDK wrapper.
  const requireWorker = createRequire(resolve(root, 'worker/package.json'));
  const sharp = requireWorker('sharp');
  const image = await sharp(Buffer.from('<svg width="256" height="192" xmlns="http://www.w3.org/2000/svg"><rect width="256" height="192" fill="#eee"/><path d="M40 95 L128 30 L216 95 Z" fill="#999"/><rect x="55" y="95" width="145" height="75" fill="#ccc"/></svg>')).png().toBuffer();
  const subjects = [{ value: 'other', label_ar: 'ملف عام', label_en: 'General file', applies_to_kinds: [] }];
  const vocab = Object.entries(profile.metadata.proposedVocabularyValues).flatMap(([dimension, values]) =>
    values.map((value) => ({ dimension, value, label_ar: value, applies_to_kinds: [] })));
  const client = {
    storage: { from: () => ({ download: async () => ({ data: new Blob([image]), error: null }) }) },
    from: (table) => {
      const query = {
        select: () => query, eq: () => query, in: () => query,
        maybeSingle: async () => ({ data: { value: { asset_enrich_v2: false } }, error: null }),
        then: (success, failure) => Promise.resolve({
          data: table === 'file_document_types' ? subjects : table === 'file_vocabularies' ? vocab : [],
          error: null, count: table === 'file_links' ? 1 : null,
        }).then(success, failure),
      };
      return query;
    },
    rpc: async () => ({ data: [], error: null }),
  };
  const result = await runEnrichmentJob({ supabase: client, env: {}, job: {
    id: 'synthetic-provider-check', fileId: randomUUID(), attempts: 1,
    storageBucket: 'synthetic-only', storagePath: 'image.png', mimeType: 'image/png',
    kind: 'image', sizeBytes: image.length, originalName: 'synthetic-image.png', documentType: 'other',
  } });
  assert.equal(result.model, profile.analysis.model);
  assert.ok(typeof result.description === 'string' && result.description.trim());
  assert.ok(profile.metadata.proposedVocabularyValues.primary_category.includes(result.primary_category));
  assert.ok(profile.metadata.proposedVocabularyValues.asset_nature.includes(result.asset_nature));
  console.log('PASS: analyzer with private-storage adapters returned real Haiku metadata.');

  // Two seconds of silence, not a customer recording; tests authentication and
  // the original queue/transcription API without requiring external sample media.
  const samples = 16000 * 2;
  const wave = Buffer.alloc(44 + samples * 2);
  wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28);
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40);
  audioPath = `file-ai/qa/${randomUUID()}.wav`;
  const uploaded = await fetch(`${origin}/storage/v1/object/marketing-assets/${audioPath}`, {
    method: 'POST', headers: { ...storageHeaders, 'Content-Type': 'audio/wav', 'cache-control': 'no-store' }, body: wave,
  });
  assert.ok(uploaded.ok, `Private synthetic upload failed (${uploaded.status})`);
  const publicResponse = await fetch(`${origin}/storage/v1/object/public/marketing-assets/${audioPath}`);
  assert.ok(!publicResponse.ok, 'Synthetic audio unexpectedly public');
  const signed = await fetch(`${origin}/storage/v1/object/sign/marketing-assets/${audioPath}`, {
    method: 'POST', headers: { ...storageHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 300 }),
  });
  assert.ok(signed.ok, `Signing synthetic audio failed (${signed.status})`);
  const signing = await signed.json();
  const signedPath = signing.signedURL ?? signing.signedUrl;
  assert.equal(typeof signedPath, 'string', 'Storage did not return a signed path');
  const url = signedPath.startsWith('https://') ? signedPath
    : `${origin}/storage/v1/${signedPath.replace(/^\//, '').replace(/^storage\/v1\//, '')}`;
  assert.equal(new URL(url).origin, origin);
  const fetched = await fetch(url);
  assert.ok(fetched.ok, 'Signed synthetic audio unavailable');
  const transcript = await transcribeAudioUrl(url, 2000, {
    language: null, model: profile.transcription.model, chunkLevel: 'segment',
    track: { area: 'internal', callSite: 'scripts/file-ai/provider-check', operation: 'transcribe' },
  });
  assert.equal(transcript.provider, 'fal');
  assert.equal(transcript.model, profile.transcription.model);
  assert.ok(Array.isArray(transcript.segments));
  console.log('PASS: original fal wizper helper completed using private audio and explicit language=null.');
} catch (error) {
  // No provider bodies, headers, URLs or secret-bearing process errors in logs.
  console.error(`Provider verification failed (${error?.status ?? error?.code ?? error?.name ?? 'error'}).`);
  process.exitCode = 1;
} finally {
  if (audioPath) {
    try {
      const removed = await fetch(`${origin}/storage/v1/object/marketing-assets`, {
        method: 'DELETE', headers: { ...storageHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [audioPath] }),
      });
      assert.ok(removed.ok);
      const missing = await fetch(`${origin}/storage/v1/object/authenticated/marketing-assets/${audioPath}`, { headers: storageHeaders });
      assert.ok(!missing.ok);
      cleanupConfirmed = true;
      console.log('PASS: private synthetic audio deleted and absence verified.');
    } catch {
      console.error(`Cleanup needs attention: marketing-assets/${audioPath}`);
      process.exitCode = 1;
    }
  }
  globalThis.fetch = originalFetch;
  if (process.exitCode !== 1) {
    assert.ok(cleanupConfirmed);
    assert.ok(suppressedMetering >= 2);
    console.log('No application or AI-usage rows written; no source data accessed or file worker started.');
  }
}
