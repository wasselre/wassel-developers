import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

// Offline capability-profile validation. Does not contact providers or a database,
// inspect secret files, authorize deployment, or establish runtime readiness.
// Since S5 the worker reads every model, token and size limit from config/file-ai.json through
// worker/src/fileAi/profile.ts (no constants in runEnrichmentJob.ts), so this checks the profile's values and
// that the worker reads them from it (RV-S7-1).
export function validateProfile(profile, isolation, enrichmentSource, mediaSource, profileSource) {
  assert.equal(profile.schemaVersion, 1);
  assert.equal(isolation.application, 'wassel-developers');
  assert.equal(profile.application, isolation.application);
  assert.equal(profile.credentials.policy, 'owner-authorized-provider-reuse');
  assert.deepEqual(profile.credentials.sharedProviderKeys, ['ANTHROPIC_API_KEY', 'FAL_KEY']);
  assert.equal(profile.credentials.databaseAndStorage, 'independent-app');
  assert.equal(profile.activation.enabled, true, 'File-only capability must be explicitly reviewed');
  assert.equal(profile.activation.automaticBackfill, false);
  assert.equal(profile.activation.scope, 'file-enrichment-only');
  const a = profile.analysis;
  assert.equal(a.provider, 'anthropic');
  assert.ok(typeof a.model === 'string' && a.model.length > 0, 'analysis.model');
  assert.ok(a.maxOutputTokens >= 200 && a.maxOutputTokens <= 16000, 'analysis.maxOutputTokens');
  assert.ok(a.retryOutputTokens >= a.maxOutputTokens, 'analysis.retryOutputTokens is at least maxOutputTokens');
  // The classic pipeline stays until the owner-approved comparison (scripts/file-ai/compare-pipelines.mjs).
  assert.equal(a.pipeline, 'classic', 'analysis.pipeline switches to pages only after the owner approves the comparison');
  assert.equal(a.limits.pdfBytes, 20 * 1024 * 1024);
  assert.equal(a.limits.mediaBytes, 400 * 1024 * 1024);
  assert.ok(a.limits.videoFrames >= 0 && a.limits.videoFrames <= 20);
  assert.ok(mediaSource.includes(`scale=${a.limits.imageLongEdgePx}:${a.limits.imageLongEdgePx}:`));
  for (const [name, model] of [['pages.fillModel', a.pages.fillModel], ['pages.vision.model', a.pages.vision.model]]) {
    assert.ok(typeof model === 'string' && model.length > 0, `analysis.${name}`);
  }
  assert.ok(a.pages.batchPages >= 1, 'pages are read in batches, with no size limit');
  assert.ok(['tesseract', 'none'].includes(a.pages.ocr.engine));
  assert.equal(a.imageV2.enabled, false);
  // The worker takes all of it from the profile.
  assert.ok(enrichmentSource.includes("from './fileAi/profile.js'"), 'runEnrichmentJob reads the profile');
  assert.ok(enrichmentSource.includes('profile.limits.mediaBytes'), 'the media size limit comes from the profile');
  assert.ok(enrichmentSource.includes('model: profile.model'), 'the fill model comes from the profile');
  for (const key of ["a.model, 'analysis.model'", "'analysis.maxOutputTokens'", "'analysis.limits.pdfBytes'", "'analysis.limits.mediaBytes'", "a.pipeline ?? 'classic'"]) {
    assert.ok(profileSource.includes(key), `worker/src/fileAi/profile.ts reads ${key}`);
  }
  assert.equal(profile.transcription.model, 'fal-ai/wizper');
  assert.equal(profile.transcription.language, null);
  assert.equal(profile.transcription.chunkLevel, 'segment');
  assert.equal(profile.metadata.autoLinkEnabled, true);
  assert.equal(profile.metadata.allowNewSubjects, false);
  assert.equal(profile.metadata.humanReviewRequiredForUsageRights, true);
  assert.equal(profile.queue.requireEnableCheckAtClaim, true);
  // S5: Word and PowerPoint are read (by the pages pipeline), not only by a fallback.
  assert.deepEqual(a.readableKinds, ['image', 'pdf', 'document', 'video', 'audio']);
  assert.deepEqual(a.fallbackOnlyKinds, []);
  assert.ok(profile.prerequisites.includes('private-media-transcription-transport'));
  for (const values of Object.values(profile.metadata.proposedVocabularyValues)) {
    assert.ok(values.length > 0);
    assert.equal(values.length, new Set(values).size);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  validateProfile(
    JSON.parse(read('config/file-ai.json')),
    JSON.parse(read('config/isolation.json')),
    read('worker/src/runEnrichmentJob.ts'),
    read('worker/src/marketing/content/ffmpegMedia.ts'),
    read('worker/src/fileAi/profile.ts'),
  );
  console.log('PASS: file-only AI profile matches the application and inspected source API defaults.');
  console.log('This static check does not verify provider access, worker activation, migrations or deployment.');
}
