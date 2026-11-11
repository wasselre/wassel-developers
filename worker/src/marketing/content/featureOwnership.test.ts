import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { transcribeAudioUrl } from './falTranscribe.js';

const DB = 'https://fakeproject0.supabase.co';
const lanes = [
  ['worker/src/runEnrichmentJob.ts', 'file_tagging'],
  ['worker/src/runInboundMediaJob.ts', 'transcription'],
  ['worker/src/marketing/content/runContentProcess.ts', 'marketing_research'],
  ['worker/src/marketing/assets/runAssetProcess.ts', 'marketing_research'],
] as const;

function transcriptionTrack(file: string): Record<string, unknown> {
  const source = readFileSync(file, 'utf8');
  const match = /transcribeAudioUrl\([\s\S]*?track:\s*(\{[^}]+\})/.exec(source);
  expect(match, `${file} must pass its tracking options`).not.toBeNull();
  return Function(`"use strict"; return (${match![1]});`)() as Record<string, unknown>;
}

describe('metered call feature ownership', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', DB);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-key');
    vi.stubEnv('FAL_KEY', 'stub');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(lanes)('%s reserves its owning feature through the real transcription wrapper', async (file, feature) => {
    const track = transcriptionTrack(file);
    const reserves: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/rpc/app_ai_reserve')) {
        reserves.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return Response.json({ ok: true, hold_id: '11111111-1111-4111-8111-111111111111', feature });
      }
      if (url.endsWith('/ai_usage')) return new Response(null, { status: 201 });
      throw new Error(`Unexpected provider or database URL: ${url}`);
    }));
    await transcribeAudioUrl('https://media.example.test/synthetic.mp3', 1000, { track: track as never });
    expect(reserves).toHaveLength(1);
    expect(reserves[0]?.p_feature).toBe(feature);
    expect(reserves[0]?.p_feature).not.toBeNull();
  });

  it('tags the enrichment v2 role and generic creative role lanes too', () => {
    expect(readFileSync('worker/src/runEnrichmentJob.ts', 'utf8')).toMatch(/callRole<EnrichModelOutput>\([\s\S]*?trackFeature: 'file_tagging'/);
    expect(readFileSync('worker/src/creative/roles.ts', 'utf8')).toMatch(/trackFeature: 'studio_writer'/);
    expect(readFileSync('worker/src/runScriptJob.ts', 'utf8')).toMatch(/trackFeature: 'studio_writer'/);
    expect(readFileSync('worker/src/marketing/script/evalEntry.ts', 'utf8')).toMatch(/trackFeature: 'studio_writer'/);
  });
});
