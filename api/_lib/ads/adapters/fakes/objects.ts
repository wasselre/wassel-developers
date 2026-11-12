import type { AdObjectAttempt, AdObjectStore, AdPlatformObject } from '../objects';

export function memoryAdObjectStore(): AdObjectStore & { rows: Map<string, AdPlatformObject> } {
  const rows = new Map<string, AdPlatformObject>();
  let sequence = 0;
  return {
    rows,
    async find(platform, requestKey) {
      const row = rows.get(requestKey);
      return row?.platform === platform ? { ...row } : null;
    },
    async findExternal(platform, kind, externalId) {
      const row = [...rows.values()].find(item => item.platform === platform && item.kind === kind && item.external_id === externalId);
      return row ? { ...row } : null;
    },
    async claim(input: AdObjectAttempt) {
      const existing = rows.get(input.requestKey);
      if (existing) return { fresh: false, object: { ...existing } };
      const object: AdPlatformObject = {
        id: `synthetic-object-${++sequence}`, platform: input.platform, kind: input.kind,
        external_id: null, parent: input.parent, campaign_ref: input.campaignRef, status: 'creating',
        request_key: input.requestKey, currency: input.currency, lifetime_budget: input.lifetimeBudget,
        creative_external_id: null, ends_at: input.endsAt ?? null, created_at: '2026-11-12T00:00:00.000Z',
      };
      rows.set(input.requestKey, object);
      return { fresh: true, object: { ...object } };
    },
    async update(requestKey, patch) {
      const existing = rows.get(requestKey);
      if (!existing) throw new Error('Missing synthetic durable request.');
      const updated = { ...existing, ...patch };
      rows.set(requestKey, updated);
      return { ...updated };
    },
  };
}
