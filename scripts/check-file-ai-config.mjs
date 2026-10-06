import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

// Offline reference-profile validation. Does not contact providers or a database,
// inspect secret files, authorize deployment, or establish runtime readiness.
export function validateProfile(profile, isolation, enrichmentSource, mediaSource) {
  assert.equal(profile.schemaVersion, 1);
  assert.equal(isolation.application, 'alkhoyool-os');
  assert.equal(profile.application, isolation.application);
  assert.equal(profile.supabaseProjectRef, isolation.supabaseProjectRef);
  assert.equal(profile.credentials.policy, 'owner-authorized-provider-reuse');
  assert.deepEqual(profile.credentials.sharedProviderKeys, ['ANTHROPIC_API_KEY', 'FAL_KEY']);
  assert.equal(profile.credentials.databaseAndStorage, 'independent-alkhoyool');
  assert.equal(profile.activation.enabled, false, 'Reference profile must stay inactive');
  assert.equal(profile.activation.workerDeployed, false);
  assert.equal(profile.activation.automaticBackfill, false);
  assert.equal(profile.activation.scope, 'file-enrichment-only');
  assert.equal(profile.sourceEvidence.liveWasselModelOverridesInspected, false);
  assert.equal(profile.analysis.companyName, 'الخيول العربية للتطوير العمراني');
  assert.ok(enrichmentSource.includes(`const ENRICH_MODEL = '${profile.analysis.model}'`));
  assert.ok(enrichmentSource.includes(`max_tokens: ${profile.analysis.maxOutputTokens}`));
  assert.equal(profile.analysis.limits.pdfBytes, 20 * 1024 * 1024);
  assert.equal(profile.analysis.limits.mediaBytes, 400 * 1024 * 1024);
  assert.ok(enrichmentSource.includes('const MAX_PDF_BYTES = 20 * 1024 * 1024'));
  assert.ok(enrichmentSource.includes('const MAX_VIDEO_BYTES = 400 * 1024 * 1024'));
  assert.ok(enrichmentSource.includes(`const MAX_FRAMES = ${profile.analysis.limits.videoFrames}`));
  assert.ok(mediaSource.includes(`scale=${profile.analysis.limits.imageLongEdgePx}:${profile.analysis.limits.imageLongEdgePx}:`));
  assert.equal(profile.analysis.imageV2.enabled, false);
  assert.equal(profile.transcription.model, 'fal-ai/wizper');
  assert.equal(profile.transcription.language, null);
  assert.equal(profile.transcription.chunkLevel, 'segment');
  assert.equal(profile.metadata.autoLinkEnabled, false);
  assert.equal(profile.metadata.allowNewSubjects, false);
  assert.equal(profile.metadata.humanReviewRequiredForUsageRights, true);
  assert.equal(profile.queue.requireEnableCheckAtClaim, true);
  assert.deepEqual(profile.analysis.readableKinds, ['image', 'pdf', 'video', 'audio']);
  assert.deepEqual(profile.analysis.fallbackOnlyKinds, ['document']);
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
  );
  console.log('PASS: inactive file-AI profile matches Alkhoyool binding and inspected source defaults.');
  console.log('This static check does not verify provider access, worker activation, migrations or deployment.');
}
