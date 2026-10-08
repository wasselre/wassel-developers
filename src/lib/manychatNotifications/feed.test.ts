import { describe, expect, it, vi } from 'vitest';
import { createNotificationFeed, emptyNotifications, unifiedChatUrl, type NotificationSnapshot } from './feed';
const alert = { id: '1', contact_id: '123', name: 'Demo', preview: 'New message', occurred_at: '2026-10-08T12:00:00Z' };
const snapshot = (cursor: string, events = [alert]): NotificationSnapshot => ({ ...emptyNotifications, cursor, events });
describe('unified notification feed', () => {
  it('seeds old messages silently and alerts once when the cursor advances', async () => {
    const api = { snapshot: vi.fn().mockResolvedValueOnce(snapshot('10')).mockResolvedValueOnce(snapshot('11'))
      .mockResolvedValueOnce(snapshot('11',[])) };
    const state=vi.fn(),alerts=vi.fn(),feed=createNotificationFeed(api,state,alerts);
    await feed.refresh();expect(alerts).not.toHaveBeenCalled();
    await feed.refresh();expect(alerts).toHaveBeenCalledTimes(1);
    await feed.refresh();expect(alerts).toHaveBeenCalledTimes(1);expect(api.snapshot.mock.calls.map(c=>c[0])).toEqual([null,'10','11']);
  });
  it('keeps the cursor on transient failure and retries without missing messages',async()=>{
    const api={snapshot:vi.fn().mockResolvedValueOnce(snapshot('10',[])).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(snapshot('11'))};
    const alerts=vi.fn(),feed=createNotificationFeed(api,vi.fn(),alerts);
    await feed.refresh();await expect(feed.refresh()).rejects.toThrow('offline');await feed.refresh();
    expect(api.snapshot.mock.calls.map(c=>c[0])).toEqual([null,'10','10']);expect(alerts).toHaveBeenCalledTimes(1);
  });
  it('does not publish late results after logout/disposal and prevents overlapping polls',async()=>{
    let resolve!:(value:NotificationSnapshot)=>void;
    const api={snapshot:vi.fn(()=>new Promise<NotificationSnapshot>(r=>{resolve=r;}))};
    const state=vi.fn(),feed=createNotificationFeed(api,state,vi.fn());
    const pending=feed.refresh();await feed.refresh();expect(api.snapshot).toHaveBeenCalledTimes(1);
    feed.dispose();resolve(snapshot('10'));await pending;expect(state).not.toHaveBeenCalled();
  });
  it('creates a unified-number link to the exact conversation and rejects invalid ids',()=>{
    expect(unifiedChatUrl('123')).toBe('/sales-workspace/whatsapp?source=unified&contact=123');
    expect(()=>unifiedChatUrl('123&source=native')).toThrow('invalid_contact');
  });
});
