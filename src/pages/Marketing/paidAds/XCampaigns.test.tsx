import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { XAdsApi } from '@/lib/adRoutes/client';
const flags = vi.hoisted(() => ({ enabled: true, ar: false }));
vi.mock('@/components/ui/standard/HelpButton', async () => (await import('./listTestKit')).helpMock);
vi.mock('@/components/ui/standard/ActionsMenu', async () => (await import('./listTestKit')).menuMock);
vi.mock('@/lib/services', () => ({ serviceOn: () => flags.enabled }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => false }));
vi.mock('../StudioWorkspace', () => ({ useStudio: () => ({ ar: flags.ar, text: (ar: string, en: string) => flags.ar ? ar : en, data: { campaigns: [] } }), ErrorNotice: ({ error }: { error: string | null }) => error ? <p role="alert">{error}</p> : null, StudioEmpty: ({title}:{title:string})=><p>{title}</p>, Status: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
import XCampaigns from './XCampaigns';
function Location() { return <output>{useLocation().search}</output>; }
function fixture(): XAdsApi {
  return {
    view: vi.fn(async () => ({ auth_enabled: true, campaigns_enabled: true, accounts: [], campaigns: [], turn_on: { available: false, reason: 'payment_answer_pending' } })),
    connectStart: vi.fn(), available: vi.fn(), add: vi.fn(), creative: vi.fn(), create: vi.fn(), sync: vi.fn(), lifecycle: vi.fn(), billing: vi.fn(), billingAction: vi.fn(),
  };
}
let ui: ReactTestRenderer;
const render = async (api: XAdsApi, query = '') => { await act(async () => { ui = create(<MemoryRouter initialEntries={[`/m/campaigns${query}`]}><XCampaigns api={api} /><Location /></MemoryRouter>); }); };
beforeEach(() => { flags.enabled = true; flags.ar = false; });
describe('native X Ads connection feedback', () => {
  it('keeps a failed OAuth outcome visible after a successful campaigns load, and removes callback data from the URL', async () => {
    const api = fixture(); await render(api, '?x_ads_error=denied&keep=1');
    expect(JSON.stringify(ui.toJSON())).toContain('X Ads could not connect. Try connecting again.');
    expect(ui.root.findByType('output').children.join('')).toBe('?keep=1');
    expect(api.view).toHaveBeenCalledTimes(1); expect(api.billing).not.toHaveBeenCalled(); await act(async () => ui.unmount());
  });
  it('reports successful connection in Arabic while keeping Ads authorization distinct from publishing', async () => {
    flags.ar = true; await render(fixture(), '?x_ads=connected');
    const text = JSON.stringify(ui.toJSON()); expect(text).toContain('تم ربط إعلانات X'); expect(text).toContain('ربط النشر منفصل عن ربط الإعلانات');
    expect(ui.root.findByType('output').children).toHaveLength(0); await act(async () => ui.unmount());
  });
  it('does not fetch campaigns while its service is disabled', async () => {
    flags.enabled = false; const api = fixture(); await render(api); expect(api.view).not.toHaveBeenCalled(); await act(async () => ui.unmount());
  });
});
