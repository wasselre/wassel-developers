// HQ's build passes the sales map's two public keys (docs/hq/sales.md, the map): read from Secret Manager by the Cloud
// Run build (cloudbuild/hq.yaml → hq.Dockerfile → build-hq.mjs) or named by a person's build, never printed, and
// built empty when not named.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hqMapKeys, MAP_KEYS } from '../../scripts/jobs/hqMapKeys.mjs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const ESRI = 'projects/example-project/secrets/arcgis-key/versions/latest';
const GOOGLE = 'projects/some-project/secrets/google-maps-key/versions/3';

describe('hqMapKeys', () => {
  it('builds both keys empty when nothing names them, so a local .env key never reaches HQ', () => {
    const { keys, said } = hqMapKeys({}, () => { throw Error('not asked'); });
    expect(keys).toEqual({ VITE_ARCGIS_API_KEY: '', VITE_GOOGLE_MAPS_API_KEY: '' });
    expect(said.join('\n')).toMatch(/not set/);
  });

  it('takes the keys the image build read, and reads named secrets on a person\'s machine without printing them', () => {
    expect(hqMapKeys({ HQ_BUILD_ARCGIS_KEY: ' esri-value ', HQ_BUILD_MAPS_KEY: '' }, () => '').keys)
      .toEqual({ VITE_ARCGIS_API_KEY: 'esri-value', VITE_GOOGLE_MAPS_API_KEY: '' });
    const asked = [];
    const { keys, said } = hqMapKeys({ HQ_ARCGIS_KEY_SECRET: ESRI, HQ_MAPS_KEY_SECRET: GOOGLE }, (secret) => { asked.push(secret); return `${secret.length}-value\n`; });
    expect(asked).toEqual([ESRI, GOOGLE]);
    expect(keys.VITE_ARCGIS_API_KEY).toBe(`${ESRI.length}-value`);
    expect(said.join('\n')).not.toMatch(/-value/);
  });

  it('refuses a malformed, unreadable or empty secret, and a key given both ways', () => {
    expect(() => hqMapKeys({ HQ_ARCGIS_KEY_SECRET: 'arcgis-api-key' }, () => 'x')).toThrow(/must be projects/);
    expect(() => hqMapKeys({ HQ_ARCGIS_KEY_SECRET: ESRI }, () => { throw Error('denied'); })).toThrow(/can't be read/);
    expect(() => hqMapKeys({ HQ_MAPS_KEY_SECRET: GOOGLE }, () => '  ')).toThrow(/is empty/);
    expect(() => hqMapKeys({ HQ_BUILD_ARCGIS_KEY: 'a', HQ_ARCGIS_KEY_SECRET: ESRI }, () => 'b')).toThrow(/not both/);
  });
});

describe('the HQ image build', () => {
  it('reads both secrets in cloudbuild/hq.yaml and passes them through the Dockerfile to build-hq.mjs', () => {
    const yaml = read('cloudbuild/hq.yaml'), docker = read('cloudbuild/hq.Dockerfile'), build = read('scripts/jobs/build-hq.mjs');
    expect(yaml).toMatch(/_ARCGIS_API_KEY_SECRET: ''/);
    expect(yaml).toMatch(/_GOOGLE_MAPS_API_KEY_SECRET: ''/);
    expect(yaml).toContain('map arcgis _ARCGIS_API_KEY "${_ARCGIS_API_KEY_SECRET}"');
    expect(yaml).toContain('map maps _GOOGLE_MAPS_API_KEY "${_GOOGLE_MAPS_API_KEY_SECRET}"');
    expect(yaml).toContain('--build-arg=ARCGIS_API_KEY="$$(cat /keys/arcgis)"');
    expect(yaml).toContain('--build-arg=GOOGLE_MAPS_API_KEY="$$(cat /keys/maps)"');
    // Only the size is said, never the value.
    expect(yaml).not.toMatch(/cat "\/keys\/\$\$1"|echo "\$\$\(cat \/keys\/(arcgis|maps)\)"/);
    expect(docker).toMatch(/ARG ARCGIS_API_KEY=\n/);
    expect(docker).toMatch(/ARG GOOGLE_MAPS_API_KEY=\n/);
    expect(docker).toContain('HQ_BUILD_ARCGIS_KEY="$ARCGIS_API_KEY" HQ_BUILD_MAPS_KEY="$GOOGLE_MAPS_API_KEY"');
    expect(build).toContain("import { hqMapKeys } from './hqMapKeys.mjs';");
    expect(build).toMatch(/env: \{ \.\.\.process\.env, \.\.\.maps\.keys, VITE_CONTROL_FAKE: '0'/);
    expect(MAP_KEYS.map((key) => key.env)).toEqual(['VITE_ARCGIS_API_KEY', 'VITE_GOOGLE_MAPS_API_KEY']);
  });
});
