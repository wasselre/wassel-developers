import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ClientConversation } from '@/lib/manychatClientHistory/client';
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ language: 'ar' }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => () => undefined }));
vi.mock('@/components/MaqsamCallButton', () => ({ default: () => null }));
import { latestConversationUrl, type ManyChatConversation } from './useManyChatConversation';
import PrimaryAction from '../components/PrimaryAction';

const contact = (contact_id: string, last_activity_at: string | null, account_id = '1569714'): ClientConversation => ({
  account_id, contact_id, display_name: '', phone: null, whatsapp_id: null, last_activity_at, history_complete: true,
});

describe('latestConversationUrl', () => {
  it('picks the most recently active conversation', () => {
    expect(latestConversationUrl([contact('100', '2026-09-01T00:00:00Z'), contact('200', '2026-10-01T00:00:00Z'), contact('300', null)]))
      .toBe('https://app.manychat.com/fb1569714/chat/200');
  });
  it('skips contacts from another account and returns null without a usable one', () => {
    expect(latestConversationUrl([contact('100', '2026-10-01T00:00:00Z', '999'), contact('200', '2026-09-01T00:00:00Z')]))
      .toBe('https://app.manychat.com/fb1569714/chat/200');
    expect(latestConversationUrl([contact('100', null, '999')])).toBeNull();
    expect(latestConversationUrl([])).toBeNull();
  });
});

describe('Outreach WhatsApp button', () => {
  const render = (manychat: ManyChatConversation) => renderToStaticMarkup(createElement(PrimaryAction, {
    channel: 'call', phones: ['+966501620278'], clientId: 'c1', appointmentId: null, manychat, onViewClient: () => undefined, nativeCall: true,
  }));
  it('opens the client conversation in ManyChat in a new tab', () => {
    const html = render({ status: 'ready', url: 'https://app.manychat.com/fb1569714/chat/672869262' });
    expect(html).toContain('href="https://app.manychat.com/fb1569714/chat/672869262"');
    expect(html).toContain('target="_blank"');
  });
  it('is disabled and says why when the client has no ManyChat conversation', () => {
    const html = render({ status: 'none', url: null });
    expect(html).not.toContain('app.manychat.com');
    expect(html).toContain('disabled');
    expect(html).toContain('لا توجد محادثة لهذا العميل في ManyChat بعد.');
  });
  it('waits while the link loads', () => {
    const html = render({ status: 'loading', url: null });
    expect(html).toContain('disabled');
    expect(html).toContain('animate-spin');
  });
});
