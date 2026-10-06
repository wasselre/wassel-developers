import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: unknown) => unknown) => selector({ language: 'en', currentUserId: 'actor' }) }));
vi.mock('@/lib/maqsam/client', () => ({ maqsamEnabled: () => false }));
vi.mock('@/lib/maqsam/session', () => ({ openMaqsamDialer: vi.fn() }));
import MaqsamCallButton from './MaqsamCallButton';
import MaqsamWorkspacePanel from './MaqsamWorkspacePanel';
import { openMaqsamDialer } from '@/lib/maqsam/session';
describe('inactive Maqsam deployment', () => {
  it('renders external client calling without an embedded dialer action', () => {
    const html = renderToStaticMarkup(<MaqsamCallButton phone="0501234567" isAr={false}/>);
    expect(html).toContain('href="https://portal.mq.maqsam.com/phone/dialer#autodial=966501234567"');
    expect(html).toContain('target="_blank"');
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
});
