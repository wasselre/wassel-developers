import { describe, expect, it } from 'vitest';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import { clientView } from './clientView';

const A = 'client-a', B = 'client-b';
const data = {
  content: [{ id: 'c1', mkt_client_id: A }, { id: 'c2', mkt_client_id: B }],
  campaigns: [{ id: 'k1', mkt_client_id: A }, { id: 'k2', mkt_client_id: B }],
  assets: [{ id: 'a1', mkt_client_id: A }, { id: 'a2', mkt_client_id: B }],
  accounts: [{ id: 'p1', mkt_client_id: B }],
  publications: [{ id: 'x1', content_id: 'c1' }, { id: 'x2', content_id: 'c2' }],
  links: [{ asset_id: 'a1', content_id: 'c2' }],
  paidAds: [{ id: 'd1', content_id: null }],
  comments: [{ id: 'm1', content_id: null, campaign_id: 'k2' }, { id: 'm2', content_id: 'c1', campaign_id: null }],
  execution: [{ id: 'e1', campaign_id: 'k1' }],
  paid: [{ id: 'q1', campaign_id: 'k2' }],
  attributions: [{ id: 't1', campaign_id: null }],
  tasks: [], presets: [], people: [], projects: [], types: [], versions: [], standalone: [],
} as unknown as WorkspaceData;

describe('clientView', () => {
  it('leaves everything for «كل العملاء»', () => {
    expect(clientView(data, null)).toBe(data);
  });
  it('keeps the chosen client\'s rows and the children of what it keeps', () => {
    const v = clientView(data, A);
    expect(v.content.map((r) => r.id)).toEqual(['c1']);
    expect(v.campaigns.map((r) => r.id)).toEqual(['k1']);
    expect(v.assets.map((r) => r.id)).toEqual(['a1']);
    expect(v.accounts).toEqual([]);
    expect(v.publications.map((r) => r.id)).toEqual(['x1']);
    expect(v.links).toEqual([]);
    expect(v.paidAds.map((r) => r.id)).toEqual(['d1']);
    expect(v.comments.map((r) => r.id)).toEqual(['m2']);
    expect(v.execution.map((r) => r.id)).toEqual(['e1']);
    expect(v.paid).toEqual([]);
    expect(v.attributions.map((r) => r.id)).toEqual(['t1']);
  });
});
