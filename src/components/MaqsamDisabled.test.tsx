import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: unknown) => unknown) => selector({ language: 'en', currentUserId: 'actor' }) }));
vi.mock('@/lib/maqsam/client', () => ({ maqsamEnabled: () => false }));
vi.mock('@/lib/maqsam/session', () => ({ openMaqsamDialer: vi.fn() }));
import MaqsamCallButton from './MaqsamCallButton';
import MaqsamWorkspacePanel from './MaqsamWorkspacePanel';
import { openMaqsamDialer } from '@/lib/maqsam/session';
describe('inactive Maqsam deployment', () => {
  it('opens the native dialer without invoking Maqsam', () => {
    const html = renderToStaticMarkup(<MaqsamCallButton phone="0501234567" isAr={false}/>);
    expect(html).toContain('href="tel:+966501234567"');
    expect(html).toContain('aria-label="Call"');
    expect(html).not.toContain('target="_blank"');
    expect(html).not.toContain('maqsam.com');
    expect(html).not.toContain('<button');
    expect(openMaqsamDialer).not.toHaveBeenCalled();
  });
  it('shows setup in Sales with all three app capabilities disabled', () => {
    const html = renderToStaticMarkup(<MaqsamWorkspacePanel/>);
    expect(html).toContain('Not activated');
    expect(html.match(/disabled=""/g)).toHaveLength(3);
    expect(html).toContain('Open Maqsam');
    expect(html).not.toContain('<iframe');
    expect(openMaqsamDialer).not.toHaveBeenCalled();
  });
  it('omits the workspace banner from the work queue while retaining task calling', () => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/sales-workspace/work-queue']}><MaqsamWorkspacePanel/><MaqsamCallButton phone="0501234567" isAr={false}/></MemoryRouter>);
    expect(html).not.toContain('maqsam-workspace');
    expect(html).not.toContain('Not activated');
    expect(html).toContain('tel:+966501234567');
  });
  it('omits the workspace banner from the client list', () => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/sales-workspace/clients']}><MaqsamWorkspacePanel/></MemoryRouter>);
    expect(html).not.toContain('maqsam-workspace');
    expect(html).not.toContain('Not activated');
  });
  it('retains the workspace banner on other Sales sections', () => {
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/sales-workspace/overview']}><MaqsamWorkspacePanel/></MemoryRouter>);
    expect(html).toContain('maqsam-workspace');
    expect(html).toContain('Not activated');
  });
});
