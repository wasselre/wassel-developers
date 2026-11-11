import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HATIF_API_ORIGIN } from './hatif';
import { MAQSAM_API_ORIGIN_PATTERN } from './maqsamConnection';

// The shared adapters inline these product defaults (no JSON import attributes in the API bundle).
describe('telephony product defaults', () => {
  const config = JSON.parse(readFileSync('config/telephony.json', 'utf8'));
  it('match config/telephony.json', () => {
    expect(HATIF_API_ORIGIN).toBe(config.providers.hatif.apiOrigin);
    expect(MAQSAM_API_ORIGIN_PATTERN).toBe(config.providers.maqsam.apiOriginPattern);
  });
});
